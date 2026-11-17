'use strict';
// A shared admission fence for private copies. No storage/file deletion adapter.
const {createHash,randomUUID}=require('node:crypto');
const P=require('../security/policy');
const {recoveryDeadline}=require('./retention-policy');
const {scanTransaction}=require('../shared/transaction-scan');
const {guardedWrite,readControl}=require('../cycles/retirement-fence');
const COL={catalog:'r04_copy_catalog',gates:'r04_copy_gates',readers:'r04_copy_readers',jobs:'r04_copy_jobs',subjects:'r04_copy_subjects',derived:'r04_copy_derivatives'};
const DAY=86400000;
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const hash=v=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
const check=(v,message,code='failed-precondition')=>P.assert(v,message,code);
const safe=v=>typeof v==='string'&&/^[\w.-]{1,180}$/.test(v);
const copyIdForArchive=id=>'individual_'+hash(id).slice(0,40);
const copyIdForCycle=m=>'cycle_'+hash([m.id,m.jobId,m.planSha]).slice(0,40);
const ref=(db,col,id)=>db.doc(COL[col]+'/'+id);
const deadline=(date,days)=>{const t=Date.parse(date);check(Number.isFinite(t),'COPY_DATE_REQUIRED');return new Date(t+days*DAY).toISOString();};
function archiveDescriptor(id,a){
  // Recovery already accepts the explicitly supported pre-v1 archive shape:
  // an absent schema version and absent revision mean version 0, without
  // altering the original document or weakening generation/content checks.
  const revision=a?.revision===undefined?0:a.revision;
  check(safe(id)&&safe(a?.assignmentId)&&safe(a.generation)&&a.originalPath==='asignaciones/'+a.assignmentId
    &&[undefined,1].includes(a.schemaVersion)&&['RECOVERABLE','RESTORED'].includes(a.state)&&a.snapshot?.cycle&&a.snapshot?.program
    &&Number.isSafeInteger(revision)&&revision>=0,'COPY_IDENTITY_OR_SCHEMA_UNSUPPORTED');
  const contentHash=hash({assignmentId:a.assignmentId,generation:a.generation,snapshot:a.snapshot,deletedAt:a.deletedAt});
  check(recoveryDeadline(a),'COPY_DATE_REQUIRED');
  const d={copyId:copyIdForArchive(id),kind:'INDIVIDUAL',sourcePath:'recuperacion_asignaciones/'+id,
    generation:a.generation,storageGeneration:a.generation,contentHash,sourceHash:hash(a),sourceRevision:revision,
    state:a.state,subjectId:a.assignmentId,cycle:a.snapshot.cycle,programs:[...new Set([a.snapshot.program,...(a.snapshot.sharedPrograms||[])])].sort(),
    retainedFrom:a.deletedAt,retainUntil:recoveryDeadline(a),custody:a.custody==='FIRESTORE'?'FIRESTORE':'SIMULADA_LOCAL',
    locationId:hash('recuperacion_asignaciones/'+id),members:[],restoreRoute:'r04.restore'};
  return {...d,bindingHash:hash(d)};
}
async function gate(tx,db,copyId){
  const snap=await tx.get(ref(db,'gates',copyId));
  return snap.exists?snap.data():{epoch:0,admission:'OPEN',owner:null,readerSerial:0};
}
async function assertReadable(tx,db,copyId){
  const g=await gate(tx,db,copyId);check(g.admission==='OPEN','COPY_ACCESS_CLOSED');return g;
}
// Call after all other reads, then apply the returned writes at transaction end.
async function archiveMutation(tx,db,id,a){
  const d=archiveDescriptor(id,a),g=await assertReadable(tx,db,d.copyId);
  check(!g.preservationOwner,'COPY_PRESERVATION_RESERVED');
  const previous=(await tx.get(ref(db,'catalog',d.copyId))).data();
  const subjectRef=ref(db,'subjects',hash(a.assignmentId));
  const subject=(await tx.get(subjectRef)).data();
  check(!previous||previous.generation===d.generation,'COPY_GENERATION_CHANGED','aborted');
  return ()=>{
    tx.set(ref(db,'catalog',d.copyId),d);
    tx.set(ref(db,'gates',d.copyId),{...g,epoch:g.epoch+1});
    tx.set(subjectRef,{subjectId:a.assignmentId,generation:a.generation,state:a.state,copyId:d.copyId,revision:(subject?.revision||0)+1});
  };
}
async function beginRead(tx,db,copyId,actorId){
  const control=await readControl(tx,db);
  check(control.value?.source==='laboratory'?['OPEN','FINISHED'].includes(control.value.state):control.value?.state!=='LOCKED','RETIRO_EN_CURSO');
  const g=await assertReadable(tx,db,copyId),ticketId=randomUUID();
  // This short delivery permit is NOT the five-day consultation window. A dead
  // process cannot leave a valid delivery permit forever or renew it on restart.
  const openedAt=Date.now();
  const ticket={ticketId,copyId,actorId,epoch:g.epoch,state:'OPEN',openedAt,expiresAt:openedAt+15000};
  tx.set(ref(db,'gates',copyId),{...g,readerSerial:g.readerSerial+1});
  tx.create(ref(db,'readers',ticketId),ticket);
  if(control.ref)tx.update(control.ref,{token:randomUUID()});
  return ticket;
}
async function finishRead(tx,db,ticket){
  const control=await readControl(tx,db);
  check(control.value?.source==='laboratory'?['OPEN','FINISHED'].includes(control.value.state):control.value?.state!=='LOCKED','RETIRO_EN_CURSO');
  const g=await assertReadable(tx,db,ticket.copyId),r=(await tx.get(ref(db,'readers',ticket.ticketId))).data();
  check(r?.state==='OPEN'&&r.epoch===g.epoch&&r.actorId===ticket.actorId&&Number.isSafeInteger(r.expiresAt)
    &&Date.now()<r.expiresAt,'COPY_READ_INVALIDATED','aborted');
  return ()=>{tx.update(ref(db,'readers',ticket.ticketId),{state:'CLOSED'});if(control.ref)tx.update(control.ref,{token:randomUUID()});};
}
async function releaseRead(db,ticket){
  if(!ticket)return;
  await guardedWrite(db,async tx=>{
    const r=await tx.get(ref(db,'readers',ticket.ticketId));
    if(r.exists&&r.data().state==='OPEN')tx.update(r.ref,{state:'CLOSED'});
  });
}
async function systems(tx,db,auth){
  check(auth?.uid,'Inicia sesión.','unauthenticated');
  const p=(await tx.get(db.doc('usuarios/'+auth.uid))).data();
  check(P.isGeneral(p)&&p.authUid===auth.uid&&p.name?.trim(),'Sólo Sistemas vigente.','permission-denied');
  return {uid:auth.uid,name:p.name};
}
function cycleDescriptor(m,j,archive){
  check(archive.copyInventory&&j.status==='COMPLETADO'&&m.id&&m.jobId===j.jobId,'COPY_CYCLE_NOT_VERIFIED');
  check(!archive.copyInventory.blockers?.length,'COPY_PACKAGE_MEMBERS_UNSUPPORTED');
  const d={copyId:copyIdForCycle(m),kind:'CYCLE_PACKAGE',sourcePath:'ciclos_retirados/id_'+m.id,
    generation:j.jobId,storageGeneration:m.custody==='FIREBASE_STORAGE'?m.archive.generation:m.planSha,contentHash:m.copySha,sourceRevision:hash(m),state:'RETIRED',
    subjectId:m.id,cycle:m.code,programs:[...archive.programs].sort(),retainedFrom:m.retiredAt,retainUntil:deadline(m.retiredAt,60),
    custody:m.custody==='FIREBASE_STORAGE'?'FIREBASE_STORAGE':'SIMULADA_LOCAL',locationId:hash(m.custody==='FIREBASE_STORAGE'?[m.archive.bucket,m.archive.object]:[m.planSha,'copia.json']),members:archive.copyInventory.members,
    restoreRoute:'isolated-verified-artifact',manifestHash:m.planSha};
  return {...d,bindingHash:hash(d)};
}
// This coordinator accepts only the isolated emulator. It never changes academic
// content. Jobs reference an existing executor's identity and immutable manifest;
// this is not another executor, and offers no real/simulated deletion operation.
function createCopyCoordinator(db,{custodyRoot,load,nowMillis=Date.now,readDerived,readExecutor}={}){
  check(/^demo-/.test(db.projectId)&&process.env.SPAI_LOCAL_MODE==='true'
    &&/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''),'COPY_LOCAL_EMULATOR_REQUIRED');
  const loader=load||require('./retired-cycle-artifact').loadRetiredArchive;
  const transaction=operation=>guardedWrite(db,operation);
  async function retirement(tx,m){
    check(safe(m?.id)&&/^\d{2}-\d$/.test(m.code)&&safe(m.jobId),'COPY_RETIREMENT_IDENTITY_INVALID');
    const alias=(await tx.get(db.doc('ciclos_retirados/code_'+m.code))).data();
    const j=(await tx.get(db.doc('r04_control/c05-laboratory-job-'+m.jobId))).data();
    check(['id','code','jobId','planSha','copySha','retiredAt'].every(k=>m[k]===alias?.[k])&&j?.status==='COMPLETADO'
      &&j.jobId===m.jobId&&j.cycle?.id===m.id&&j.cycle?.code===m.code&&j.finishedAt===m.retiredAt
      &&j.planSha===m.planSha&&j.copySha===m.copySha&&safe(j.planId)&&Number.isSafeInteger(j.total)&&j.cursor===j.total+1
      &&Number.isFinite(Date.parse(m.retiredAt))&&Date.parse(m.retiredAt)<=nowMillis(),'COPY_RETIREMENT_IDENTITY_INVALID');
    check(!(await tx.get(db.doc('ciclos/'+m.id))).exists&&(await tx.get(db.collection('ciclos').where('code','==',m.code).limit(1))).empty,
      'COPY_CYCLE_STILL_ACTIVE');
    return j;
  }
  async function current(tx,d,visited=new Set()){
    check(!visited.has(d.copyId)&&visited.size<50,'COPY_DERIVED_RELATION_UNKNOWN');visited.add(d.copyId);
    const source=(await tx.get(db.doc(d.sourcePath))).data();check(source,'COPY_SOURCE_MISSING');
    if(d.kind==='INDIVIDUAL')return archiveDescriptor(d.sourcePath.split('/')[1],source);
    if(d.parentCopyId){
      check(hash(source)===d.sourceHash,'COPY_DERIVED_CHANGED','aborted');
      const parent=(await tx.get(ref(db,'catalog',d.parentCopyId))).data();
      check(parent?.bindingHash===d.parentBindingHash,'COPY_PARENT_CHANGED','aborted');
      check(hash(await current(tx,parent,visited))===hash(parent),'COPY_PARENT_CHANGED','aborted');return d;
    }
    const j=await retirement(tx,source);
    check(j?.status==='COMPLETADO'&&j.planSha===source.planSha&&j.copySha===source.copySha&&j.finishedAt===source.retiredAt
      &&source.jobId===d.generation&&source.planSha===d.storageGeneration&&hash(source)===d.sourceRevision,'COPY_SOURCE_CHANGED','aborted');
    return d;
  }
  async function inventory(auth){
    // Complete cut first. File access is bracketed by a second transactional cut.
    const cut=await transaction(async tx=>{
      const actor=await systems(tx,db,auth),archives=await scanTransaction(tx,db.collection('recuperacion_asignaciones'));
      const markers=await scanTransaction(tx,db.collection('ciclos_retirados'));
      const cycles=[];
      for(const s of markers.docs.filter(s=>s.id.startsWith('id_'))){
        const m=s.data();check(m.id===s.id.slice(3),'COPY_RETIREMENT_IDENTITY_INVALID');
        const j=await retirement(tx,m);
        cycles.push({m,j});
      }
      const derived=await scanTransaction(tx,db.collection(COL.derived));
      return {actor,archives:archives.docs.map(s=>({id:s.id,a:s.data()})),cycles,derived:derived.docs.map(s=>({id:s.id,a:s.data()}))};
    });
    const descriptors=cut.archives.map(({id,a})=>archiveDescriptor(id,a));
    for(const {m,j} of cut.cycles)descriptors.push(cycleDescriptor(m,j,await loader(custodyRoot,m,j)));
    // Resolve a DAG, not text matches. Unknown parents/cycles never mean empty.
    const pending=[...cut.derived];
    while(pending.length){
      const at=pending.findIndex(x=>descriptors.some(d=>d.copyId===x.a.parentCopyId));
      check(at>=0,'COPY_DERIVED_RELATION_UNKNOWN');const {id,a}=pending.splice(at,1)[0];
      const parent=descriptors.find(d=>d.copyId===a.parentCopyId);
      check(parent.bindingHash===a.parentBindingHash,'COPY_PARENT_CHANGED');
      check(typeof readDerived==='function','COPY_DERIVED_READER_UNAVAILABLE');
      const observed=await readDerived(id);check(hash(observed)===a.observationHash,'COPY_DERIVED_UNVERIFIED');
      descriptors.push(derivedDescriptor(id,a,parent));
    }
    return transaction(async tx=>{
      await systems(tx,db,auth);
      const archives=await scanTransaction(tx,db.collection('recuperacion_asignaciones'));
      const markers=await scanTransaction(tx,db.collection('ciclos_retirados'));
      const derived=await scanTransaction(tx,db.collection(COL.derived));
      check(hash(archives.docs.map(s=>({id:s.id,a:s.data()})))===hash(cut.archives)
        &&hash(derived.docs.map(s=>({id:s.id,a:s.data()})))===hash(cut.derived)
        &&hash(markers.docs.filter(s=>s.id.startsWith('id_')).map(s=>s.data()))===hash(cut.cycles.map(c=>c.m)),
        'COPY_INVENTORY_CHANGED','aborted');
      for(const d of descriptors)if(!d.parentCopyId){await current(tx,d);}
      for(const d of descriptors)tx.set(ref(db,'catalog',d.copyId),d);
      return {mode:'SIMULACION_SIN_BORRADO',copies:descriptors,count:descriptors.length,inventoryHash:hash(descriptors),
        coverage:'Archivos R04 y paquete de retiro completado; no certifica réplicas, respaldos ni custodia institucional.'};
    });
  }
  async function prepare(auth,{jobId,manifestHash,copyIds,executorBinding=null}){
    check(safe(jobId)&&/^[a-f0-9]{64}$/.test(manifestHash)&&Array.isArray(copyIds)&&copyIds.length>0
      &&copyIds.length<=50&&new Set(copyIds).size===copyIds.length&&copyIds.every(safe),'COPY_SELECTION_REQUIRED','invalid-argument');
    return transaction(async tx=>{
      const actor=await systems(tx,db,auth),jobRef=ref(db,'jobs',jobId),prior=(await tx.get(jobRef)).data();
      if(prior){check(prior.manifestHash===manifestHash&&hash(prior.copyIds)===hash([...copyIds].sort())
        &&hash(prior.executorBinding??null)===hash(executorBinding),'COPY_JOB_REUSED','already-exists');return prior;}
      const selected=[];
      for(const id of [...copyIds].sort()){
        const d=(await tx.get(ref(db,'catalog',id))).data();check(d,'COPY_INVENTORY_REQUIRED');
        check(d.state!=='RESTORED','COPY_ALREADY_RESTORED');
        check(!d.protectedEvidence,'COPY_EVIDENCE_PROTECTED');
        check(hash(await current(tx,d))===hash(d),'COPY_SOURCE_CHANGED','aborted');await assertReadable(tx,db,id);selected.push(d);
      }
      const family=await familyCut(tx,selected);
      if(executorBinding)await verifyExecutor(jobId,manifestHash,executorBinding,selected);
      const job={jobId,manifestHash,copyIds:[...copyIds].sort(),selection:selected,selectionHash:hash(selected),family,
        ...(executorBinding?{executorBinding}:{}),
        state:'PREPARED',mode:'SIMULACION_SIN_BORRADO',actor,createdAt:new Date(nowMillis()).toISOString()};
      tx.create(jobRef,job);return job;
    });
  }
  async function checkedJob(tx,auth,jobId){
    check(safe(jobId),'COPY_JOB_INVALID','invalid-argument');
    const actor=await systems(tx,db,auth),j=(await tx.get(ref(db,'jobs',jobId))).data();check(j,'COPY_JOB_MISSING');
    check(j.mode==='SIMULACION_SIN_BORRADO'&&hash(j.selection)===j.selectionHash,'COPY_MANIFEST_CHANGED');
    if(j.executorBinding)await verifyExecutor(jobId,j.manifestHash,j.executorBinding,j.selection);
    check(!j.family||hash(await familyCut(tx,j.selection))===hash(j.family),'COPY_DERIVED_FAMILY_CHANGED','aborted');
    for(const d of j.selection){
      const live=(await tx.get(ref(db,'catalog',d.copyId))).data();
      check(live&&live.bindingHash===d.bindingHash&&hash(await current(tx,d))===hash(d),'COPY_SOURCE_CHANGED','aborted');
    }
    return {actor,j};
  }
  async function protectMembers(tx,j,earlyMembers){
    const selected=new Set(j.copyIds),preserved=[];
    for(const p of j.selection.filter(d=>d.kind!=='INDIVIDUAL'))for(const member of p.members){
      const subject=(await tx.get(ref(db,'subjects',hash(member.subjectId)))).data();
      check(!subject||subject.generation===member.generation&&subject.state===member.state,'COPY_MEMBER_RESTORED_OR_CHANGED');
      check(!(await tx.get(db.doc('asignaciones/'+member.subjectId))).exists,'COPY_MEMBER_RESTORED_OR_CHANGED');
      const id=member.independentCopyId,d=(await tx.get(ref(db,'catalog',id))).data();
      check(!d||d.generation===member.generation&&d.state===member.state,'COPY_MEMBER_RESTORED_OR_CHANGED');
      if(member.state!=='RECOVERABLE'||Date.parse(member.retainUntil)<=nowMillis())continue;
      const key=member.subjectId+'|'+member.generation;
      if(earlyMembers.includes(key))continue;
      check(d&&d.kind==='INDIVIDUAL'&&!selected.has(id)&&d.subjectId===member.subjectId&&d.generation===member.generation
        &&d.contentHash===member.contentHash&&d.restoreRoute==='r04.restore'&&d.state==='RECOVERABLE'
        &&hash(await current(tx,d))===hash(d),'COPY_INDIVIDUAL_PROTECTED');
      const g=await assertReadable(tx,db,id);check(!g.preservationOwner||g.preservationOwner===j.jobId,'COPY_PRESERVATION_RESERVED');
      preserved.push({id,g});
    }
    return [...new Map(preserved.map(x=>[x.id,x])).values()];
  }
  async function reserve(auth,{jobId,manifestHash,confirmed,reason,earlyMembers=[]}){
    check(confirmed===true&&typeof reason==='string'&&reason.trim().length>=4&&reason.length<=2000
      &&Array.isArray(earlyMembers)&&earlyMembers.every(x=>typeof x==='string'),'COPY_EXPLICIT_AUTHORIZATION_REQUIRED','invalid-argument');
    return transaction(async tx=>{
      const {actor,j}=await checkedJob(tx,auth,jobId);check(j.manifestHash===manifestHash,'COPY_MANIFEST_CHANGED');
      check(['PREPARED','RESERVED','UNCERTAIN'].includes(j.state),'COPY_JOB_NOT_RESERVABLE');
      if(j.state!=='PREPARED'){check(j.authorization.reason===reason.trim()
        &&hash(j.authorization.earlyMembers)===hash(earlyMembers),'COPY_AUTHORIZATION_CHANGED');return j;}
      const memberKeys=j.selection.flatMap(c=>c.members.map(m=>m.subjectId+'|'+m.generation));
      check(earlyMembers.every(k=>memberKeys.includes(k)),'COPY_UNKNOWN_EARLY_MEMBER','invalid-argument');
      const protectedCopies=await protectMembers(tx,j,earlyMembers),gates=[];
      const guardIds=[...new Set([...j.copyIds,...(j.family||[]).flatMap(x=>[x.id,x.parentCopyId])])].sort();
      for(const id of guardIds){const g=await assertReadable(tx,db,id);check(!g.preservationOwner,'COPY_PRESERVATION_RESERVED');gates.push({id,g});}
      const authorization={actor,reason:reason.trim(),earlyMembers,manifestHash,selectionHash:j.selectionHash,at:new Date(nowMillis()).toISOString()};
      for(const {id,g} of gates)tx.set(ref(db,'gates',id),{...g,epoch:g.epoch+1,admission:'CLOSED',owner:jobId});
      for(const {id,g} of protectedCopies)tx.set(ref(db,'gates',id),{...g,preservationOwner:jobId});
      const updated={...j,state:'RESERVED',authorization,guardIds,preserved:protectedCopies.map(x=>x.id)};tx.set(ref(db,'jobs',jobId),updated);return updated;
    });
  }
  async function validateStep(auth,jobId,{verification=false}={}){
    // Validate the original bytes again, not a new copy of a partially changed source.
    const preliminary=await transaction(async tx=>(await checkedJob(tx,auth,jobId)).j);
    // A derived marker does not replace the evidence of its parent chain.
    // Check every ancestor's original bytes/marker, not just selected children.
    const sources=new Map();
    for(const selected of preliminary.selection){let d=selected;const seen=new Set();
      while(d){check(!seen.has(d.copyId)&&seen.size<50,'COPY_DERIVED_RELATION_UNKNOWN');seen.add(d.copyId);sources.set(d.copyId,d);
        if(!d.parentCopyId)break;
        const parent=(await ref(db,'catalog',d.parentCopyId).get()).data();
        check(parent?.bindingHash===d.parentBindingHash,'COPY_PARENT_CHANGED','aborted');d=parent;
      }
    }
    for(const d of [...sources.values()].filter(c=>c.kind==='CYCLE_PACKAGE')){
      const m=(await db.doc(d.sourcePath).get()).data(),j=(await db.doc('r04_control/c05-laboratory-job-'+d.generation).get()).data();
      const actual=cycleDescriptor(m,j,await loader(custodyRoot,m,j));check(actual.bindingHash===d.bindingHash,'COPY_SOURCE_CHANGED','aborted');
    }
    for(const d of [...sources.values()].filter(c=>c.parentCopyId)){
      check(typeof readDerived==='function','COPY_DERIVED_READER_UNAVAILABLE');
      const a=(await db.doc(d.sourcePath).get()).data();check(hash(await readDerived(d.copyId))===a?.observationHash,'COPY_DERIVED_UNVERIFIED');
    }
    return transaction(async tx=>{
      const {j}=await checkedJob(tx,auth,jobId);check(j.state==='RESERVED'||verification&&j.state==='UNCERTAIN','COPY_RESULT_REQUIRES_RECONCILIATION');
      const readers=await scanTransaction(tx,db.collection(COL.readers).where('state','==','OPEN'));
      const ids=j.guardIds||j.copyIds;
      for(const id of ids){const g=await gate(tx,db,id);check(g.admission==='CLOSED'&&g.owner===jobId,'COPY_RESERVATION_LOST');
        check(!readers.docs.some(r=>r.data().copyId===id&&(!Number.isSafeInteger(r.data().expiresAt)||Date.now()<r.data().expiresAt)),'COPY_READERS_NOT_DRAINED');}
      await protectMembers(tx,j,j.authorization.earlyMembers);
      for(const r of readers.docs)if(ids.includes(r.data().copyId)&&Number.isSafeInteger(r.data().expiresAt)&&Date.now()>=r.data().expiresAt)
        tx.update(r.ref,{state:'EXPIRED'});
      return {jobId,manifestHash:j.manifestHash,selectionHash:j.selectionHash,mode:j.mode,readyForSimulatedStep:true};
    });
  }
  async function uncertain(auth,jobId){return transaction(async tx=>{
    const {j}=await checkedJob(tx,auth,jobId);check(['RESERVED','UNCERTAIN'].includes(j.state),'COPY_NOT_DISPATCHABLE');
    tx.update(ref(db,'jobs',jobId),{state:'UNCERTAIN'});return {jobId,state:'UNCERTAIN'};
  });}
  async function cancelBeforeDispatch(auth,jobId){return transaction(async tx=>{
    const {j}=await checkedJob(tx,auth,jobId);check(['PREPARED','RESERVED'].includes(j.state),'COPY_RESULT_REQUIRES_RECONCILIATION');
    // This admission-only block has no dispatch method. A consuming executor must
    // atomically mark UNCERTAIN *before* dispatch; its unknown result cannot cancel.
    const gates=[];for(const id of [...(j.guardIds||j.copyIds),...(j.preserved||[])])gates.push({id,g:await gate(tx,db,id)});
    for(const {id,g} of gates){if(g.owner===jobId)tx.set(ref(db,'gates',id),{...g,epoch:g.epoch+1,admission:'OPEN',owner:null});
      else if(g.preservationOwner===jobId)tx.set(ref(db,'gates',id),{...g,preservationOwner:null});}
    tx.update(ref(db,'jobs',jobId),{state:'CANCELLED_NO_DISPATCH'});return {jobId,state:'CANCELLED_NO_DISPATCH'};
  });}
  async function familyCut(tx,selection){
    const all=await scanTransaction(tx,db.collection(COL.derived));
    const roots=new Set(selection.map(d=>d.copyId));let changed=true;
    while(changed){changed=false;for(const s of all.docs){const p=s.data().parentCopyId;
      if(roots.has(s.id)&&!roots.has(p)){roots.add(p);changed=true;}
      if(roots.has(p)&&!roots.has(s.id)){roots.add(s.id);changed=true;}}}
    return all.docs.filter(s=>roots.has(s.id)).map(s=>({id:s.id,parentCopyId:s.data().parentCopyId,hash:hash(s.data())}));
  }
  async function verifyExecutor(id,manifestHash,binding,selection){
    check(typeof readExecutor==='function','COPY_PERSISTENT_EXECUTOR_REQUIRED');
    const e=await readExecutor(id);
    check(e&&e.binding===binding&&e.manifestHash===manifestHash&&hash(e.targets)===hash(selection.map(d=>({copyId:d.copyId,bindingHash:d.bindingHash})).sort((a,b)=>a.copyId.localeCompare(b.copyId))),
      'COPY_PERSISTENT_BINDING_CHANGED','aborted');return e;
  }
  async function registerDerived(auth,{copyId,parentCopyId,expectedParentHash}){
    check(safe(copyId)&&safe(parentCopyId)&&copyId!==parentCopyId&&typeof readDerived==='function','COPY_DERIVED_IDENTITY_REQUIRED');
    const observed=await readDerived(copyId);check(observed,'COPY_DERIVED_UNVERIFIED');
    return transaction(async tx=>{
      await systems(tx,db,auth);const parent=(await tx.get(ref(db,'catalog',parentCopyId))).data();
      check(parent?.bindingHash===expectedParentHash,'COPY_PARENT_CHANGED');await current(tx,parent);
      check(parent.state!=='RESTORED','COPY_ALREADY_RESTORED');
      const ancestors=[],seen=new Set();let ancestor=parent;
      while(ancestor){check(!seen.has(ancestor.copyId)&&seen.size<50,'COPY_DERIVED_RELATION_UNKNOWN');seen.add(ancestor.copyId);
        const g=await assertReadable(tx,db,ancestor.copyId);check(!g.preservationOwner,'COPY_PRESERVATION_RESERVED');ancestors.push({id:ancestor.copyId,g});
        ancestor=ancestor.parentCopyId?(await tx.get(ref(db,'catalog',ancestor.parentCopyId))).data():null;
      }
      check(observed.parentCopyId===parentCopyId&&observed.parentBindingHash===expectedParentHash,'COPY_DERIVED_RELATION_UNKNOWN');
      const record={...observed,observationHash:hash(observed)};derivedDescriptor(copyId,record,parent);
      const previous=await tx.get(ref(db,'derived',copyId));
      check(!previous.exists||hash(previous.data())===hash(record),'COPY_DERIVED_ID_REUSED');
      // Touch parent's gate: registration competes with reservations and restores.
      for(const {id,g} of ancestors)tx.set(ref(db,'gates',id),{...g,readerSerial:g.readerSerial+1});
      tx.set(ref(db,'derived',copyId),record);return{copyId,registered:true};
    });
  }
  async function cancelReader(auth,{ticketId,reason,confirmed}){
    check(safe(ticketId)&&confirmed===true&&typeof reason==='string'&&reason.trim().length>=4,'COPY_READ_CANCELLATION_REQUIRED','invalid-argument');
    return transaction(async tx=>{
      const actor=await systems(tx,db,auth),r=(await tx.get(ref(db,'readers',ticketId))).data();check(r,'COPY_READER_MISSING');
      if(r.state!=='OPEN')return{ticketId,state:r.state};
      // Authoritative cancellation of the delivery capability, NOT an assertion
      // that a missing process finished. A late finishRead must now reject it.
      tx.update(ref(db,'readers',ticketId),{state:'CANCELLED',cancelledBy:actor,cancelReason:reason.trim(),cancelledAt:new Date(nowMillis()).toISOString()});
      return{ticketId,state:'CANCELLED',jobReservationReleased:false};
    });
  }
  async function status(auth,jobId){return transaction(async tx=>{
    await systems(tx,db,auth);const j=(await tx.get(ref(db,'jobs',jobId))).data();check(j,'COPY_JOB_MISSING');
    const readers=await scanTransaction(tx,db.collection(COL.readers).where('state','==','OPEN'));
    return{state:j.state,manifestHash:j.manifestHash,binding:j.executorBinding??null,
      readers:readers.docs.map(s=>s.data()).filter(r=>(j.guardIds||j.copyIds).includes(r.copyId)).map(r=>({ticketId:r.ticketId,expiresAt:r.expiresAt??null}))};
  });}
  async function settle(auth,jobId){return transaction(async tx=>{
    const {j}=await checkedJob(tx,auth,jobId);check(j.executorBinding,'COPY_PERSISTENT_EXECUTOR_REQUIRED');
    const e=await verifyExecutor(jobId,j.manifestHash,j.executorBinding,j.selection);
    check(e.verified===true,'COPY_RESULT_REQUIRES_RECONCILIATION');
    const gates=[];for(const id of [...(j.guardIds||j.copyIds),...(j.preserved||[])])gates.push({id,g:await gate(tx,db,id)});
    for(const {id,g} of gates){if(g.owner===jobId)tx.set(ref(db,'gates',id),{...g,epoch:g.epoch+1,admission:'OPEN',owner:null});
      else if(g.preservationOwner===jobId)tx.set(ref(db,'gates',id),{...g,preservationOwner:null});}
    // Real archives were NEVER removed. This closes only the marker simulation.
    tx.update(ref(db,'jobs',jobId),{state:'COMPLETED_SIMULATED',receiptHash:e.receiptHash});return{jobId,state:'COMPLETED_SIMULATED'};
  });}
  return {inventory,prepare,reserve,validateStep,uncertain,cancelBeforeDispatch,registerDerived,cancelReader,status,settle};
}
function derivedDescriptor(id,a,parent){
  check(require('./copy-records').supported(COL.derived,id,a)&&safe(id)&&a.schema===1&&['TEMPORARY','RESTORE_DERIVATIVE','REPLICA','PROTECTED_CHECKPOINT'].includes(a.kind)
    &&safe(a.generation)&&safe(a.storageGeneration)&&/^[a-f0-9]{64}$/.test(a.contentHash)&&/^[a-f0-9]{64}$/.test(a.locationId)
    &&a.mode==='SIMULATED_MARKER'&&a.available===true&&a.verified===true&&a.parentBindingHash===parent.bindingHash,
    'COPY_DERIVED_UNVERIFIED');
  const d={...parent,copyId:id,kind:a.kind,sourcePath:COL.derived+'/'+id,sourceHash:hash(a),sourceRevision:1,
    generation:a.generation,storageGeneration:a.storageGeneration,contentHash:a.contentHash,locationId:a.locationId,
    parentCopyId:parent.copyId,parentBindingHash:parent.bindingHash,protectedEvidence:parent.protectedEvidence===true||a.kind==='PROTECTED_CHECKPOINT',
    restoreRoute:'simulated-derived-only'};delete d.bindingHash;
  return{...d,bindingHash:hash(d)};
}
module.exports={COL,hash,archiveDescriptor,cycleDescriptor,copyIdForArchive,copyIdForCycle,archiveMutation,assertReadable,beginRead,finishRead,releaseRead,systems,createCopyCoordinator};
