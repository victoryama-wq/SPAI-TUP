'use strict';
const {randomUUID}=require('node:crypto');
const C=require('./copy-coordination');
const Records=require('./copy-records');
const {guardedWrite,retired}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const {assertNoUnresolvedDerivatives}=require('./copy-derivative-eligibility');
const {recoveryDeadline,POLICY}=require('./retention-policy');
const {minimalAudit}=require('../shared/minimal-audit');
const jobId=(id,generation)=>'expiry_'+C.hash([id,generation]);
const jobRef=(db,id,generation)=>db.doc('operaciones_r04/'+jobId(id,generation));
const check=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code:'failed-precondition',reasonCode:code});};
const version=s=>s.updateTime?String(s.updateTime.seconds)+':'+String(s.updateTime.nanoseconds):null;
const resource=(db,path)=>'projects/'+db.projectId+'/databases/'+db.databaseId+'/documents/'+path;
function seed(id,a){return {kind:'R04_ASSIGNMENT_EXPIRATION',policy:POLICY,archiveId:id,generation:a.generation,assignmentId:a.assignmentId,
  guard:{cycle:a.snapshot.cycle,programs:[a.snapshot.program,...(a.snapshot.sharedPrograms||[])]},
  dueAt:recoveryDeadline(a),epoch:0,state:'WAITING',result:{state:'WAITING'},createdAt:a.deletedAt};}
