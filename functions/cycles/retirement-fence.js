'use strict';
const {randomUUID,createHash}=require('node:crypto');
const P=require('../security/policy');
const {auditTransaction}=require('../shared/minimal-audit');
const PATH='r04_control/c05-laboratory-fence';
const RELEASE_PATH='r04_control/release-policy';

// A release policy is provisioned only by a separately authorized bootstrap.
// This code never creates it, starts retirement, or enables copy destruction.
async function readControl(tx,db) {
  const lab=await tx.get(db.doc(PATH)),release=await tx.get(db.doc(RELEASE_PATH));
  if(release.exists){
    P.assert(!lab.exists,'CONFIGURACION_AMBIGUA: no mezcles control de laboratorio y publicación.','failed-precondition');
    const p=release.data();
    P.assert(p.schemaVersion===1 && p.state==='READY' && p.protectedCatalogs===true,
      'PUBLICACION_NO_PREPARADA: las operaciones protegidas no están habilitadas.','failed-precondition');
    P.assert(p.retirementState===undefined||['OPEN','LOCKED','FINISHED'].includes(p.retirementState),'PUBLICACION_CERCA_INVALIDA','failed-precondition');
    return {value:{...p,state:p.retirementState==='LOCKED'?'LOCKED':p.state,source:'release'},ref:release.ref};
  }
  return {value:lab.exists?{...lab.data(),source:'laboratory'}:null,ref:lab.exists?lab.ref:null};
}
const catalogsReady=c=>c?.source==='release'?c.state==='READY'&&c.protectedCatalogs===true:c?.state==='FINISHED';
const reconciliationReady=c=>c?.source==='release'?c.state==='READY'&&c.effectReconciliation===true:!!c&&['OPEN','FINISHED'].includes(c.state);

