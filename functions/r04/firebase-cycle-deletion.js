'use strict';
const {randomUUID}=require('node:crypto');
const C=require('./copy-coordination');
const Records=require('./copy-records');
const {guardedWrite}=require('../cycles/retirement-fence');
const {selectionBinding}=require('./retired-cycle-artifact');
const {assertNoUnresolvedDerivatives}=require('./copy-derivative-eligibility');
const {operationalPolicy}=require('./operational-policy');
const {valid,id}=require('./firebase-custody');
const {scanTransaction}=require('../shared/transaction-scan');
const same=(a,b)=>C.hash(a)===C.hash(b);
function createFirebaseCycleDeletion(db,{custody,packages,policy=operationalPolicy,now=Date.now}){
 const transaction=(auth,fn)=>guardedWrite(db,async tx=>{await policy(db,'copyDeletion',tx);return fn(tx,await C.systems(tx,db,auth));});
 const summary=w=>({operationId:w.operationId,cycleId:w.cycleId,status:w.status==='VERIFICADO'?'VERIFICADO':'RESULTADO_DESCONOCIDO',
  canVerify:w.status==='EFECTO_INICIADO',canResume:['RESERVADO','EFECTO_INICIADO'].includes(w.status),
  notice:w.status==='VERIFICADO'?'Eliminación verificada de las generaciones de Storage seleccionadas y sus registros operativos. No certifica réplicas internas del proveedor.':
   'Conserva este trabajo. Verificar sólo lee; reanudar repite expresamente la eliminación condicionada de las mismas generaciones.'});
 async function validate(tx,auth,w,work){
  const who=await C.systems(tx,db,auth),current=(await tx.get(work)).data();
  valid(current?.actor.uid===who.uid&&same(current.marker,w.marker),'R04_DELETE_OWNER_CHANGED');
  if(current.status==='VERIFICADO')return current;
  const copyId=C.copyIdForCycle(w.marker),g=(await tx.get(db.doc(C.COL.gates+'/'+copyId))).data();
  const marker=(await tx.get(db.doc('ciclos_retirados/id_'+w.cycleId))).data(),alias=(await tx.get(db.doc('ciclos_retirados/code_'+w.marker.code))).data();
  valid(same(marker,w.marker)&&same(alias,marker)&&g?.owner===w.operationId&&g.admission==='CLOSED','R04_COPY_RESERVATION_CHANGED');
  const readers=await scanTransaction(tx,db.collection(C.COL.readers).where('copyId','==',copyId)),derived=await scanTransaction(tx,db.collection(C.COL.derived));
  valid(readers.docs.every(s=>Records.supported(C.COL.readers,s.id,s.data())&&(s.data().state!=='OPEN'||s.data().expiresAt<=now())),'COPY_READ_IN_PROGRESS');
  assertNoUnresolvedDerivatives(copyId,derived.docs);
  for(const d of current.preserved){const s=(await tx.get(db.doc(d.sourcePath))).data(),gate=(await tx.get(db.doc(C.COL.gates+'/'+d.copyId))).data();
   valid(s&&C.hash(s)===d.sourceHash&&gate?.preservationOwner===w.operationId,'R04_PRESERVED_COPY_CHANGED');}
  return current;
 }
 async function finish(auth,w,work,receipts){
  valid(receipts.length===2&&receipts.every(r=>r.state==='VERIFIED_STORAGE'),'R04_STORAGE_RESULT_UNCERTAIN');
  return transaction(auth,async(tx,actor)=>{
   const current=await validate(tx,auth,w,work);if(current.status==='VERIFICADO')return summary(current);
   valid(current.status==='EFECTO_INICIADO'&&current.effectIntent,'R04_EFFECT_RECEIPT_REQUIRED');
   const gref=db.doc(C.COL.gates+'/'+C.copyIdForCycle(w.marker)),gate=(await tx.get(gref)).data();
   const preserved=[];
   for(const d of current.preserved)preserved.push({ref:db.doc(C.COL.gates+'/'+d.copyId),gate:(await tx.get(db.doc(C.COL.gates+'/'+d.copyId))).data()});
   const pref=db.doc('r04_control/r04-package-'+current.planId),plan=(await tx.get(pref)).data();
   valid(plan?.planSha===w.marker.planSha&&plan.phase==='READY','R04_PACKAGE_CHANGED');
   tx.delete(db.doc('ciclos_retirados/id_'+w.cycleId));tx.delete(db.doc('ciclos_retirados/code_'+w.marker.code));
   tx.delete(db.doc(C.COL.catalog+'/'+C.copyIdForCycle(w.marker)));
   tx.set(gref,{...gate,admission:'OPEN',owner:null,epoch:gate.epoch+1});
   for(const d of preserved)tx.set(d.ref,{...d.gate,preservationOwner:null});
   tx.update(pref,{phase:'DELETED',state:'DELETED',deletionOperationId:w.operationId});
   const complete={...current,status:'VERIFICADO',receipts,finishedAt:new Date(now()).toISOString()};
   tx.set(work,complete);
   tx.create(db.doc('bitacora/'+w.operationId),{module:'Ciclos',action:'r04.copy.delete',entity:'ciclos_retirados',entityId:w.cycleId,
    actor,reason:w.reason,createdAt:complete.finishedAt,operationId:w.operationId,copySha:w.marker.copySha,planSha:w.marker.planSha,
    result:{state:'VERIFIED_STORAGE',receiptId:work.id}});
   return summary(complete);
  });
 }
 async function dispatch(auth,w,work){
  const current=await transaction(auth,async tx=>{
   const p=await validate(tx,auth,w,work);if(p.status==='VERIFICADO')return p;
   valid(['RESERVADO','EFECTO_INICIADO'].includes(p.status),'R04_EFFECT_STATE_INVALID');
   // This durable intent precedes both effects. Retry is identity-idempotent in
   // GCS, not an assertion that a timed-out request never reached the provider.
   const effectIntent=p.effectIntent||{token:randomUUID(),at:new Date(now()).toISOString(),objects:[p.marker.archive,p.marker.manifest]};
   tx.update(work,{status:'EFECTO_INICIADO',effectIntent});return {...p,status:'EFECTO_INICIADO',effectIntent};
  });
  if(current.status==='VERIFICADO')return summary(current);
  try{
   const receipts=[];
   for(const object of current.effectIntent.objects){
    await transaction(auth,tx=>validate(tx,auth,current,work));
    receipts.push(await custody.remove(object));
   }
   return await finish(auth,current,work,receipts);
  }catch(e){
   await transaction(auth,async tx=>{const p=await validate(tx,auth,current,work);
    if(p.status!=='VERIFICADO')tx.update(work,{lastResult:{state:'UNCERTAIN',code:String(e.code||'STORAGE_ERROR'),at:new Date(now()).toISOString()}});}).catch(()=>{});
   return {...summary(current),notice:'El resultado no está confirmado. La reserva y las identidades de Storage permanecen; verifica el mismo trabajo.'};
  }
 }
 return async function execute(auth,input){
  const {cycleId,operationId,action='delete'}=input||{};
  valid(id(cycleId)&&id(operationId)&&['delete','status','verify','resume'].includes(action),'R04_DELETE_INPUT_INVALID');
  const work=db.doc('r04_control/cycle-delete-'+operationId);
  let w=await transaction(auth,async(tx,actor)=>{const p=(await tx.get(work)).data();
   if(p)valid(p.cycleId===cycleId&&p.actor.uid===actor.uid,'R04_DELETE_OWNER_CHANGED');return p||null;});
  if(action==='status')return w?summary(w):{status:'NO_ENCONTRADO',operationId,cycleId};
  if(w){
   if(w.status==='VERIFICADO')return summary(w);
   if(action==='delete')return summary(w);
   valid(w.effectIntent||action==='resume'&&w.status==='RESERVADO','R04_EFFECT_RECEIPT_REQUIRED');
   if(action==='resume')return dispatch(auth,w,work);
   try{
    await transaction(auth,tx=>validate(tx,auth,w,work));
    const receipts=await Promise.all(w.effectIntent.objects.map(x=>custody.verifyDeleted(x)));
    return receipts.every(r=>r.state==='VERIFIED_STORAGE')?finish(auth,w,work,receipts):summary(w);
   }catch{return {...summary(w),notice:'No se pudo verificar Storage. No se ejecutó ningún borrado al consultar.'};}
  }
  valid(action==='delete'&&input.confirmed===true&&typeof input.reason==='string'&&input.reason.trim().length>=4&&input.reason.length<=500,'R04_EXPLICIT_SELECTION_REQUIRED');
  const pre=await transaction(auth,async(tx,actor)=>{
   const m=(await tx.get(db.doc('ciclos_retirados/id_'+cycleId))).data();
   valid(m?.custody==='FIREBASE_STORAGE'&&selectionBinding(m)===input.selectionBinding,'R04_SELECTED_COPY_CHANGED');
   const j=(await tx.get(db.doc('r04_control/c05-job-'+m.jobId))).data(),alias=(await tx.get(db.doc('ciclos_retirados/code_'+m.code))).data();
   const live=await tx.get(db.doc('ciclos/'+cycleId)),liveCode=await tx.get(db.collection('ciclos').where('code','==',m.code).limit(1));
   valid(same(m,alias)&&!live.exists&&liveCode.empty&&j?.status==='COMPLETADO'&&j.cursor===j.total+1&&
    j.finishedAt===m.retiredAt&&Number.isFinite(Date.parse(m.retiredAt))&&Date.parse(m.retiredAt)<=now()&&
    j.planSha===m.planSha&&j.copySha===m.copySha&&j.cycle?.id===cycleId,'R04_RETIREMENT_UNVERIFIED');
   return {marker:m,job:j,actor};
  });
  const archive=await packages.load(null,pre.marker,pre.job);
  valid(!archive.copyInventory.blockers.length,'R04_MEMBER_DATE_OR_IDENTITY_UNKNOWN');
  const subcollections=await Promise.all(['id_'+cycleId,'code_'+pre.marker.code].map(k=>db.doc('ciclos_retirados/'+k).listCollections()));
  valid(subcollections.every(rows=>rows.length===0),'R04_UNCLASSIFIED_SUBCOLLECTION');
  w=await transaction(auth,async(tx,actor)=>{
   const m=(await tx.get(db.doc('ciclos_retirados/id_'+cycleId))).data(),a=(await tx.get(db.doc('ciclos_retirados/code_'+pre.marker.code))).data();
   valid(same(m,pre.marker)&&same(a,m),'R04_SELECTED_COPY_CHANGED');
   const copyId=C.copyIdForCycle(m),gate=await C.assertReadable(tx,db,copyId),preserved=[];
   valid(!gate.preservationOwner,'COPY_PRESERVATION_RESERVED');
   const readers=await scanTransaction(tx,db.collection(C.COL.readers).where('copyId','==',copyId)),derived=await scanTransaction(tx,db.collection(C.COL.derived));
   valid(readers.docs.every(s=>Records.supported(C.COL.readers,s.id,s.data())&&(s.data().state!=='OPEN'||s.data().expiresAt<=now())),'COPY_READ_IN_PROGRESS');
   assertNoUnresolvedDerivatives(copyId,derived.docs);
   const independent=archive.copyInventory.members.length?await scanTransaction(tx,db.collection('recuperacion_asignaciones')):{docs:[]};
   for(const member of archive.copyInventory.members){
    const s=independent.docs.find(d=>C.copyIdForArchive(d.id)===member.independentCopyId);
    valid(s,'R04_INDEPENDENT_MEMBER_COPY_REQUIRED');
    const d=C.archiveDescriptor(s.id,s.data()),ig=await C.assertReadable(tx,db,d.copyId);
    const active=await tx.get(db.doc('asignaciones/'+member.subjectId)),subject=(await tx.get(db.doc(C.COL.subjects+'/'+C.hash(member.subjectId)))).data();
    valid(d.state==='RECOVERABLE'&&d.subjectId===member.subjectId&&d.generation===member.generation&&d.contentHash===member.contentHash&&
     d.retainUntil>=member.retainUntil&&!ig.preservationOwner&&!active.exists&&(!subject||subject.state==='RECOVERABLE'&&subject.generation===member.generation),'R04_INDEPENDENT_MEMBER_COPY_REQUIRED');
    preserved.push({copyId:d.copyId,sourcePath:d.sourcePath,sourceHash:d.sourceHash,gate:ig});
   }
   const p=(await tx.get(db.doc('r04_control/r04-package-'+pre.job.planId))).data();
   valid(p?.phase==='READY'&&p.verification?.cleanupVerified===true,'R04_TEMPORARY_RESTORE_NOT_CLEARED');
   const reserved={cycleId,operationId,actor,reason:input.reason.trim(),marker:m,planId:pre.job.planId,status:'RESERVADO',
    preserved:preserved.map(({gate,...d})=>d),createdAt:new Date(now()).toISOString()};
   tx.create(work,reserved);
   tx.set(db.doc(C.COL.gates+'/'+copyId),{...gate,admission:'CLOSED',owner:operationId,epoch:gate.epoch+1});
   for(const d of preserved)tx.set(db.doc(C.COL.gates+'/'+d.copyId),{...d.gate,preservationOwner:operationId});
   return reserved;
  });
  return dispatch(auth,w,work);
 };
}
module.exports={createFirebaseCycleDeletion};
