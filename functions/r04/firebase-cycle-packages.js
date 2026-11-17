'use strict';
const {randomUUID}=require('node:crypto');
const {valid,id,sha}=require('./firebase-custody');
const {operationalPolicy}=require('./operational-policy');
const Copies=require('./copy-coordination');
const {validateFirebaseArchive}=require('./retired-cycle-artifact');
const {minimalAudit}=require('../shared/minimal-audit');
const {createCycleGateway}=require('./firebase-cycle-gateway');
const {scanTransaction}=require('../shared/transaction-scan');
const path=id=>'r04_control/r04-package-'+id;
const ref=(db,id)=>db.doc(path(id));
const loadCore=()=>Promise.all([import('./cycle-core/plan.mjs'),import('./cycle-core/inventory.mjs'),import('./cycle-core/wire.mjs'),import('./cycle-core/retire.mjs'),import('./cycle-core/metadata.mjs')]);
async function buildCopy(cut,requestedCycle,planId){
 const [core,{inventory},wire]=await loadCore(),graph=inventory(cut,requestedCycle);
 valid(!graph.blockers.length,'DEPENDENCIAS_SIN_RESOLVER');
 const m={schema:core.SCHEMA,custody:'FIREBASE_STORAGE',planId,state:'PREPARANDO',preparedAt:cut.readTime,
  requestedCycle,source:{namespace:cut.namespace,readTime:cut.readTime,snapshotSha256:core.snapshotDigest(cut),pages:cut.pages},
  cycle:graph.cycle,protectedHistorical:graph.protectedHistorical,entries:graph.entries,blockers:[],counts:core.counts(graph.entries),
  inventorySha256:wire.fingerprint(graph.entries),scanComplete:true};
 const rows=new Map(cut.rows.map(r=>[r.path,r]));
 const copy={schema:core.SCHEMA,custody:'FIREBASE_STORAGE',planId,source:cut.namespace,cut:cut.readTime,cycle:graph.cycle,
  inventorySha256:m.inventorySha256,preparation:m,records:graph.entries.filter(e=>e.copy).map(e=>({path:e.path,fields:rows.get(e.path).fields}))};
 const members=copy.records.filter(r=>/^recuperacion_asignaciones\/[^/]+$/.test(r.path)).map(r=>{
  const d=Copies.archiveDescriptor(r.path.split('/')[1],wire.interpret(r.fields));
  return {subjectId:d.subjectId,generation:d.generation,contentHash:d.contentHash,state:d.state,retainUntil:d.retainUntil,independentCopyId:d.copyId};
 });
 return {m,rows,copy,members,bytes:Buffer.from(wire.canonical(copy)+'\n')};
}
function createFirebaseCyclePackages(db,{custody,source,policy=operationalPolicy,now=()=>new Date().toISOString()}){
 async function actor(tx,auth){return Copies.systems(tx,db,auth);}
 async function transaction(auth,op){return db.runTransaction(async tx=>{await policy(db,'cycles',tx);const who=await actor(tx,auth);return op(tx,who);});}
 async function row(auth,planId){valid(id(planId),'R04_PLAN_REQUIRED');return transaction(auth,async tx=>{const s=await tx.get(ref(db,planId));valid(s.exists,'R04_PLAN_MISSING');return s.data();});}
 async function readCopy(p){
  valid(p.archive,'R04_COPY_WRITE_UNCONFIRMED');const bytes=await custody.read(p.archive),copy=JSON.parse(bytes);
  valid(copy.planId===p.planId&&copy.custody==='FIREBASE_STORAGE'&&copy.preparation?.source?.namespace===source.namespace,'R04_PACKAGE_BINDING_INVALID');
  return copy;
 }
 async function summary(p){
  const jobId=(await import('./cycle-core/wire.mjs')).fingerprint([source.namespace,p.planId]).slice(0,32);
  const j=(await db.doc('r04_control/c05-job-'+jobId).get()).data();
  return {planId:p.planId,cycle:p.cycle,state:p.state,phase:p.phase,blockers:p.blockers||[],counts:p.counts||{},copySha:p.archive?.sha256||null,
   manifestSha:p.planSha||null,custody:'FIREBASE_STORAGE',...(j?{job:{...j,slotReleased:j.status==='COMPLETADO'}}:{})};
 }
 async function prepare(auth,input){
  valid(id(input.operationId)&&id(input.cycleId)&&/^\d{2}-\d$/.test(input.cycleCode)&&Number.isSafeInteger(input.expectedRevision)&&input.confirmed===true&&typeof input.reason==='string'&&input.reason.trim().length>=4,'R04_INPUT_INVALID');
  const [core,{inventory},wire]=await loadCore(),planId=wire.fingerprint([auth.uid,input.operationId]);
  const requestedCycle={cycleId:input.cycleId,cycleCode:input.cycleCode,expectedRevision:input.expectedRevision};
  const intent=wire.fingerprint({...requestedCycle,reason:input.reason.trim()});
  const reserved=await transaction(auth,async(tx,who)=>{
   const s=await tx.get(ref(db,planId));
   if(s.exists){valid(s.data().intent===intent,'R04_OPERATION_REUSED');return false;}
   const f=(await tx.get(db.doc('r04_control/release-policy'))).data();
   valid(['OPEN','FINISHED'].includes(f.retirementState),'RETIRO_EN_CURSO');
   const pending=await scanTransaction(tx,db.collection('r04_control').orderBy('__name__').startAt('r04-package-').endAt('r04-package-\uf8ff'),{ordered:true});
   valid(!pending.docs.some(d=>d.data().cycle?.id===input.cycleId&&d.data().phase!=='BLOCKED'),'R04_EXISTING_CYCLE_PLAN');
   tx.create(ref(db,planId),{schema:1,planId,intent,actor:who,reason:input.reason.trim(),operationId:input.operationId,cycle:{id:input.cycleId,code:input.cycleCode},state:'PREPARANDO',phase:'SCANNING',prepareEpoch:1,requestedCycle,createdAt:now()});
   tx.update(db.doc('r04_control/release-policy'),{retirementState:'LOCKED',retirementOwner:planId,retirementPhase:'PREPARING',securityReductions:[],token:randomUUID()});
   return true;
  });
  if(!reserved)return summary(await row(auth,planId));
  return prepareReserved(auth,planId,requestedCycle,1);
 }
 async function prepareReserved(auth,planId,requestedCycle,epoch){
  const [core]=await loadCore();
  try{
   const cut=await source.scan();core.actorFrom(cut.rows.find(r=>r.path==='usuarios/'+auth.uid),auth.uid);
   const {m,rows,copy,members,bytes}=await buildCopy(cut,requestedCycle,planId);
   await transaction(auth,async tx=>{const p=(await tx.get(ref(db,planId))).data();valid(p.phase==='SCANNING'&&p.prepareEpoch===epoch,'R04_PLAN_CHANGED');
    const {Timestamp}=require('firebase-admin/firestore');
    for(const r of copy.records){
     const original=rows.get(r.path),current=await tx.get(db.doc(r.path)),[seconds,fraction='']=original.updateTime.replace('Z','').split('.');
     const instant=new Timestamp(Date.parse(seconds+'Z')/1000,Number(fraction.padEnd(9,'0')));
     valid(current.exists&&current.updateTime.isEqual(instant),'ORIGEN_CAMBIO');
    }
    const assignmentIds=[...new Set([...members.map(m=>m.subjectId),...copy.records.filter(r=>/^asignaciones\/[^/]+$/.test(r.path)).map(r=>r.path.split('/')[1])])];
    tx.update(ref(db,planId),{phase:'COPY_PENDING',members,assignmentIds,sourceCut:m.source,artifactIntent:{bucket:'spai-6ef68-academic-r04',object:'r04/cycles/'+m.cycle.id+'/'+planId+'/archive.json',sha256:sha(bytes),bytes:bytes.length},counts:m.counts});});
   const archive=await custody.write({cycleId:m.cycle.id,planId,kind:'archive',value:copy});
   await transaction(auth,async tx=>{const p=(await tx.get(ref(db,planId))).data();valid(p.phase==='COPY_PENDING'&&p.artifactIntent.sha256===archive.sha256,'R04_PLAN_CHANGED');
    tx.update(ref(db,planId),{archive,phase:'WAITING_VERIFIER'});});
  }catch(e){
   await transaction(auth,async tx=>{const p=(await tx.get(ref(db,planId))).data();
    if(p.prepareEpoch!==epoch||!['SCANNING','COPY_PENDING'].includes(p.phase))return;
    const f=(await tx.get(db.doc('r04_control/release-policy'))).data();
    // A Storage intent is durable before dispatch. An uncertain write is never
    // relabelled as absent, retried with a different cut, or discarded.
    tx.update(ref(db,planId),{state:p.artifactIntent?'PREPARANDO':'BLOQUEADO',phase:p.artifactIntent?'COPY_UNCERTAIN':'BLOCKED',
     blockers:[{code:e.code||'PREPARATION_FAILED',reason:String(e.message).slice(0,300)}]});
    if(!p.artifactIntent&&f.retirementOwner===planId&&f.retirementPhase==='PREPARING')tx.update(db.doc('r04_control/release-policy'),{retirementState:'OPEN',retirementOwner:null,retirementPhase:null,token:randomUUID()});
   });
  }
  return summary(await row(auth,planId));
 }
 async function recover(auth,planId){
  let p=await row(auth,planId);
  if(p.phase==='SCANNING'){
   const epoch=await transaction(auth,async tx=>{const current=(await tx.get(ref(db,planId))).data();
    valid(current.phase==='SCANNING'&&Number.isSafeInteger(current.prepareEpoch),'R04_PLAN_CHANGED');
    tx.update(ref(db,planId),{prepareEpoch:current.prepareEpoch+1});return current.prepareEpoch+1;});
   return prepareReserved(auth,planId,p.requestedCycle,epoch);
  }
  if(['COPY_UNCERTAIN','COPY_PENDING'].includes(p.phase)){
   let archive;
   try{archive=await custody.locate(p.artifactIntent);}catch(error){
    if(Number(error.code)!==404)throw error;
    const [core]=await loadCore(),cut=await source.scan();
    valid(core.snapshotDigest(cut)===p.sourceCut?.snapshotSha256,'ORIGEN_CAMBIO');
    const {copy,bytes}=await buildCopy({...cut,readTime:p.sourceCut.readTime,pages:p.sourceCut.pages},p.requestedCycle,planId);
    valid(sha(bytes)===p.artifactIntent.sha256&&bytes.length===p.artifactIntent.bytes,'R04_SEALED_COPY_CHANGED');
    archive=await custody.write({cycleId:p.cycle.id,planId,kind:'archive',value:copy});
   }
   await transaction(auth,async tx=>{const current=(await tx.get(ref(db,planId))).data();valid(['COPY_UNCERTAIN','COPY_PENDING'].includes(current.phase),'R04_PLAN_CHANGED');tx.update(ref(db,planId),{archive,phase:'WAITING_VERIFIER',blockers:[]});});
  }else if(p.phase==='VERIFIER_FAILED'&&p.verification?.cleanupVerified===true){
   await transaction(auth,async tx=>{const current=(await tx.get(ref(db,planId))).data();valid(current.claimId===p.claimId&&current.phase==='VERIFIER_FAILED','R04_PLAN_CHANGED');tx.update(ref(db,planId),{state:'PREPARANDO',phase:'WAITING_VERIFIER',blockers:[],claimId:null});});
  }else if(p.phase==='VERIFIER_CONFIRMED')await seal(planId);
  return summary(await row(auth,planId));
 }
 // Called only by the IAM-protected verifier endpoint, never by the SPA.
 async function claim(verifierId,requestedClaimId=randomUUID()){
  valid(id(requestedClaimId),'R04_VERIFIER_CLAIM_REQUIRED');
  const p=await db.runTransaction(async tx=>{
   await policy(db,'verifier',tx);
   const list=await scanTransaction(tx,db.collection('r04_control').orderBy('__name__').startAt('r04-package-').endAt('r04-package-\uf8ff'),{ordered:true});
   const prior=list.docs.find(s=>s.data().claimId===requestedClaimId&&s.data().verifierId===verifierId);
   if(prior){valid(prior.data().phase==='VERIFYING','R04_CLAIM_ALREADY_FINISHED');return prior.data();}
   const selected=list.docs.find(s=>s.data().phase==='WAITING_VERIFIER');if(!selected)return null;
   const v=selected.data(),claimId=requestedClaimId;
   tx.update(selected.ref,{phase:'VERIFYING',claimId,verifierId,verificationStartedAt:now()});
   return {...v,claimId,verifierId};
  });
  if(!p)return null;
  const copy=await readCopy(p);
  return {planId:p.planId,claimId:p.claimId,archive:p.archive,copy,manifest:copy.preparation};
 }
 async function complete(verifierId,input){
  valid(id(input.planId)&&id(input.claimId),'R04_VERIFIER_IDENTITY_REQUIRED');
  const p=(await ref(db,input.planId).get()).data();valid(p?.claimId===input.claimId&&p.verifierId===verifierId,'R04_STALE_VERIFIER');
  if(p.phase==='VERIFIER_CONFIRMED'||p.state==='VERIFICADO_FIREBASE'){await seal(p.planId);return {state:'CONFIRMED'};}
  const copy=await readCopy(p),[, ,wire]=await loadCore();
  const expected=wire.fingerprint(copy.records.map(r=>({path:r.path,fields:wire.remap(r.fields,copy.source,copy.source)})));
  const v=input.verification;
  valid(v&&typeof v.cleanupVerified==='boolean','R04_CLEANUP_RESULT_REQUIRED');
  const success=v.cleanupVerified===true&&v.sourceSha256===expected&&v.restoredSha256===expected&&
   v.archiveGeneration===p.archive.generation&&v.archiveSha256===p.archive.sha256&&
   v.documents===copy.records.length&&/^projects\/demo-spai-r04-c05-plan-target\/databases\/c05-[a-z0-9-]+$/.test(v.destination)&&
   v.workersStarted===false&&v.authImported===false&&v.storageImported===false;
  const receipt={cleanupVerified:v.cleanupVerified,sourceSha256:v.sourceSha256||null,restoredSha256:v.restoredSha256||null,
   archiveGeneration:p.archive.generation,archiveSha256:p.archive.sha256,documents:Number.isSafeInteger(v.documents)?v.documents:0,
   destination:v.destination||null,workersStarted:v.workersStarted??null,authImported:v.authImported??null,storageImported:v.storageImported??null,
   verifierId,claimId:p.claimId,at:now(),temporaryResource:v.temporaryResource||null,result:success?'VERIFIED':'FAILED'};
  await db.runTransaction(async tx=>{
   await policy(db,'verifier',tx);const current=(await tx.get(ref(db,p.planId))).data();
   valid(current.phase==='VERIFYING'&&current.claimId===input.claimId&&current.verifierId===verifierId,'R04_STALE_VERIFIER');
   tx.update(ref(db,p.planId),{verification:receipt,phase:success?'VERIFIER_CONFIRMED':'VERIFIER_FAILED',
    blockers:success?[]:[{code:'RESTORE_OR_CLEANUP_NOT_VERIFIED',reason:'Revisar el recibo del verificador original; no se ha autorizado el retiro.'}]});
  });
  if(success)await seal(p.planId);
  return {state:success?'CONFIRMED':'BLOCKED'};
 }
 async function seal(planId){
  const p=(await ref(db,planId).get()).data();
  if(p?.state==='VERIFICADO_FIREBASE')return;
  valid(p?.phase==='VERIFIER_CONFIRMED'&&p.verification?.result==='VERIFIED','R04_RESTORE_PROOF_REQUIRED');
  await policy(db,'cycles');
  const copy=await readCopy(p),[, ,wire]=await loadCore();
  const m={...copy.preparation,state:'VERIFICADO_FIREBASE',artifact:p.archive,verification:p.verification};
  const marker={id:m.cycle.id,code:m.cycle.code,planSha:wire.fingerprint(m),copySha:p.archive.sha256};
  validateFirebaseArchive(await custody.read(p.archive),m,marker);
  const manifest=await custody.write({cycleId:m.cycle.id,planId,kind:'manifest',value:m});
  await db.runTransaction(async tx=>{await policy(db,'cycles',tx);const current=(await tx.get(ref(db,planId))).data();
   valid(current.claimId===p.claimId&&current.phase==='VERIFIER_CONFIRMED','R04_STALE_VERIFIER');
   tx.update(ref(db,planId),{state:'VERIFICADO_FIREBASE',phase:'READY',manifest,planSha:marker.planSha});});
 }
 async function bundle(p){
  valid(p.state==='VERIFICADO_FIREBASE'&&p.manifest,'R04_RESTORE_PROOF_REQUIRED');
  async function verify(){
   const m=JSON.parse(await custody.read(p.manifest)),bytes=await custody.read(p.archive);
   validateFirebaseArchive(bytes,m,{id:p.cycle.id,code:p.cycle.code,planSha:p.planSha,copySha:p.archive.sha256});return m;
  }
  return {manifest:await verify(),locator:p.manifest,verify};
 }
 async function engine(p){
  const b=await bundle(p),[, ,wire,{firebaseRetirement},{fields}]=await loadCore();
  const gateway=createCycleGateway(source,{onFinish:async(creates,updates)=>{
   const marker=wire.interpret(creates.find(r=>r.path.startsWith('ciclos_retirados/id_')).fields),job=wire.interpret(updates[0].fields);
   const projection=validateFirebaseArchive(await custody.read(marker.archive),b.manifest,marker),d=Copies.cycleDescriptor(marker,job,projection);
   const audit=minimalAudit({module:'Ciclos',action:'r04.retire',entity:'ciclos_retirados',entityId:marker.id,actor:job.actor,
    createdAt:job.finishedAt,reason:job.reason,jobId:job.jobId,planSha:marker.planSha,copySha:marker.copySha,
    result:{state:'VERIFIED_FIRESTORE',receiptId:'c05-job-'+job.jobId}},'c05_'+job.jobId);
   return [{update:{name:source.namespace+'/documents/'+Copies.COL.catalog+'/'+d.copyId,fields:fields(d)},currentDocument:{exists:false}},
    {update:{name:source.namespace+'/documents/bitacora/c05_'+job.jobId,fields:fields(audit)},currentDocument:{exists:false}}];
  }});
  return firebaseRetirement(gateway,b);
 }
 async function load(_root,marker,job){
  valid(marker.custody==='FIREBASE_STORAGE'&&job.planId,'R04_STORAGE_CUSTODY_REQUIRED');
  const p=(await ref(db,job.planId).get()).data();
  valid(p?.planSha===marker.planSha&&p.archive?.generation===marker.archive?.generation,'R04_PACKAGE_BINDING_INVALID');
  const b=await bundle(p);return validateFirebaseArchive(await custody.read(p.archive),b.manifest,marker);
 }
 async function execute(auth,input){
  valid(input&&['list','status','receipt','prepare','recoverPreparation','confirm','advance'].includes(input.action),'R04_ACTION_INVALID');
  if(input.action==='list')return transaction(auth,async tx=>{
   const plans=await scanTransaction(tx,db.collection('r04_control').orderBy('__name__').startAt('r04-package-').endAt('r04-package-\uf8ff'),{ordered:true});
   const cycles=await scanTransaction(tx,db.collection('ciclos'));
   const operations=await scanTransaction(tx,db.collection('r04_control').orderBy('__name__').startAt('r04-op-').endAt('r04-op-\uf8ff'),{ordered:true});
   return {plans:await Promise.all(plans.docs.map(s=>summary(s.data()))),pendingOperations:operations.docs.map(s=>s.data()).filter(p=>p.actorUid===auth.uid&&p.state==='UNKNOWN').map(p=>({operationId:p.operationId,planId:p.planId,action:p.action,state:p.state})),cycles:cycles.docs.map(s=>({id:s.id,code:s.data().code,revision:s.data().revision||0,status:s.data().status}))};
  });
  if(input.action==='prepare')return {state:'CONFIRMED',plan:await prepare(auth,input)};
  if(input.action==='receipt'){
   valid(id(input.operationId),'R04_OPERATION_REQUIRED');
   const [, ,wire]=await loadCore();
   return transaction(auth,async tx=>{const opRef=db.doc('r04_control/r04-op-'+Copies.hash([auth.uid,input.operationId])),r=await tx.get(opRef);
    if(r.exists){
     const op=r.data();if(op.state!=='UNKNOWN')return op;
     const p=(await tx.get(ref(db,op.planId))).data(),jobId=wire.fingerprint([source.namespace,op.planId]).slice(0,32);
     if(op.action==='recoverPreparation'&&p&&!['SCANNING','COPY_PENDING','COPY_UNCERTAIN'].includes(p.phase)){
      const receipt={...op,state:'CONFIRMED',result:{plan:await summary(p)}};
      tx.set(opRef,receipt);return receipt;
     }
     const job=(await tx.get(db.doc('r04_control/c05-job-'+jobId))).data();
     const result=op.action==='confirm'?job:(await tx.get(db.doc('r04_control/c05-receipt-'+jobId+'-'+op.expectedCursor))).data();
     if(result&&p&&job&&job.planSha===p.planSha){
      const receipt={...op,state:'CONFIRMED',result:{plan:await summary(p),job,receipt:result,replayed:result.operationId!==input.operationId}};
      tx.set(opRef,receipt);return receipt;
     }
     return op;
    }
    const prepared=(await tx.get(ref(db,wire.fingerprint([auth.uid,input.operationId])))).data();
    if(prepared?.actor.uid===auth.uid&&prepared.operationId===input.operationId)return {state:'CONFIRMED',result:{plan:await summary(prepared)}};
    return {state:'UNKNOWN',message:'Sin recibo confirmado; esta lectura no ejecuta la operación.'};
   });
  }
  let p=await row(auth,input.planId);
  if(input.action==='status')return {plan:await summary(p)};
  valid(id(input.operationId)&&input.confirmed===true&&typeof input.reason==='string'&&input.reason.trim().length>=4&&input.reason.length<=1000,'R04_CONFIRMATION_REQUIRED');
  const opRef=db.doc('r04_control/r04-op-'+Copies.hash([auth.uid,input.operationId])),intent=Copies.hash(input);
  await transaction(auth,async tx=>{const previous=await tx.get(opRef);
   if(previous.exists)valid(previous.data().intent===intent,'R04_OPERATION_REUSED');
   else tx.create(opRef,{state:'UNKNOWN',intent,action:input.action,planId:p.planId,operationId:input.operationId,actorUid:auth.uid,expectedCursor:input.expectedCursor??null,createdAt:now()});});
  if(input.action==='recoverPreparation'){
   const result={state:'CONFIRMED',plan:await recover(auth,p.planId)};
   await transaction(auth,async tx=>{const previous=await tx.get(opRef);valid(previous.data().intent===intent,'R04_OPERATION_REUSED');
    tx.set(opRef,{...previous.data(),state:'CONFIRMED',result});});
   return result;
  }
  const w=await engine(p);
  const result=input.action==='confirm'?await w.start(auth,{reason:input.reason.trim(),operationId:input.operationId,codeIdentity:process.env.K_REVISION||'R04_LOCAL_VALIDATION'}):
   await w.advance(auth,input.expectedCursor,{reason:input.reason.trim(),operationId:input.operationId});
  // The engine's CAS receipt is authoritative; this convenience receipt can be
  // recovered from its exact operation identity after a lost acknowledgement.
  const job=await w.status(auth),outcome={state:'CONFIRMED',plan:await summary(p),job,receipt:result};
  await transaction(auth,async tx=>{const previous=await tx.get(opRef);valid(previous.data().intent===intent,'R04_OPERATION_REUSED');
   tx.set(opRef,{...previous.data(),state:'CONFIRMED',result:outcome});});
  return outcome;
 }
 return {execute,claim,complete,load,bundle,summary};
}
module.exports={createFirebaseCyclePackages};
