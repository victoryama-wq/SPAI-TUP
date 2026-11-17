'use strict';
// Minimal administrative metadata only. Never classify unknown payloads as safe.
const COLLECTIONS=new Set(['r04_copy_catalog','r04_copy_gates','r04_copy_readers','r04_copy_jobs','r04_copy_subjects','r04_copy_derivatives','consultas_ciclos_retirados']);
const keys=(v,allowed)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));
const id=v=>typeof v==='string'&&/^[\w.-]{1,180}$/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const number=v=>Number.isSafeInteger(v)&&v>=0;
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const actor=v=>keys(v,['uid','name'])&&id(v.uid)&&typeof v.name==='string';
const members=v=>Array.isArray(v)&&v.every(m=>keys(m,['subjectId','generation','contentHash','state','retainUntil','independentCopyId'])
  &&id(m.subjectId)&&id(m.generation)&&digest(m.contentHash)&&['RECOVERABLE','RESTORED'].includes(m.state)&&date(m.retainUntil)&&id(m.independentCopyId));
function descriptor(v){return keys(v,['copyId','kind','sourcePath','generation','storageGeneration','contentHash','sourceHash','sourceRevision','state','subjectId','cycle',
  'programs','retainedFrom','retainUntil','custody','locationId','members','restoreRoute','manifestHash','bindingHash','parentCopyId','parentBindingHash','protectedEvidence'])
  &&id(v.copyId)&&['INDIVIDUAL','CYCLE_PACKAGE','TEMPORARY','RESTORE_DERIVATIVE','REPLICA','PROTECTED_CHECKPOINT'].includes(v.kind)&&id(v.subjectId)&&id(v.generation)&&id(v.storageGeneration)
  &&digest(v.contentHash)&&digest(v.locationId)&&digest(v.bindingHash)&&
    (v.custody==='SIMULADA_LOCAL'||v.custody==='FIRESTORE'&&v.kind==='INDIVIDUAL'||v.custody==='FIREBASE_STORAGE'&&v.kind==='CYCLE_PACKAGE')
  &&typeof v.sourcePath==='string'&&/^(recuperacion_asignaciones|ciclos_retirados|r04_copy_derivatives)\/[\w.-]+$/.test(v.sourcePath)
  &&typeof v.cycle==='string'&&Array.isArray(v.programs)&&v.programs.every(x=>typeof x==='string')&&date(v.retainedFrom)&&date(v.retainUntil)&&members(v.members)
  &&(v.parentCopyId?id(v.parentCopyId)&&digest(v.parentBindingHash)&&digest(v.sourceHash)&&number(v.sourceRevision)&&typeof v.protectedEvidence==='boolean'&&v.restoreRoute==='simulated-derived-only'
    :v.kind==='INDIVIDUAL'?number(v.sourceRevision)&&digest(v.sourceHash)&&['RECOVERABLE','RESTORED'].includes(v.state)&&v.restoreRoute==='r04.restore'
    :digest(v.sourceRevision)&&digest(v.manifestHash)&&v.state==='RETIRED'&&v.restoreRoute==='isolated-verified-artifact');}
