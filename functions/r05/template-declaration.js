'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedRead}=require('../cycles/retirement-fence');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,180}$/.test(x),'Identificador inválido.','invalid-argument');return x;};
const refId=entry=>hash([entry.actorId,entry.operationId]);

// The assignment and the protected receipt must agree. Partial preparations
// are never offered and a corrupt or missing receipt is not guessed away.
async function choices(tx,db,row){
  const history=row.moodleTemplateHistory??[];
  P.assert(Array.isArray(history)&&history.length<=1000,'Historial de plantillas no verificable.','failed-precondition');
  const seen=new Set(),options=[];
  for(const entry of history){
    P.assert(entry&&entry.kind==='CSV_PREPARADO'&&typeof entry.actorId==='string'&&typeof entry.operationId==='string'
      &&typeof entry.preparedAt==='string'&&typeof entry.templateId==='string'
      &&typeof entry.templateCourse==='string'&&entry.templateCourse&&typeof entry.name==='string'&&entry.name
      &&(entry.catalogVersionId===null||typeof entry.catalogVersionId==='string')
      &&(entry.catalogOrigin==='LEGADO'&&entry.catalogVersionId===null||entry.catalogOrigin==='LOTE'&&!!entry.catalogVersionId),
    'Referencia histórica incompleta.','failed-precondition');
    key(entry.actorId);key(entry.operationId);key(entry.templateId);
    const id=refId(entry);P.assert(!seen.has(id),'Referencia histórica ambigua.','failed-precondition');seen.add(id);
    const op=(await tx.get(db.doc('moodle_exportaciones_r05/'+id))).data();
    P.assert(op&&op.schemaVersion===1&&op.actorId===entry.actorId&&op.operationId===entry.operationId
      &&['PREPARANDO','LISTO','CANCELADO'].includes(op.state),'Recibo de CSV no verificable.','failed-precondition');
    if(op.state==='CANCELADO')continue;
    P.assert(op.cycle===row.cycle&&op.catalogVersionId===entry.catalogVersionId
      &&Number.isSafeInteger(op.rowCount)&&op.rowCount>0&&Number.isSafeInteger(op.stagedCount)
      &&op.stagedCount>=0&&op.stagedCount<=op.rowCount,'Recibo de CSV inconsistente.','failed-precondition');
    if(op.state!=='LISTO')continue;
    P.assert(op.stagedCount===op.rowCount&&typeof op.completedAt==='string','CSV incompleto.','failed-precondition');
    options.push({refId:id,operationId:entry.operationId,actorId:entry.actorId,preparedAt:entry.preparedAt,
      templateId:entry.templateId,templateCourse:entry.templateCourse,name:entry.name,
      catalogVersionId:entry.catalogVersionId,catalogOrigin:entry.catalogOrigin});
  }
  return options;
}
async function declaredTemplate(tx,db,row,payload,identity,at){
  const available=await choices(tx,db,row);
  if(payload.templateExportRef==='SIN_REFERENCIA'){
    P.assert(typeof payload.unknownReason==='string'&&payload.unknownReason.trim().length>=8&&payload.unknownReason.trim().length<=500,
      'Explica por qué no está disponible la referencia histórica.','invalid-argument');
    return {state:'SIN_REFERENCIA',reason:payload.unknownReason.trim(),declaredAt:at,declaredBy:identity.actorId,declaredLocally:true};
  }
  P.assert(typeof payload.templateExportRef==='string'&&/^[a-f0-9]{64}$/.test(payload.templateExportRef)
    &&payload.unknownReason===undefined,'Selecciona el CSV utilizado.','invalid-argument');
  const matches=available.filter(x=>x.refId===payload.templateExportRef);
  P.assert(matches.length===1,'El CSV seleccionado no está completo o no corresponde a esta asignación.','failed-precondition');
  return {state:'DECLARADA',...matches[0],declaredAt:at,declaredBy:identity.actorId,declaredLocally:true};
}
function createTemplateChoices(db,{nowMillis=Date.now}={}){
  return async(auth,input)=>{
    P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid);
    P.assert(input&&Object.keys(input).every(k=>['cycle','items'].includes(k)), 'Consulta inválida.','invalid-argument');
    const cycle=key(input.cycle);
    P.assert(Array.isArray(input.items)&&input.items.length>0&&input.items.length<=1000,'Selecciona entre 1 y 1000 asignaciones.','invalid-argument');
    const items=input.items.map(item=>{P.assert(item&&Object.keys(item).every(k=>['id','revision'].includes(k))
      &&Number.isSafeInteger(item.revision)&&item.revision>=0,'Asignación inválida.','invalid-argument');return {id:key(item.id),revision:item.revision};});
    P.assert(new Set(items.map(i=>i.id)).size===items.length,'Asignación duplicada.','invalid-argument');
    return guardedRead(db,async tx=>{
      const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
      const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
      const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
      const actor=P.effective(profile,grant,{mapping,nowMillis:nowMillis()});
      P.assert(actor.active&&actor.permissions.moodle==='EDIT'&&actor.permissions.asignaciones==='EDIT','Sin permiso para confirmar Moodle.');
      P.requireCapability(actor,'CONFIRM_MOODLE_UPDATE');
      P.assert(actor.baseRole!=='ADMIN_OPERATIVO'||P.subset(['status'],actor.scope.fields),'Campo fuera de ámbito.');
      P.assert(typeof (profile?.name||profile?.email)==='string'&&(profile.name||profile.email).trim(),'Identidad institucional incompleta.','failed-precondition');
      const result=[];let historyCount=0;
      for(let start=0;start<items.length;start+=100){
        const group=items.slice(start,start+100),docs=await tx.getAll(...group.map(item=>db.doc('asignaciones/'+item.id)));
        for(let i=0;i<group.length;i++){
          const row=docs[i].data(),item=group[i];
          P.assert(row&&!row.deletedAt&&!row.pendingDeletionRequestId&&!row.moodleRetirement?.requiresReconciliation
            &&row.cycle===cycle&&row.status==='EN_REVISION'&&P.subset([row.program],actor.scope.programs)
            &&P.subset([cycle],actor.scope.cycles),'Asignación no disponible o fuera de ámbito.','failed-precondition');
          P.assert((Number.isSafeInteger(row.revision)?row.revision:0)===item.revision,'La asignación cambió; actualiza la vista.','aborted');
          historyCount+=(row.moodleTemplateHistory??[]).length;
          P.assert(historyCount<=10000,'Demasiadas referencias para una sola consulta.','resource-exhausted');
          result.push({id:item.id,revision:item.revision,options:await choices(tx,db,row)});
        }
      }
      return {rows:result};
    });
  };
}
module.exports={createTemplateChoices,declaredTemplate};
