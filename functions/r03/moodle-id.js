'use strict';
const P = require('../security/policy');

const FOLLOW_UP = 'SEGUIMIENTO_ID_MOODLE';
const PENDING = 'PENDIENTE_ACTUALIZACION_MOODLE';
const DONE = 'ACTUALIZACION_MOODLE_REALIZADA';
const normalize = value => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase() : '';
function correctedId(value) {
  P.assert(typeof value === 'string' && !/[\u0000-\u001f\u007f]/u.test(value),'ID Moodle inválido.','invalid-argument');
  const result = normalize(value);
  P.assert(result.length > 0 && result.length <= 180,'El ID Moodle debe tener entre 1 y 180 caracteres.','invalid-argument');
  return result;
}
function sameKey(row,cycle,subject,value) {
  return !row.deletedAt && row.cycle === cycle && row.subjectId === subject &&
    (normalize(row.moodleId) === value || normalize(row.normalizedMoodleId) === value);
}
function correction({old, targetId, newId, op, identity, now, why, requestId}) {
  const kind = {EN_CAPTURA:null,EN_REVISION:'REVISION',CARGADO_MOODLE:'ACTUALIZACION'}[old.status];
  P.assert(kind !== undefined,'Estado de asignación no admitido para esta corrección.','failed-precondition');
  const version=(old.versionConciliacionMoodle||0)+1,revision=(old.revision||0)+1;
  const change={assignmentId:targetId,cycle:old.cycle,program:old.program,subjectId:old.subjectId,previousId:old.moodleId,newId,
    assignmentStatus:old.status,version,assignmentRevision:revision,operationId:op,reason:why,at:now,...identity,requestId:kind?requestId:null};
  const next={...old,moodleId:newId,normalizedMoodleId:newId,versionConciliacionMoodle:version,lastMoodleIdCorrection:change,
    moodleIdFollowUp:kind?{requestId,version,kind}:null};
  if(kind==='ACTUALIZACION'){
    const prior=old.camposPendientesMoodle||[];
    next.moodleIdFollowUp.unclassifiedPending=!!old.moodleIdFollowUp?.unclassifiedPending || (old.estadoConciliacionMoodle===PENDING && prior.length===0);
    next.estadoConciliacionMoodle=PENDING;
    next.camposPendientesMoodle=[...new Set([...prior,'moodleId'])];
  }
  const request=kind?{type:FOLLOW_UP,requestType:FOLLOW_UP,title:'Seguimiento de ID Moodle',detail:old.moodleId+' → '+newId+' · '+old.subjectName,
    idCorrection:change,followUpKind:kind,requestedProgram:old.program,requestedByPrograms:[old.program],cycle:old.cycle,
    requestedBy:identity.actorId,requestedByName:identity.actorName,requestedByRole:identity.actorRole,status:'PENDIENTE',
    revision:1,createdAt:now,updatedAt:now}:null;
  return {next,request,change};
}
// Acknowledging an older correction only closes its request. A later
// correction may even have the same literal ID; matching on value is unsafe.
function attend({assignment,request,requestId,identity,now,op,why}) {
  const c=request.idCorrection, flag=assignment.moodleIdFollowUp;
  P.assert(c && c.requestId===requestId && ['REVISION','ACTUALIZACION'].includes(request.followUpKind)
    && c.cycle===request.cycle && c.program===request.requestedProgram && c.subjectId===assignment.subjectId,
    'Seguimiento sin referencia estructurada válida.','failed-precondition');
  const current=flag?.requestId===requestId && flag.version===c.version;
  const acknowledgment={requestId,correctionOperationId:c.operationId,correctionVersion:c.version,operationId:op,at:now,
    ...identity,observation:why,declaredLocally:true,externalVerification:false,appliedToCurrentWarning:current};
  if(!current)return {acknowledgment,next:null};
  P.assert(assignment.lastMoodleIdCorrection?.operationId===c.operationId && normalize(assignment.moodleId)===c.newId,
    'La asignación no corresponde a la corrección revisada.','failed-precondition');
  const next={...assignment,moodleIdFollowUp:null,lastMoodleIdAttention:acknowledgment,revision:(assignment.revision||0)+1,
    updatedAt:now,updatedBy:identity.actorId,updatedByName:identity.actorName,updatedByRole:identity.actorRole};
  if(flag.kind==='ACTUALIZACION'){
    next.camposPendientesMoodle=(assignment.camposPendientesMoodle||[]).filter(f=>f!=='moodleId');
    next.estadoConciliacionMoodle=next.camposPendientesMoodle.length||flag.unclassifiedPending?PENDING:DONE;
    if(next.estadoConciliacionMoodle===DONE)next.moodleConfirmation={version:assignment.versionConciliacionMoodle,at:now,
      actorId:identity.actorId,actorName:identity.actorName,observation:why,operationId:op,declaredLocally:true,requestId};
  }
  return {acknowledgment,next};
}
module.exports={FOLLOW_UP,PENDING,DONE,normalize,correctedId,sameKey,correction,attend};