function supported(collection,key,v){
  if(!id(key))return false;
  if(collection==='consultas_ciclos_retirados')return keys(v,['cycleId','cycleCode','jobId','planSha','copySha','retiredAt','openedAt','expiresAt','openedBy'])
    &&v.cycleId===key&&typeof v.cycleCode==='string'&&id(v.jobId)&&digest(v.planSha)&&digest(v.copySha)&&id(v.openedBy)
    &&date(v.retiredAt)&&date(v.openedAt)&&date(v.expiresAt)&&Date.parse(v.openedAt)>=Date.parse(v.retiredAt)
    &&Date.parse(v.expiresAt)===Math.min(Date.parse(v.openedAt)+5*86400000,Date.parse(v.retiredAt)+60*86400000);
  if(collection==='r04_copy_catalog')return descriptor(v)&&v.copyId===key;
  if(collection==='r04_copy_gates')return keys(v,['epoch','admission','owner','readerSerial','preservationOwner'])&&number(v.epoch)&&number(v.readerSerial)
    &&['OPEN','CLOSED'].includes(v.admission)&&(v.owner===null||id(v.owner))&&(v.preservationOwner==null||id(v.preservationOwner));
  if(collection==='r04_copy_readers')return keys(v,['ticketId','copyId','actorId','epoch','state','openedAt','expiresAt','cancelledBy','cancelReason','cancelledAt'])&&v.ticketId===key&&id(v.copyId)&&id(v.actorId)
    &&number(v.epoch)&&['OPEN','CLOSED','EXPIRED','CANCELLED'].includes(v.state)
    &&(v.expiresAt===undefined||number(v.openedAt)&&number(v.expiresAt)&&v.expiresAt===v.openedAt+15000)
    &&(v.state!=='CANCELLED'||actor(v.cancelledBy)&&typeof v.cancelReason==='string'&&date(v.cancelledAt));
  if(collection==='r04_copy_derivatives')return keys(v,['schema','kind','generation','storageGeneration','contentHash','locationId','mode','available','verified','parentCopyId','parentBindingHash','observationHash'])
    &&v.schema===1&&['TEMPORARY','RESTORE_DERIVATIVE','REPLICA','PROTECTED_CHECKPOINT'].includes(v.kind)&&id(v.generation)&&id(v.storageGeneration)
    &&digest(v.contentHash)&&digest(v.locationId)&&id(v.parentCopyId)&&digest(v.parentBindingHash)&&digest(v.observationHash)
    &&v.mode==='SIMULATED_MARKER'&&v.available===true&&v.verified===true;
  if(collection==='r04_copy_subjects')return keys(v,['subjectId','generation','state','copyId','revision'])&&id(v.subjectId)&&id(v.generation)&&id(v.copyId)
    &&number(v.revision)&&['RECOVERABLE','RESTORED','DESTROYED'].includes(v.state);
  if(collection==='r04_copy_jobs')return keys(v,['jobId','manifestHash','copyIds','selection','selectionHash','state','mode','actor','createdAt','authorization','preserved','family','guardIds','executorBinding','receiptHash'])
    &&v.jobId===key&&digest(v.manifestHash)&&digest(v.selectionHash)&&Array.isArray(v.copyIds)&&v.copyIds.every(id)&&Array.isArray(v.selection)&&v.selection.every(descriptor)
    &&['PREPARED','RESERVED','UNCERTAIN','CANCELLED_NO_DISPATCH','COMPLETED_SIMULATED'].includes(v.state)&&v.mode==='SIMULACION_SIN_BORRADO'&&actor(v.actor)&&date(v.createdAt)
    &&(v.family===undefined||Array.isArray(v.family)&&v.family.every(x=>keys(x,['id','hash','parentCopyId'])&&id(x.id)&&id(x.parentCopyId)&&digest(x.hash)))
    &&(v.guardIds===undefined||Array.isArray(v.guardIds)&&v.guardIds.every(id))&&(v.executorBinding===undefined||digest(v.executorBinding))
    &&(v.receiptHash===undefined||digest(v.receiptHash))
    &&(v.preserved===undefined||Array.isArray(v.preserved)&&v.preserved.every(id))
    &&(v.authorization===undefined||keys(v.authorization,['actor','reason','earlyMembers','manifestHash','selectionHash','at'])&&actor(v.authorization.actor)
      &&typeof v.authorization.reason==='string'&&Array.isArray(v.authorization.earlyMembers)&&v.authorization.earlyMembers.every(x=>typeof x==='string')
      &&v.authorization.manifestHash===v.manifestHash&&v.authorization.selectionHash===v.selectionHash&&date(v.authorization.at));
  return false;
}
// Active reservations/tickets block C05 rather than being swept into its copy.
function busy(collection,v){return collection==='r04_copy_gates'&&(v.admission==='CLOSED'||!!v.preservationOwner)
  ||collection==='r04_copy_readers'&&v.state==='OPEN'||collection==='r04_copy_jobs'&&['RESERVED','UNCERTAIN'].includes(v.state);}
module.exports={COLLECTIONS,supported,busy};