// Read during the academic transaction, apply only after all its reads.
async function expirationMutation(tx,db,id,a,cancel=false,at=a.deletedAt){
  const ref=jobRef(db,id,a.generation),old=(await tx.get(ref)).data();
  check(!old||old.kind==='R04_ASSIGNMENT_EXPIRATION'&&old.archiveId===id&&old.generation===a.generation,'EXPIRATION_IDENTITY_CONFLICT');
  check(!old||!['DELETE_COMMITTED','VERIFIED_FIRESTORE'].includes(old.state),'EXPIRATION_ALREADY_COMMITTED');
  const next=cancel?{...(old||seed(id,a)),state:'CANCELLED',epoch:(old?.epoch||0)+1,result:{state:'CANCELLED',at},cancelledAt:at}:seed(id,a);
  return ()=>tx.set(ref,next);
}
function createAssignmentExpiration(db,{nowMillis=Date.now,beforeDelete=async()=>{},afterCommit=async()=>{},beforeVerify=async()=>{}}={}){
  const now=()=>new Date(nowMillis()).toISOString();
  async function prepare(id){
    return guardedWrite(db,async tx=>{
      const ref=db.doc('recuperacion_asignaciones/'+id),s=await tx.get(ref),a=s.data();check(a,'ARCHIVE_NOT_FOUND');
      C.archiveDescriptor(id,a);check(a.state==='RECOVERABLE','RESTORED_NOT_ELIGIBLE');check(recoveryDeadline(a),'DELETION_DATE_UNVERIFIED');
      const jr=jobRef(db,id,a.generation),old=(await tx.get(jr)).data();
      if(old&&['CANCELLED','DELETE_COMMITTED','VERIFIED_FIRESTORE','UNCERTAIN'].includes(old.state))return {jobId:jr.id,epoch:old.epoch,generation:a.generation};
      const j={...(old||seed(id,a)),policy:POLICY,dueAt:recoveryDeadline(a),epoch:(old?.epoch||0)+1,state:'WAITING',
        archiveVersion:version(s),archiveHash:C.hash(a),resource:resource(db,ref.path),result:{state:'WAITING'}};
      tx.set(jr,j);return {jobId:jr.id,epoch:j.epoch,generation:a.generation};
    });
  }
  async function verify(token){
    await beforeVerify(token);
    return guardedWrite(db,async tx=>{
      const jr=db.doc('operaciones_r04/'+token.jobId),js=await tx.get(jr),j=js.data();
      check(j&&j.epoch===token.epoch&&j.generation===token.generation,'STALE_EXECUTOR');
      if(j.state==='VERIFIED_FIRESTORE')return j.result;
      check(j.state==='DELETE_COMMITTED'||j.state==='UNCERTAIN'&&j.commitId,'NO_COMMIT_RECEIPT');
      const s=await tx.get(db.doc('recuperacion_asignaciones/'+j.archiveId));
      if(s.exists){const result={state:'UNCERTAIN',code:'RESOURCE_PRESENT_AFTER_COMMIT',at:now()};tx.update(jr,{state:'UNCERTAIN',result});return result;}
      const result={state:'VERIFIED_FIRESTORE',receiptId:j.commitId,resource:j.resource,generation:j.generation,deletedVersion:j.archiveVersion,verifiedAt:now()};
      tx.update(jr,{state:'VERIFIED_FIRESTORE',result});
      tx.create(db.doc('bitacora/'+token.jobId+'_verified'),{actorId:'spai-retention-worker',actorName:'Ejecutor automático SPAI',actorRole:'SYSTEM',
        module:'Asignaciones',action:'r04.expiration.verify',entity:'recuperacion_asignaciones',entityId:j.archiveId,operationId:token.jobId,
        cycle:j.guard.cycle,createdAt:result.verifiedAt,source:'SERVIDOR',result:{state:result.state,receiptId:j.commitId,generation:j.generation,verifiedAt:result.verifiedAt}});
      return result;
    });
  }
  async function failure(token,error){
    const auditId=token.jobId+'_attempt_'+randomUUID();
    // A failed acknowledgement does not establish whether a transaction committed.
    return guardedWrite(db,async tx=>{
      const ref=db.doc('operaciones_r04/'+token.jobId),j=(await tx.get(ref)).data();
      if(!j||j.epoch!==token.epoch||j.generation!==token.generation||['CANCELLED','VERIFIED_FIRESTORE'].includes(j.state))return {state:'STALE_EXECUTOR'};
      const state=j.commitId?'UNCERTAIN':error.reasonCode?'BLOCKED':'FAILED';
      const result={state,code:error.reasonCode||String(error.code||'EXECUTION_FAILED'),at:now()};
      tx.update(ref,{state,result});
      tx.create(db.doc('bitacora/'+auditId),{actorId:'spai-retention-worker',actorName:'Ejecutor automático SPAI',actorRole:'SYSTEM',module:'Asignaciones',
        action:'r04.expiration.attempt',entity:'recuperacion_asignaciones',entityId:j.archiveId,operationId:token.jobId,cycle:j.guard.cycle,createdAt:now(),source:'SERVIDOR',result});
      return result;
    });
  }
  async function execute(token){
    try{
      const initial=(await db.doc('operaciones_r04/'+token.jobId).get()).data();
      check(initial&&initial.epoch===token.epoch&&initial.generation===token.generation,'STALE_EXECUTOR');
      if(['DELETE_COMMITTED','VERIFIED_FIRESTORE'].includes(initial.state)||initial.state==='UNCERTAIN'&&initial.commitId)return await verify(token);
      if(initial.state==='CANCELLED')return {state:'STALE_EXECUTOR'};
      check((await db.doc('recuperacion_asignaciones/'+initial.archiveId).listCollections()).length===0,'UNCLASSIFIED_SUBCOLLECTION');
      const committed=await guardedWrite(db,async tx=>{
        const jr=db.doc('operaciones_r04/'+token.jobId),j=(await tx.get(jr)).data();
        check(j&&j.epoch===token.epoch&&j.generation===token.generation&&['WAITING','FAILED','BLOCKED'].includes(j.state),'STALE_EXECUTOR');
        const ar=db.doc('recuperacion_asignaciones/'+j.archiveId),s=await tx.get(ar),a=s.data();
        check(a&&a.state==='RECOVERABLE'&&a.generation===j.generation&&version(s)===j.archiveVersion&&C.hash(a)===j.archiveHash,'STALE_ARCHIVE');
        const due=recoveryDeadline(a);check(due,'DELETION_DATE_UNVERIFIED');
        if(nowMillis()<Date.parse(due))return false;
        check(!(await tx.get(db.doc(a.originalPath))).exists,'ACTIVE_ASSIGNMENT_PROTECTED');
        check(!await retired(tx,db,a.snapshot),'RETIRED_CYCLE_REQUIRES_OWN_PROCESS');
        const copyId=C.copyIdForArchive(j.archiveId),gate=await C.assertReadable(tx,db,copyId);
        check(!gate.preservationOwner,'COPY_PRESERVATION_RESERVED');
        const subjectRef=db.doc(C.COL.subjects+'/'+C.hash(a.assignmentId)),subject=(await tx.get(subjectRef)).data();
        check(!subject||subject.state==='RECOVERABLE'&&subject.generation===a.generation&&subject.copyId===copyId,'NEW_GENERATION_OR_RESTORATION');
        for(const name of [C.COL.readers,C.COL.jobs]){
          const rows=await scanTransaction(tx,db.collection(name));
          for(const row of rows.docs){const d=row.data();check(Records.supported(name,row.id,d),'COPY_INVENTORY_UNCLASSIFIED');
            if(name===C.COL.readers)check(!(d.copyId===copyId&&d.state==='OPEN'&&(!d.expiresAt||d.expiresAt>nowMillis())),'READ_IN_PROGRESS');
            else check(!(['RESERVED','UNCERTAIN'].includes(d.state)&&d.copyIds.includes(copyId)),'COPY_RESERVED');}
        }
        const derived=await scanTransaction(tx,db.collection(C.COL.derived));assertNoUnresolvedDerivatives(copyId,derived.docs);
        await require('./firebase-package-dependencies').assertNoPackageCopies(tx,db,a.assignmentId);
        const catalog=await scanTransaction(tx,db.collection(C.COL.catalog));
        for(const row of catalog.docs){const d=row.data();check(Records.supported(C.COL.catalog,row.id,d),'COPY_INVENTORY_UNCLASSIFIED');
          check(!(d.kind==='CYCLE_PACKAGE'&&d.members.some(m=>m.subjectId===a.assignmentId)),'CYCLE_PACKAGE_CONTAINS_ASSIGNMENT');}
        const markers=await scanTransaction(tx,db.collection('ciclos_retirados'));
        for(const marker of markers.docs)if(marker.id.startsWith('id_'))check(catalog.docs.some(r=>r.data().kind==='CYCLE_PACKAGE'&&r.data().sourcePath===marker.ref.path),'RETIRED_PACKAGE_INVENTORY_UNVERIFIED');
        // R03 formerly embedded assignment images in notification events. They
        // are real dependent content, not physical derivatives or empty markers.
        // Preserve the notification and its delivery/actor fields; reduce only
        // the exact assignment references inside the same fenced transaction.
        const payloadWrites=[];
        for(const name of ['eventos_r03','bitacora']){
          const rows=await scanTransaction(tx,db.collection(name));
          for(const row of rows.docs){const d=row.data(),matches=c=>c?.collection==='asignaciones'&&c.id===a.assignmentId;
            const images=Array.isArray(d.changes)?d.changes.filter(c=>matches(c)&&(c.before||c.after)):[];
            const direct=d.entity==='asignaciones'&&d.entityId===a.assignmentId;
            if(!images.length&&!direct)continue;
            if(name==='eventos_r03'){
              check(!d.snapshot&&!d.before&&!d.after,'EVENT_PAYLOAD_UNCLASSIFIED');
              if(!images.length)continue;
              check(Number.isFinite(Date.parse(d.createdAt))&&Date.parse(d.createdAt)<=Date.parse(a.deletedAt),'EVENT_COPY_VERSION_UNVERIFIED');
              for(const c of images)for(const image of [c.before,c.after])if(image)
                check(image.cycle===a.snapshot.cycle&&Number.isSafeInteger(image.revision)&&image.revision<=a.snapshot.revision,'EVENT_COPY_VERSION_UNVERIFIED');
              const changes=d.changes.map(c=>matches(c)?minimalAudit({changes:[c]},row.id).changes[0]:c);
              payloadWrites.push(()=>tx.update(row.ref,{changes}));
            }else payloadWrites.push(()=>tx.set(row.ref,minimalAudit(d,row.id)));
          }
        }
        check(payloadWrites.length<=400,'RELATED_PAYLOAD_WRITE_BUDGET_EXCEEDED');
        let followRef=null;
        if(a.moodleRetirementId){
          followRef=db.doc('retiros_moodle_r04/'+a.moodleRetirementId);
          const follow=(await tx.get(followRef)).data();
          check(follow&&follow.assignmentId===a.assignmentId&&follow.generation===a.generation
            &&follow.moodleId===a.snapshot.moodleId&&follow.cycle===a.snapshot.cycle&&['PENDING','CONFIRMED'].includes(follow.status),'MOODLE_FOLLOWUP_IDENTITY_UNVERIFIED');
        }
        const serial=db.doc('r04_control/asignaciones');await tx.get(serial);
        await beforeDelete({token,archive:a});
        const commitId=randomUUID(),at=now();
        // Keep only the course identity/scope necessary for the existing Moodle
        // follow-up. No recoverable assignment, enrollment or academic snapshot.
        if(followRef)tx.update(followRef,{recoveryExpiredAt:at,recoveryDeletedAt:a.deletedAt,expirationReceipt:token.jobId,
          programs:[...new Set([a.snapshot.program,...(a.verifiedPrograms||a.snapshot.sharedPrograms||[])])],
          priorStatus:a.snapshot.status,teacherMoodleUser:a.snapshot.teacherMoodleUser||null,idCorrectionPending:!!a.snapshot.moodleIdFollowUp});
        tx.delete(ar);tx.delete(db.doc(C.COL.catalog+'/'+copyId));
        for(const write of payloadWrites)write();
        tx.set(db.doc(C.COL.gates+'/'+copyId),{...gate,epoch:gate.epoch+1});
        tx.set(subjectRef,{subjectId:a.assignmentId,generation:a.generation,state:'DESTROYED',copyId,revision:(subject?.revision||0)+1});
        tx.set(serial,{operationId:token.jobId,updatedAt:at});
        tx.update(jr,{state:'DELETE_COMMITTED',commitId,committedAt:at,result:{state:'DELETE_COMMITTED',receiptId:commitId,at}});
        return true;
      });
      if(!committed)return {state:'NOT_DUE'};
      await afterCommit(token);return await verify(token);
    }catch(error){return failure(token,error);}
  }
  async function sweep(){
    const outcomes=[];let cursor;
    do{let q=db.collection('recuperacion_asignaciones').orderBy('__name__').limit(100);if(cursor)q=q.startAfter(cursor);
      const page=await q.get();if(page.empty)break;
      for(const s of page.docs){const a=s.data();if(a.state!=='RECOVERABLE')continue;
        const due=recoveryDeadline(a);if(due&&nowMillis()<Date.parse(due))continue;
        try{outcomes.push({id:s.id,...await execute(await prepare(s.id))});}
        catch(e){outcomes.push({id:s.id,state:e.reasonCode?'BLOCKED':'UNCERTAIN',code:e.reasonCode||String(e.code||'PREPARATION_FAILED')});}}
      cursor=page.docs.at(-1);if(page.size<100)break;
    }while(true);
    // Reconcile a committed delete even though its archive no longer exists.
    cursor=null;
    do{let q=db.collection('operaciones_r04').orderBy('__name__').limit(100);if(cursor)q=q.startAfter(cursor);
      const page=await q.get();if(page.empty)break;
      for(const s of page.docs){const j=s.data();if(j.kind==='R04_ASSIGNMENT_EXPIRATION'&&j.commitId&&['DELETE_COMMITTED','UNCERTAIN'].includes(j.state))
        outcomes.push({id:j.archiveId,...await execute({jobId:s.id,epoch:j.epoch,generation:j.generation})});}
      cursor=page.docs.at(-1);if(page.size<100)break;
    }while(true);return outcomes;
  }
  return {prepare,execute,verify,sweep};
}
module.exports={createAssignmentExpiration,expirationMutation,jobId,resource,version};
