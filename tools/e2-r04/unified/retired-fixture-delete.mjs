// Local 4225 only: remove the selected verified local archive when its
// dependencies are known and safe. No institutional storage adapter.
import {realpath, lstat, readFile} from 'node:fs/promises';
import {join, resolve, dirname} from 'node:path';
import {createRequire} from 'node:module';
import {localCopyEffectLedger} from './local-copy-effect-ledger.mjs';
const require=createRequire(new URL('../../../functions/package.json',import.meta.url));
const C=require('./r04/copy-coordination');
const P=require('./security/policy');
const Records=require('./r04/copy-records');
const {assertNoUnresolvedDerivatives}=require('./r04/copy-derivative-eligibility');
const {loadRetiredArchive,selectionBinding}=require('./r04/retired-cycle-artifact');
const {guardedWrite}=require('./cycles/retirement-fence');
const allowed=/^[a-zA-Z0-9_-]{1,128}$/;
const assert=(v,msg)=>{if(!v)throw Error(msg);};
const originFields=['id','code','jobId','planSha','copySha','retiredAt','fixtureOwner'];
const same=(a,b)=>originFields.every(k=>a?.[k]===b?.[k]);

export function fixtureCycleDeletion({db,auth,custodyRoot,hooks={}}){
  assert(/^demo-spai-/.test(db.projectId)&&process.env.SPAI_LOCAL_MODE==='true'&&
    /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')&&
    /^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST||''), 'SOLO_DEMO_LOCAL');
  const root=resolve(custodyRoot);
  const binding=m=>({cycleId:m.id,code:m.code,jobId:m.jobId,planSha:m.planSha,copySha:m.copySha,retiredAt:m.retiredAt});
  const effect=f=>{const ledger=localCopyEffectLedger(root);try{return f(ledger);}finally{ledger.close();}};
  const summary=w=>({status:w.status==='VERIFICADO'?'VERIFICADO':'RESULTADO_DESCONOCIDO',
    canVerify:['EFECTO_INICIADO','FALLO_SIN_EFECTO'].includes(w.status),canResume:['RESERVADO','FALLO_SIN_EFECTO'].includes(w.status),
    operationId:w.operationId,cycleId:w.cycleId,notice:w.status==='FALLO_SIN_EFECTO'
      ?'Se comprobó que el intento no eliminó esta copia. Los ejecutores anteriores quedaron invalidados. Puedes reanudar expresamente el mismo trabajo; consultar no borra.'
      :undefined});
  const authorize=async(token)=>{
    const decoded=await auth.verifyIdToken(token,true),p=(await db.doc('usuarios/'+decoded.uid).get()).data();
    assert(P.isGeneral(p)&&p.authUid===decoded.uid&&typeof p.name==='string'&&p.name.trim(),'SOLO_SISTEMAS_VIGENTE');
    return {uid:decoded.uid,name:p.name.trim(),role:p.baseRole};
  };
  return async(token,body)=>{
    const {cycleId,reason,confirmed,operationId,action='delete',selectionBinding:selection}=body||{};
    assert(allowed.test(cycleId||'')&&/^fixture-r04-delete-[a-f0-9-]{20,80}$/.test(operationId||'')&&
      ['delete','status','verify','resume'].includes(action),'OPERACION_FICTICIA_INVALIDA');
    const actor=await authorize(token),work=db.doc('r04_control/cycle-delete-'+operationId);
    if(action==='status'){
      const prior=(await work.get()).data();
      if(!prior)return{status:'NO_ENCONTRADO',operationId,cycleId};
      assert(prior.cycleId===cycleId&&prior.actor.uid===actor.uid,'OPERACION_NO_COINCIDE');
      return summary(prior);
    }
    // Explicit resumption is allowed only before an effect was dispatched.
    // The original identity, selection and confirmation are kept; a read or a
    // process restart never dispatches this operation automatically.
    if(action==='resume'){
      const prior=(await work.get()).data();
      assert(prior?.cycleId===cycleId&&prior.actor.uid===actor.uid,'OPERACION_NO_COINCIDE');
      if(prior.status==='VERIFICADO')return {status:'VERIFICADO',operationId,cycleId};
      assert(['RESERVADO','FALLO_SIN_EFECTO'].includes(prior.status),'RESULTADO_REQUIERE_VERIFICACION_NO_REEJECUCION');
      return executeReserved(prior,actor,work,operationId,cycleId,token);
    }
    // This explicit action never unlinks anything. It only verifies the exact
    // effect recorded before an interrupted response and closes its receipt.
    if(action==='verify'){
      const prior=(await work.get()).data();
      assert(prior?.cycleId===cycleId&&prior.actor.uid===actor.uid,'OPERACION_NO_COINCIDE');
      if(prior.status==='VERIFICADO')return {status:'VERIFICADO',operationId,cycleId};
      assert(['EFECTO_INICIADO','FALLO_SIN_EFECTO'].includes(prior.status),'RESULTADO_REQUIERE_REVISION');
      // Older attempts without a physical identity/receipt cannot be upgraded
      // from "file present" to "no effect" by inventing a receipt now.
      assert(prior.effectReceipt,'RESULTADO_SIN_VERIFICAR: falta el recibo físico del intento original; no se puede autorizar su repetición.');
      try{await validateCurrent(prior,actor,work,operationId,cycleId);}catch(e){
        const completed=(await work.get()).data();if(completed?.status==='VERIFICADO')return summary(completed);throw e;
      }
      const verified=effect(l=>l.verify(operationId,binding(prior.marker)));
      if(verified.result==='ABSENCE_CONFIRMED')return finish(prior.marker,prior.protectedCopies||[],actor,work,operationId,cycleId,token,verified);
      await guardedWrite(db,async tx=>{
        const w=await validateTransaction(tx,prior,actor,work,operationId,cycleId,['EFECTO_INICIADO','FALLO_SIN_EFECTO']);
        if((w.effectReceipt?.fence||0)>verified.fence)return;
        tx.update(work,{status:'FALLO_SIN_EFECTO',effectReceipt:verified});
      });
      return summary((await work.get()).data());
    }
    assert(typeof reason==='string'&&reason.trim().length>=4&&reason.length<=500&&confirmed===true,
      'SELECCION_MOTIVO_Y_CONFIRMACION_REQUERIDOS');
    assert(/^[a-f0-9]{64}$/.test(selection||''),'COPIA_SELECCIONADA_REQUERIDA');
    const pre=await db.runTransaction(async tx=>{
      const prior=(await tx.get(work)).data();
      if(prior){assert(prior.cycleId===cycleId&&prior.actor.uid===actor.uid&&prior.reason===reason.trim()&&selectionBinding(prior.marker)===selection,'OPERACION_NO_COINCIDE');return {prior};}
      const profile=(await tx.get(db.doc('usuarios/'+actor.uid))).data();
      assert(P.isGeneral(profile)&&profile.authUid===actor.uid,'SOLO_SISTEMAS_VIGENTE');
      const marker=(await tx.get(db.doc('ciclos_retirados/id_'+cycleId))).data();
      assert(selectionBinding(marker)===selection,'COPIA_SELECCIONADA_CAMBIO');
      assert(marker?.id===cycleId&&/^[a-f0-9]{64}$/.test(marker.planSha||'')&&
        /^[a-f0-9]{64}$/.test(marker.copySha||'')&&/^\d{2}-\d$/.test(marker.code||''),'CICLO_FICTICIO_NO_AUTORIZADO');
      const [alias,job,live,liveCode]=await Promise.all([tx.get(db.doc('ciclos_retirados/code_'+marker.code)),
        tx.get(db.doc('r04_control/c05-laboratory-job-'+marker.jobId)),tx.get(db.doc('ciclos/'+cycleId)),
        tx.get(db.collection('ciclos').where('code','==',marker.code).limit(1))]);
      assert(same(marker,alias.data())&&!live.exists&&liveCode.empty&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(marker.retiredAt||'')&&Number.isFinite(Date.parse(marker.retiredAt))&&
        Date.parse(marker.retiredAt)<=Date.now()&&job.data()?.status==='COMPLETADO'&&job.data()?.jobId===marker.jobId&&
        job.data()?.cycle?.id===marker.id&&job.data()?.cycle?.code===marker.code&&Number.isSafeInteger(job.data()?.total)&&
        job.data()?.cursor===job.data()?.total+1&&job.data()?.planSha===marker.planSha&&job.data()?.copySha===marker.copySha&&job.data()?.finishedAt===marker.retiredAt,
      'RETIRO_FICTICIO_NO_VERIFICADO');
      return {marker,job:job.data()};
    });
    if(pre.prior)return pre.prior.status==='VERIFICADO'
      ?{status:'VERIFICADO',operationId,cycleId,notice:'Copia local eliminada; no certifica otras copias.'}
      :{status:'RESULTADO_DESCONOCIDO',operationId,cycleId,notice:'Consulta el trabajo; no repitas la eliminación.'};
    const archive=await loadRetiredArchive(root,pre.marker,pre.job);
    assert(!archive.copyInventory.blockers.length,'COPIAS_INDIVIDUALES_REQUIEREN_PROTECCION');
    const subcollections=await Promise.all([db.doc('ciclos_retirados/id_'+cycleId).listCollections(),db.doc('ciclos_retirados/code_'+pre.marker.code).listCollections()]);
    assert(subcollections.every(rows=>rows.length===0),'DEPENDENCIA_SIN_CLASIFICAR');
    const folder=join(root,pre.marker.planSha),file=join(folder,'copia.json');
    assert(dirname(folder)===root&&(await realpath(folder)).toLowerCase()===folder.toLowerCase(), 'RUTA_FICTICIA_INVALIDA');
    if(pre.marker.fixtureOwner){
      const owned=JSON.parse(await readFile(join(folder,'r04-fixture-owner.json'),'utf8'));
      assert(owned.type==='R04_4225_NEW_FIXTURE'&&owned.cycleId===cycleId&&owned.planSha===pre.marker.planSha&&
        owned.copySha===pre.marker.copySha,'PROPIEDAD_FICTICIA_NO_VERIFICADA');
    }
    const copyId=C.copyIdForCycle(pre.marker),gateRef=db.doc(C.COL.gates+'/'+copyId);
    await guardedWrite(db,async tx=>{
      const p=(await tx.get(db.doc('usuarios/'+actor.uid))).data();assert(P.isGeneral(p)&&p.authUid===actor.uid,'SOLO_SISTEMAS_VIGENTE');
      const marker=(await tx.get(db.doc('ciclos_retirados/id_'+cycleId))).data();
      const alias=(await tx.get(db.doc('ciclos_retirados/code_'+pre.marker.code))).data();
      const gate=(await tx.get(gateRef)).data()||{epoch:0,admission:'OPEN',owner:null,readerSerial:0};
      const readers=await tx.get(db.collection(C.COL.readers).where('copyId','==',copyId));
      const derivatives=await tx.get(db.collection(C.COL.derived));
      // An explicit package selection does not authorize destruction of its
      // protected members. Keep matching independent copies, fenced against
      // restoration/destruction until this package's result is verified.
      const protectedCopies=[];
      if(archive.copyInventory.members.length){
        const independent=await tx.get(db.collection('recuperacion_asignaciones'));
        for(const member of archive.copyInventory.members){
          const s=independent.docs.find(d=>C.copyIdForArchive(d.id)===member.independentCopyId);
          assert(s,'COPIAS_INDIVIDUALES_REQUIEREN_PROTECCION');
          const d=C.archiveDescriptor(s.id,s.data()),ig=await C.assertReadable(tx,db,d.copyId);
          const active=await tx.get(db.doc('asignaciones/'+member.subjectId));
          const subject=(await tx.get(db.doc(C.COL.subjects+'/'+C.hash(member.subjectId)))).data();
          assert(d.state==='RECOVERABLE'&&d.subjectId===member.subjectId&&d.generation===member.generation&&
            d.contentHash===member.contentHash&&d.retainUntil>=member.retainUntil&&!ig.preservationOwner,
            'COPIAS_INDIVIDUALES_REQUIEREN_PROTECCION');
          assert(!active.exists&&(!subject||subject.generation===member.generation&&subject.state==='RECOVERABLE'),
            'COPIA_INDIVIDUAL_RESTAURADA_O_GENERACION_CAMBIO');
          protectedCopies.push({copyId:d.copyId,sourcePath:d.sourcePath,sourceHash:d.sourceHash,gate:ig});
        }
      }
      assert(same(marker,pre.marker)&&same(alias,marker)&&gate.admission==='OPEN'&&!gate.preservationOwner&&
        readers.docs.every(d=>Records.supported(C.COL.readers,d.id,d.data())&&(d.data().state!=='OPEN'||d.data().expiresAt<=Date.now())),
      'COPIA_CAMBIO_O_TIENE_LECTURAS');
      assertNoUnresolvedDerivatives(copyId,derivatives.docs);
      tx.create(work,{cycleId,operationId,actor,reason:reason.trim(),marker,status:'RESERVADO',protectedCopies:protectedCopies.map(({gate,...d})=>d),createdAt:new Date().toISOString()});
      for(const d of protectedCopies)tx.set(db.doc(C.COL.gates+'/'+d.copyId),{...d.gate,preservationOwner:operationId});
      tx.set(gateRef,{...gate,admission:'CLOSED',owner:operationId,epoch:gate.epoch+1});
    });
    await hooks.afterReserve?.();
    return executeReserved((await work.get()).data(),actor,work,operationId,cycleId,token);
  };
  async function executeReserved(reserved,actor,work,operationId,cycleId,token){
    const marker=reserved.marker;
    await authorize(token);
    await validateCurrent(reserved,actor,work,operationId,cycleId);
    const prepared=effect(l=>reserved.status==='FALLO_SIN_EFECTO'
      ?l.rearm(operationId,binding(marker),reserved.effectReceipt?.fence)
      :l.prepare(operationId,binding(marker)));
    assert(prepared.result==='PREPARED','RESULTADO_REQUIERE_VERIFICACION_NO_REEJECUCION');
    await guardedWrite(db,async tx=>{
      await validateTransaction(tx,reserved,actor,work,operationId,cycleId,[reserved.status]);
      tx.update(work,{status:'EFECTO_INICIADO',effectReceipt:prepared});
    });
    await hooks.beforeDispatch?.();
    await authorize(token);
    await validateCurrent(reserved,actor,work,operationId,cycleId,['EFECTO_INICIADO']);
    const dispatched=effect(l=>l.dispatch(operationId,binding(marker),prepared.fence));
    await hooks.afterUnlink?.();
    return finish(marker,reserved.protectedCopies||[],actor,work,operationId,cycleId,token,dispatched);
  }
  async function validateTransaction(tx,prior,actor,work,operationId,cycleId,states){
    const p=(await tx.get(db.doc('usuarios/'+actor.uid))).data(),w=(await tx.get(work)).data(),marker=prior.marker,
      copyId=C.copyIdForCycle(marker),g=(await tx.get(db.doc(C.COL.gates+'/'+copyId))).data();
    assert(P.isGeneral(p)&&p.authUid===actor.uid&&states.includes(w?.status)&&g?.owner===operationId&&g.admission==='CLOSED'&&!g.preservationOwner,'AUTORIZACION_O_RESERVA_CAMBIO');
    const m=(await tx.get(db.doc('ciclos_retirados/id_'+cycleId))).data(),a=(await tx.get(db.doc('ciclos_retirados/code_'+marker.code))).data();
    assert(same(m,marker)&&same(a,m),'COPIA_SELECCIONADA_CAMBIO');
    const readers=await tx.get(db.collection(C.COL.readers).where('copyId','==',copyId)),derivatives=await tx.get(db.collection(C.COL.derived));
    assert(readers.docs.every(d=>Records.supported(C.COL.readers,d.id,d.data())&&(d.data().state!=='OPEN'||d.data().expiresAt<=Date.now())),'COPIA_CAMBIO_O_TIENE_LECTURAS');
    assertNoUnresolvedDerivatives(copyId,derivatives.docs);
    for(const d of w.protectedCopies||[]){const s=(await tx.get(db.doc(d.sourcePath))).data(),ig=(await tx.get(db.doc(C.COL.gates+'/'+d.copyId))).data();
      assert(s&&C.hash(s)===d.sourceHash&&ig?.preservationOwner===operationId,'COPIA_INDEPENDIENTE_CAMBIO');}
    return w;
  }
  async function validateCurrent(prior,actor,work,operationId,cycleId,states=[prior.status]){
    return db.runTransaction(tx=>validateTransaction(tx,prior,actor,work,operationId,cycleId,states));
  }
  async function finish(marker,protectedCopies,actor,work,operationId,cycleId,token,physicalReceipt){
    await authorize(token);
    const folder=join(root,marker.planSha),file=join(folder,'copia.json');
    assert(dirname(folder)===root&&(await realpath(folder)).toLowerCase()===folder.toLowerCase(),'RUTA_FICTICIA_INVALIDA');
    let exists=true;try{await lstat(file);}catch(e){if(e.code==='ENOENT')exists=false;else throw e;}
    assert(!exists,'RESULTADO_SIN_VERIFICAR: la copia sigue presente; no se repitió la eliminación.');
    const gateRef=db.doc(C.COL.gates+'/'+C.copyIdForCycle(marker));
    await guardedWrite(db,async tx=>{
      const p=(await tx.get(db.doc('usuarios/'+actor.uid))).data();assert(P.isGeneral(p)&&p.authUid===actor.uid,'SOLO_SISTEMAS_VIGENTE');
      const w=(await tx.get(work)).data(),m=(await tx.get(db.doc('ciclos_retirados/id_'+cycleId))).data(),
        a=(await tx.get(db.doc('ciclos_retirados/code_'+marker.code))).data(),g=(await tx.get(gateRef)).data();
      if(w?.status==='VERIFICADO')return;
      assert(['EFECTO_INICIADO','FALLO_SIN_EFECTO'].includes(w?.status)&&same(m,marker)&&same(a,m)&&g?.owner===operationId&&physicalReceipt?.result==='ABSENCE_CONFIRMED','RESULTADO_REQUIERE_REVISION');
      await validateTransaction(tx,{marker},actor,work,operationId,cycleId,['EFECTO_INICIADO','FALLO_SIN_EFECTO']);
      const preserved=[];
      for(const d of protectedCopies){const s=(await tx.get(db.doc(d.sourcePath))).data(),ig=(await tx.get(db.doc(C.COL.gates+'/'+d.copyId))).data();
        assert(s&&C.hash(s)===d.sourceHash&&ig?.preservationOwner===operationId,'COPIA_INDEPENDIENTE_CAMBIO');preserved.push({d,ig});}
      tx.delete(db.doc('ciclos_retirados/id_'+cycleId));tx.delete(db.doc('ciclos_retirados/code_'+m.code));
      // The retired marker is gone; new reads cannot resolve this copy. Release
      // the fence while advancing its epoch so old read tickets stay invalid.
      tx.set(gateRef,{...g,admission:'OPEN',owner:null,epoch:g.epoch+1});
      tx.delete(db.doc(C.COL.catalog+'/'+C.copyIdForCycle(marker)));
      for(const {d,ig} of preserved)tx.set(db.doc(C.COL.gates+'/'+d.copyId),{...ig,preservationOwner:null});
      tx.update(work,{status:'VERIFICADO',effectReceipt:physicalReceipt,finishedAt:new Date().toISOString()});
      tx.create(db.doc('bitacora/'+operationId),{module:'Ciclos',action:'ELIMINACION_CICLO_LOCAL',source:'SERVIDOR',
        entity:'ciclos_retirados',entityId:cycleId,actorId:actor.uid,user:actor.name,userRole:actor.role,
        createdAt:new Date().toISOString(),description:'Eliminación de copia local del ciclo '+m.code,
        metadata:{reason:w.reason,operationId,copySha:m.copySha,preservedCopyIds:protectedCopies.map(d=>d.copyId),simulation:true}});
    });
    return {status:'VERIFICADO',operationId,cycleId,notice:'Copia local eliminada; no certifica otras copias.'};
  }
}
