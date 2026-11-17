'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {scanTransaction}=require('../shared/transaction-scan');
const {guardedWrite,readControl,reconciliationReady}=require('./retirement-fence');
const {receiptId}=require('./legacy-notification');
const {deliveryState}=require('../r03/notifications');
const key=v=>{
  P.assert(typeof v==='string'&&/^[a-zA-Z0-9_-]{1,256}$/.test(v),'Identificador inválido.','invalid-argument');
  return v;
};
const field=(v,min,max)=>{
  P.assert(typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max,'Evidencia o motivo inválidos.','invalid-argument');
  return v.trim();
};
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Guarded laboratory/release path. Authentication is read-only here; resolving
// an uncertain result never resends mail or repeats an account deletion.
function createEffectReconciliation(db,authReader,{nowMillis=Date.now}={}){
  async function access(tx,caller,fence){
    P.assert(reconciliationReady(fence),'PUBLICACION_NO_PREPARADA: conciliación no habilitada.','failed-precondition');
    const user=(await tx.get(db.doc('usuarios/'+key(caller.uid)))).data();
    const delegation=user?.baseRole==='ADMIN_OPERATIVO'&&user.delegationId
      ? (await tx.get(db.doc('delegaciones/'+key(user.delegationId)))).data() : null;
    const effective=P.effective(user,delegation,{nowMillis:nowMillis()});
    const canResolve=effective.active&&effective.baseRole==='ADMIN_GENERAL'&&effective.capabilities.includes('MANAGE_USERS');
    P.assert(canResolve||effective.active&&effective.baseRole==='ADMIN_OPERATIVO'&&
      effective.permissions.bitacora!=='NONE'&&effective.scope.programs.includes('*')&&effective.scope.cycles.includes('*'),
    'No tienes permiso para consultar conciliación.');
    return {canResolve,actor:{id:caller.uid,name:user.name||caller.uid}};
  }
  const boundedText=(v)=>typeof v==='string'?v.slice(0,500):null;
  function item(kind,targetId,recipient,source,row,notice,permit){
    const status=row.status||row.state,attempt=row.attemptId||row.leaseToken||'LEGACY_NO_TOKEN';
    const expired=['PROCESSING','PROCESSING_AUTH'].includes(status)&&Number.isFinite(row.leaseUntil)&&row.leaseUntil<=nowMillis();
    const uncertain=expired||['REQUIERE_REVISION','REQUIERE_CONCILIACION','ERROR_RETRYABLE'].includes(status)
      || (kind==='AUTH_DELETE'&&status==='PENDING_AUTH'&&row.attempts>0&&Boolean(row.lastError));
    const target=kind==='AUTH_DELETE'?(source.name||source.email):
      kind==='R03_MAIL'?(source.recipients||[]).find(r=>r.uid===recipient)?.email:notice?.emailRecipients?.join(', ')||notice?.target;
    const receipt=boundedText(row.receiptId||row.authResult||row.resolution?.observation||notice?.emailStatus);
    const date=row.startedAt||source.createdAt||notice?.createdAt||row.updatedAt;
    return {operationId:kind==='LEGACY_MAIL'?receiptId(targetId):kind==='AUTH_DELETE'?targetId:digest([kind,targetId,recipient]),
      kind,targetId:permit?targetId:null,recipient:permit?recipient:null,status,attempt:permit?attempt:null,canResolve:permit&&uncertain,uncertain,
      label:boundedText(kind==='AUTH_DELETE'?'Baja en Authentication':kind==='R03_MAIL'?source.action:notice?.title),
      destination:permit?boundedText(target):null,
      startedAt:typeof date==='string'&&Number.isFinite(Date.parse(date))?date:null,
      lastError:permit?boundedText(row.lastError||row.error):null,receipt:permit?receipt:null,
      providerProof:permit?boundedText(row.simulatedProviderProof?.reference):null,
      resolution:permit?(row.resolution||null):null};
  }
  return async function reconcile(caller,input){
    P.assert(caller?.uid,'Inicia sesión.','unauthenticated');
    if(input?.action==='auditDetail'){
      const eventId=key(input.eventId);
      return db.runTransaction(async tx=>{
        const permission=await access(tx,caller,(await readControl(tx,db)).value);
        P.assert(permission.canResolve,'El acceso a Bitácora no concede acceso a la evidencia.');
        const [entry,link]=await Promise.all([tx.get(db.doc('bitacora/'+eventId)),tx.get(db.doc('r04_control/'+eventId))]);
        const event=entry.data(),record=link.data(),r=record?.resolution;
        const kind=record?.kind,operationId=record?.operationId;
        P.assert(event?.action==='C05_CONCILIACION_EXTERNA'&&event.source==='SERVIDOR'&&r&&
          ['LEGACY_MAIL','R03_MAIL','AUTH_DELETE'].includes(kind)&&typeof operationId==='string'&&
          eventId==='c05_resolution_'+digest([kind,operationId])&&event.operationId===operationId&&
          event.actorId===r.actor?.id&&event.createdAt===r.at&&event.after?.outcome===r.outcome&&event.after?.attemptId===r.attemptId,
        'El detalle no está disponible o no corresponde al evento.','not-found');
        const targetId=key(record.targetId);
        let originalDestination=null, originalLabel=null;
        if(kind==='LEGACY_MAIL'){
          P.assert(receiptId(targetId)===operationId,'La relación del correo no coincide.','failed-precondition');
          const reservation=(await tx.get(db.doc('r04_control/'+operationId))).data();
          if(reservation?.noticeId===targetId){
            const notice=(await tx.get(db.doc('notificaciones/'+targetId))).data();
            originalDestination=Array.isArray(notice?.emailRecipients)?notice.emailRecipients.join(', '):notice?.target;
            originalLabel=notice?.title;
          }
        }else if(kind==='R03_MAIL'){
          const recipient=key(record.recipient);
          P.assert(digest([kind,targetId,recipient])===operationId,'La relación del aviso no coincide.','failed-precondition');
          const original=(await tx.get(db.doc('eventos_r03/'+targetId))).data();
          originalDestination=original?.recipients?.find(x=>x.uid===recipient)?.email;originalLabel=original?.action;
        }else{
          P.assert(targetId===operationId,'La relación de la baja no coincide.','failed-precondition');
          const original=(await tx.get(db.doc('operaciones_baja/'+targetId))).data();
          originalDestination=original?.email||original?.name;originalLabel='Baja en Authentication';
        }
        return {eventId,kind,operationId,label:boundedText(record.label||originalLabel),destination:boundedText(record.destination||originalDestination),
          actor:boundedText(r.actor?.name),date:typeof r.at==='string'&&Number.isFinite(Date.parse(r.at))?r.at:null,
          outcome:r.outcome,observation:boundedText(r.observation),
          reason:boundedText(r.reason),evidence:boundedText(r.evidence)};
      });
    }
    if(input?.action==='list')return db.runTransaction(async tx=>{
      const permission=await access(tx,caller,(await readControl(tx,db)).value);
      const [legacy,events,jobs]=await Promise.all([
        scanTransaction(tx,db.collection('r04_control').orderBy('__name__').startAt('c05-effect-legacy-').endBefore('c05-effect-legacy.'),{ordered:true}),
        scanTransaction(tx,db.collection('eventos_r03')),
        scanTransaction(tx,db.collection('operaciones_baja')),
      ]);
      const entries=[];
      for(const doc of legacy.docs){
        const row=doc.data(),noticeId=key(row.noticeId);
        P.assert(row.kind==='LEGACY_MAIL'&&doc.id===receiptId(noticeId),'Hay un recibo de correo inconsistente.','failed-precondition');
        const notice=(await tx.get(db.doc('notificaciones/'+noticeId))).data();
        entries.push(item('LEGACY_MAIL',row.noticeId,null,row,row,notice,permission.canResolve));
      }
      for(const doc of events.docs)for(const [recipient,row] of Object.entries(doc.data().deliveries||{}))
        entries.push(item('R03_MAIL',doc.id,recipient,doc.data(),row,null,permission.canResolve));
      for(const doc of jobs.docs)entries.push(item('AUTH_DELETE',doc.id,null,doc.data(),doc.data(),null,permission.canResolve));
      entries.sort((a,b)=>Number(b.uncertain)-Number(a.uncertain)||String(b.startedAt||'').localeCompare(String(a.startedAt||'')));
      return {entries,canResolve:permission.canResolve};
    });
    const {kind,action='inspect',outcome}=input||{},targetId=key(input?.targetId);
    P.assert(['LEGACY_MAIL','R03_MAIL','AUTH_DELETE'].includes(kind)&&['inspect','resolve'].includes(action),'Operación inválida.','invalid-argument');
    const recipient=kind==='R03_MAIL'?key(input.recipient):null;
    const operationId=kind==='LEGACY_MAIL'?receiptId(targetId):kind==='AUTH_DELETE'?targetId:digest([kind,targetId,recipient]);
    const source=db.doc(({LEGACY_MAIL:'r04_control/'+operationId,R03_MAIL:'eventos_r03/'+targetId,AUTH_DELETE:'operaciones_baja/'+targetId})[kind]);
    const auditId='c05_resolution_'+digest([kind,operationId]),audit=db.doc('bitacora/'+auditId);
    const resolutionRef=db.doc('r04_control/'+auditId);
    let reason,evidence,attempt,requestHash;
    if(action==='resolve'){
      reason=field(input.reason,4,500);
      evidence=field(input.evidence,4,500);
      attempt=key(input.attempt);
      P.assert(['CONFIRMED','FAILED'].includes(outcome)&&input.quiesced===true,'Confirma el desenlace y que el intento terminó; el vencimiento no es evidencia.','invalid-argument');
      requestHash=digest([caller.uid,attempt,outcome,reason,evidence]);
    }
    async function read(tx,fence){
      const permission=await access(tx,caller,fence);
      P.assert(action!=='resolve'||permission.canResolve,'Sólo Administración General vigente puede conciliar.');
      const [snapshot,prior]=await Promise.all([tx.get(source),tx.get(resolutionRef)]);
      const original=snapshot.data(),row=kind==='R03_MAIL'?original?.deliveries?.[recipient]:original;
      P.assert(row,'Operación no encontrada.','not-found');
      const notice=kind==='LEGACY_MAIL'?(await tx.get(db.doc('notificaciones/'+targetId))).data():null;
      const view=item(kind,targetId,recipient,original,row,notice,permission.canResolve);
      return {original,row,state:view.status,attemptId:view.attempt,canResolve:view.canResolve,prior:prior.data(),actor:permission.actor,view};
    }
    const exposed=s=>s.view;
    function verify(s){
      if(s.prior){
        P.assert(s.prior.requestHash===requestHash,'La operación ya tiene otra resolución.','already-exists');
        return false;
      }
      P.assert(s.attemptId===attempt&&s.canResolve,'El intento cambió o sigue en curso; revisa nuevamente.','aborted');
      const proof=s.row.simulatedProviderProof;
      if(proof)P.assert(proof.operationId===operationId&&proof.attemptId===attempt&&proof.outcome===outcome&&proof.reference===evidence
        &&proof.destination===s.view.destination,'El desenlace o la evidencia no coincide con el registro del transporte simulado.','failed-precondition');
      return true;
    }
    const initial=await db.runTransaction(async tx=>read(tx,(await readControl(tx,db)).value));
    if(action==='inspect'||!verify(initial))return exposed(initial);
    let observation='DECLARACION_RESPONSABLE';
    if(kind==='AUTH_DELETE'){
      const identity=initial.original.authIdentity;
      P.assert(identity?.uid,'Falta la identidad original.','failed-precondition');
      let account;
      try {account=await authReader.getUser(identity.uid);}
      catch(error){if(error.code!=='auth/user-not-found')throw error;}
      P.assert(!account||(account.uid===identity.uid&&account.email?.toLowerCase()===identity.email&&account.metadata?.creationTime===identity.createdAt),
        'El UID pertenece a otra identidad. No se resuelve la baja.','failed-precondition');
      observation=account?'MISMA_IDENTIDAD_PRESENTE':'UID_AUSENTE';
      P.assert((!account)===(outcome==='CONFIRMED'),'La observación de Authentication no coincide con el desenlace.','failed-precondition');
    }
    return guardedWrite(db,async(tx,fence)=>{
      const current=await read(tx,fence);
      if(!verify(current))return exposed(current);
      P.assert(current.state===initial.state&&digest(current.original.authIdentity||null)===digest(initial.original.authIdentity||null),'Cambió la evidencia de origen.','aborted');
      const at=new Date(nowMillis()).toISOString();
      const resolution={outcome,observation,reason,evidence,attemptId:attempt,actor:current.actor,at,quiesced:true};
      const confirmed=outcome==='CONFIRMED';
      if(kind==='AUTH_DELETE'){
        const patch={status:confirmed?'COMPLETED':'FAILED_AUTH',leaseUntil:0,updatedAt:at,resolution,...(confirmed?{completedAt:at,authResult:'CONFIRMED_ABSENT'}:{})};
        tx.update(source,patch);
        tx.update(db.doc('bajas_usuarios/'+current.original.targetId),patch);
        tx.update(db.doc('eventos_baja/'+operationId),patch);
      }else if(kind==='LEGACY_MAIL'){
        tx.update(source,{status:outcome,leaseUntil:0,updatedAt:at,resolution});
        tx.update(db.doc('notificaciones/'+targetId),{emailStatus:outcome,emailError:null});
      }else{
        const deliveries={...current.original.deliveries,[recipient]:{...current.row,state:confirmed?'EXTERNAL_CONFIRMED':'EXTERNAL_FAILED',leaseUntil:0,resolution}};
        tx.update(source,{deliveries,state:deliveryState(Object.values(deliveries))});
        tx.update(db.doc('notificaciones/r03_'+targetId+'_'+recipient),{emailStatus:deliveries[recipient].state,emailError:null});
      }
      tx.create(resolutionRef,{kind,operationId,targetId,recipient,resolution,requestHash,
        destination:current.view.destination,label:current.view.label});
      tx.create(audit,{module:kind==='AUTH_DELETE'?'Usuarios':'Bitácora',action:'C05_CONCILIACION_EXTERNA',actorId:current.actor.id,
        actor:current.actor,user:current.actor.name,operationId,description:'Conciliación de efecto externo · '+kind+' · '+outcome,
        createdAt:at,source:'SERVIDOR',after:{outcome,observation,attemptId:attempt}});
      return {operationId,kind,targetId,recipient,status:confirmed?(kind==='AUTH_DELETE'?'COMPLETED':kind==='R03_MAIL'?'EXTERNAL_CONFIRMED':'CONFIRMED'):
        (kind==='AUTH_DELETE'?'FAILED_AUTH':kind==='R03_MAIL'?'EXTERNAL_FAILED':'FAILED'),resolution};
    });
  };
}
module.exports={createEffectReconciliation};