// Only the isolated C05 harness provisions this control document. Read it in
// the write transaction, and contend on its revision while it exists.
function coordinatedWrite(db, operation, revocationAction) {
  return db.runTransaction(async tx=>{
    const control=await readControl(tx,db),fence=control.value;
    if(fence) P.assert(['OPEN','FINISHED','READY'].includes(fence.state) ||
      (revocationAction && fence.state==='LOCKED'),
      'RETIRO_EN_CURSO: las escrituras están suspendidas.','failed-precondition');
    let recorded=false, reduction=null;
    const recordReduction=revocationAction?details=>{
      P.assert(!recorded,'REVOCACION_INVALIDA: una sola declaración por operación.','internal');
      recorded=true;
      if(details?.replay===true)return;
      const safeId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
      P.assert(details && safeId(details.actorUid) && safeId(details.targetId) && safeId(details.operationId) &&
        Array.isArray(details.paths) && details.paths.length>0 && details.paths.every(path=>
          typeof path==='string' && /^(usuarios|delegaciones|asignaciones_roles|revisiones_roles|bitacora|eventos_seguridad|operaciones_seguridad|seguridad)\/[a-zA-Z0-9_-]{1,300}$/.test(path)),
      'REVOCACION_INVALIDA: sólo rutas administrativas escritas por R01.','internal');
      reduction={action:revocationAction,actorUid:details.actorUid,targetId:details.targetId,
        operationId:details.operationId,paths:[...new Set(details.paths)].sort()};
    }:undefined;
    const result=await operation(auditTransaction(tx),fence,recordReduction);
    const update={token:randomUUID()};
    if(revocationAction && fence?.state==='LOCKED'){
      P.assert(recorded,'REVOCACION_INVALIDA: falta declarar las rutas administrativas.','internal');
      const journal=fence.securityReductions??[];
      P.assert(Array.isArray(journal),'REVOCACION_INVALIDA: diario de autoridad inconsistente.','failed-precondition');
      if(reduction){
        const next=[...journal,reduction];
        P.assert(next.length<=64 && new Set(next.flatMap(entry=>entry.paths)).size<=1000,
          'REVOCACION_REQUIERE_REVISION: límite del diario de autoridad; no se aplicaron cambios.','resource-exhausted');
        update.securityReductions=next;
      }
    }
    if(control.ref) tx.update(control.ref,update);
    return result;
  });
}
function guardedWrite(db, operation) { return coordinatedWrite(db, operation, null); }
// Security may reduce existing authority while retirement is paused/in flight.
// The caller must select one of the existing R01 reduction commands; this does
// not authorize a grant, a profile edit or a new academic dependency. Sharing
// the control-token write makes revocation contend with the executor's CAS.
function guardedSecurityRevocation(db, action, operation) {
  P.assert(['deleteUser','revokeDelegation','suspendDelegation'].includes(action),
    'REVOCACION_NO_PERMITIDA: sólo reducciones explícitas de autoridad.','invalid-argument');
  return coordinatedWrite(db, operation, action);
}
async function retired(tx,db,{cycle,cycleId}={}) {
  const key=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
  const checks=[...(key(cycle)?['code_'+cycle]:[]),...(key(cycleId)?['id_'+cycleId]:[])];
  for(const id of checks) if((await tx.get(db.doc('ciclos_retirados/'+id))).exists)return true;
  return false;
}
async function retiredDependency(tx,db,value) {
  for(const cycle of new Set([value.cycle,value.cycleCode,value.targetCycle,value.metadata?.cycle,value.idCorrection?.cycle])) {
    if(cycle && await retired(tx,db,{cycle}))return true;
  }
  if(await retired(tx,db,{cycleId:value.cycleId||(value.entity==='ciclos'?value.entityId:null)}))return true;
  if(!['ciclos','grupos','asignaciones','solicitudes_sistemas','solicitudes_compartidas','solicitudes_baja_r04',
    'ligas_meet','agenda_operativa_equipo','docentes','asignaturas'].includes(value.entity))return false;
  if(typeof value.entityId!=='string'||!value.entityId||value.entityId.includes('/'))return true;
  const related=await tx.get(db.doc(value.entity+'/'+value.entityId));
  // A deletion event with a structured cycle may legitimately outlive its row.
  if(!related.exists)return !value.cycle || !['r04.delete.capture','r04.delete.loaded','r04.moodleRetirement.confirm'].includes(value.action);
  const d=related.data();
  return retired(tx,db,{cycle:d.cycle||d.cycleCode||d.targetCycle||d.snapshot?.cycle||
    (value.entity==='ciclos'?d.code:null),cycleId:value.entity==='ciclos'?value.entityId:d.cycleId});
}
async function notifyStatus(db,id,payload){
  return guardedWrite(db,async tx=>{
    const ref=db.collection('notificaciones').doc(id), snap=await tx.get(ref);
    if(!snap.exists)return false;
    const notice=snap.data();
    if(await retired(tx,db,{...notice,cycleId:notice.cycleId || (notice.entity==='ciclos'?notice.entityId:null)}))return false;
    if(['asignaciones','solicitudes_sistemas','solicitudes_compartidas','solicitudes_baja_r04','ligas_meet'].includes(notice.entity)
      && typeof notice.entityId==='string' && /^[\w-]{1,128}$/.test(notice.entityId)){
      const related=await tx.get(db.doc(notice.entity+'/'+notice.entityId));
      if(related.exists && await retired(tx,db,related.data()))return false;
    }
    tx.update(ref,payload);
    return true;
  });
}
function guardedRead(db,operation) {
  return db.runTransaction(async tx=>{
    const control=await readControl(tx,db);
    if(control.value)P.assert(catalogsReady(control.value),'RETIRO_EN_CURSO: vista en mantenimiento.','failed-precondition');
    return operation(tx);
  });
}
function appendAudit(db,payload,eventId) {
  return guardedWrite(db,async tx=>{
    if(await retired(tx,db,{cycle:payload.cycle||payload.metadata?.cycle,
      cycleId:payload.cycleId||(payload.entity==='ciclos'?payload.entityId:null)}))return false;
    const ref=typeof eventId==='string' && eventId
      ? db.doc('bitacora/c05_event_'+createHash('sha256').update(eventId).digest('hex'))
      : db.collection('bitacora').doc();
    if(eventId&&(await tx.get(ref)).exists)return false;
    tx.create(ref,payload);
    return true;
  });
}
module.exports={PATH,RELEASE_PATH,readControl,catalogsReady,reconciliationReady,guardedWrite,guardedSecurityRevocation,guardedRead,retired,retiredDependency,notifyStatus,appendAudit};
