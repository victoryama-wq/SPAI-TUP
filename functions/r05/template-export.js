'use strict';

const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite,catalogsReady,retired}=require('../cycles/retirement-fence');

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,180}$/.test(x),'Identificador inválido.','invalid-argument');return x;};
const revision=x=>Number.isSafeInteger(x?.revision)?x.revision:0;
const CHUNK=100;

// Each entry is a preparation of a CSV, not a claim that Moodle loaded it.
// The operation remains PREPARANDO until every assignment is checked again.
function createTemplateExportService(db,{nowMillis=Date.now,beforeChunk=async()=>{}}={}) {
  return async function execute(auth,input) {
    P.assert(auth?.uid,'Inicia sesión.','unauthenticated');
    const uid=key(auth.uid),op=key(input?.operationId);
    if(input.action==='cancel'){
      P.assert(Object.keys(input).every(k=>['action','operationId'].includes(k)),'Campo no admitido.','invalid-argument');
      const ref=db.doc('moodle_exportaciones_r05/'+hash([uid,op]));
      return guardedWrite(db,async(tx,fence)=>{
        P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
        const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
        const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
        const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
        const actor=P.effective(profile,grant,{mapping,nowMillis:nowMillis()});
        P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)
          &&['VIEW','EDIT'].includes(actor.permissions.moodle)&&['VIEW','EDIT'].includes(actor.permissions.asignaciones),'Sin permiso de exportación.');
        const existing=(await tx.get(ref)).data();
        P.assert(!existing||existing.actorId===uid,'Operación no disponible.');
        if(existing?.state==='LISTO')return {state:'LISTO',operationId:op};
        const at=new Date(nowMillis()).toISOString();
        if(existing)tx.update(ref,{state:'CANCELADO',cancelledAt:at,updatedAt:at});
        else tx.create(ref,{schemaVersion:1,operationId:op,actorId:uid,state:'CANCELADO',cancelledAt:at});
        return {state:'CANCELADO',operationId:op};
      });
    }
    const cycle=key(input?.cycle);
    P.assert(Object.keys(input||{}).every(k=>['operationId','cycle','activeVersionId','items'].includes(k)),'Campo no admitido.','invalid-argument');
    const version=input.activeVersionId==null?null:key(input.activeVersionId);
    P.assert(Array.isArray(input.items)&&input.items.length>0&&input.items.length<=1000,'Selecciona entre 1 y 1000 asignaciones.','invalid-argument');
    const items=input.items.map(item=>{
      P.assert(item&&Object.keys(item).every(k=>['assignmentId','revision','templateId','templateCourse','templateName'].includes(k)),'Fila inválida.','invalid-argument');
      P.assert(Number.isSafeInteger(item.revision)&&item.revision>=0,'Revisión inválida.','invalid-argument');
      for(const name of ['templateCourse','templateName'])P.assert(typeof item[name]==='string'&&item[name].trim()&&item[name].length<=240,'Plantilla inválida.','invalid-argument');
      return {assignmentId:key(item.assignmentId),revision:item.revision,templateId:key(item.templateId),templateCourse:item.templateCourse,templateName:item.templateName};
    });
    P.assert(new Set(items.map(x=>x.assignmentId)).size===items.length,'Asignaciones duplicadas.','invalid-argument');
    const fingerprint=hash({cycle,version,items});
    const ref=db.doc('moodle_exportaciones_r05/'+hash([uid,op]));
    async function authorize(tx){
      const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
      const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
      const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
      const a=P.effective(profile,grant,{mapping,nowMillis:nowMillis()});
      P.assert(a.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(a.baseRole)&&['VIEW','EDIT'].includes(a.permissions.moodle)
        &&['VIEW','EDIT'].includes(a.permissions.asignaciones),'Sin permiso de exportación.');
      P.assert(typeof profile?.name==='string'&&profile.name.trim(),'Identidad institucional incompleta.','failed-precondition');
      return {actor:a,profile};
    }
    async function currentCatalog(tx){
      const pointer=(await tx.get(db.doc('configuracion/moodle_catalogo_plantillas'))).data();
      P.assert(!pointer||(typeof pointer.catalogoActivoVersionId==='string'&&pointer.catalogoActivoVersionId.length>0),
        'El catálogo activo no puede identificarse.','failed-precondition');
      const current=pointer?.catalogoActivoVersionId||null;
      P.assert(current===version,'El catálogo activo cambió; vuelve a preparar el CSV.','aborted');
      if(version){
        const lot=(await tx.get(db.doc('moodle_catalogos_plantillas/'+version))).data();
        P.assert(lot?.state==='ACTIVO'&&lot.lotId===version,'Lote activo no verificable.','failed-precondition');
      }
    }
    function checkAssignment(row,item,actor,after=false){
      P.assert(row&&!row.deletedAt&&!row.pendingDeletionRequestId&&!row.moodleRetirement?.requiresReconciliation
        &&row.cycle===cycle&&P.subset([row.program],actor.scope.programs)&&P.subset([row.cycle],actor.scope.cycles),
      'Asignación no disponible o fuera del ámbito.','failed-precondition');
      P.assert(revision(row)===item.revision+(after?1:0),'Una asignación cambió; actualiza y prepara un CSV nuevo.','aborted');
    }
    await guardedWrite(db,async(tx,fence)=>{
      P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
      await authorize(tx);await currentCatalog(tx);
      P.assert(!await retired(tx,db,{cycle}),'Ciclo retirado.','failed-precondition');
      const previous=(await tx.get(ref)).data();
      if(previous){
        P.assert(previous.state!=='CANCELADO','La preparación fue cancelada.','failed-precondition');
        P.assert(previous.fingerprint===fingerprint&&previous.actorId===uid,'Identificador reutilizado.','already-exists');return;
      }
      tx.create(ref,{schemaVersion:1,operationId:op,actorId:uid,cycle,catalogVersionId:version,
        fingerprint,state:'PREPARANDO',rowCount:items.length,stagedCount:0,createdAt:new Date(nowMillis()).toISOString()});
    });
    for(let start=0;start<items.length;start+=CHUNK){
      const end=Math.min(start+CHUNK,items.length);await beforeChunk({start,end});
      await guardedWrite(db,async(tx,fence)=>{
        P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
        const {actor}=await authorize(tx);await currentCatalog(tx);
        P.assert(!await retired(tx,db,{cycle}),'Ciclo retirado.','failed-precondition');
        const operation=(await tx.get(ref)).data();
        P.assert(operation&&operation.fingerprint===fingerprint&&operation.actorId===uid,'Operación inválida.','failed-precondition');
        P.assert(operation.state==='PREPARANDO'||operation.state==='LISTO','La preparación fue cancelada.','failed-precondition');
        if(operation.stagedCount>=end)return;
        P.assert(operation.state==='PREPARANDO'&&operation.stagedCount===start,'El lote cambió.','aborted');
        await tx.get(db.doc('r04_control/asignaciones'));
        const group=items.slice(start,end);
        const assignments=await tx.getAll(...group.map(item=>db.doc('asignaciones/'+item.assignmentId)));
        const templates=await tx.getAll(...group.map(item=>db.doc(version
          ?`moodle_catalogos_plantillas/${version}/filas/${item.templateId}`:`moodle_plantillas/${item.templateId}`)));
        const at=new Date(nowMillis()).toISOString();
        for(let i=0;i<group.length;i++){
          const item=group[i],row=assignments[i].data(),template=templates[i].data();
          checkAssignment(row,item,actor);
          P.assert(template&&template.status==='Activo'&&template.templateCourse===item.templateCourse&&template.name===item.templateName
            &&(!version||template.catalogVersionId===version),'La plantilla cambió o no está activa.','aborted');
          const history=row.moodleTemplateHistory??[];
          P.assert(Array.isArray(history)&&!history.some(entry=>entry?.operationId===op&&entry?.actorId===uid),'Historial de plantilla inconsistente.','failed-precondition');
          const snapshot={kind:'CSV_PREPARADO',operationId:op,actorId:uid,preparedAt:at,templateId:item.templateId,
            templateCourse:template.templateCourse,name:template.name,catalogVersionId:version,catalogOrigin:version?'LOTE':'LEGADO'};
          const next={...row,moodleTemplateHistory:[...history,snapshot],revision:revision(row)+1};
          P.assert(Buffer.byteLength(JSON.stringify(next),'utf8')<800000,'El historial requiere revisión por tamaño.','resource-exhausted');
          tx.update(assignments[i].ref,{moodleTemplateHistory:next.moodleTemplateHistory,revision:next.revision});
        }
        tx.update(ref,{stagedCount:end,updatedAt:at});
      });
    }
    return guardedWrite(db,async(tx,fence)=>{
      P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
      const {actor,profile}=await authorize(tx);await currentCatalog(tx);
      P.assert(!await retired(tx,db,{cycle}),'Ciclo retirado.','failed-precondition');
      const operation=(await tx.get(ref)).data();
      P.assert(operation&&['PREPARANDO','LISTO'].includes(operation.state)&&operation.fingerprint===fingerprint
        &&operation.stagedCount===items.length,'Preparación incompleta o cancelada.','failed-precondition');
      await tx.get(db.doc('r04_control/asignaciones'));
      for(let start=0;start<items.length;start+=CHUNK){
        const group=items.slice(start,start+CHUNK),snapshots=await tx.getAll(...group.map(item=>db.doc('asignaciones/'+item.assignmentId)));
        for(let i=0;i<group.length;i++){
          const row=snapshots[i].data();checkAssignment(row,group[i],actor,true);
          P.assert(Array.isArray(row.moodleTemplateHistory)&&row.moodleTemplateHistory.some(entry=>entry?.operationId===op&&entry?.actorId===uid
            &&entry.templateId===group[i].templateId&&entry.catalogVersionId===version&&entry.templateCourse===group[i].templateCourse
            &&entry.name===group[i].templateName),'Falta una referencia preparada.','failed-precondition');
        }
      }
      if(operation.state!=='LISTO'){
        const at=new Date(nowMillis()).toISOString();
        tx.update(ref,{state:'LISTO',completedAt:at,updatedAt:at});
        tx.create(db.doc('bitacora/moodle_csv_'+hash([uid,op])),{module:'Moodle',action:'CSV_PLANTILLAS_PREPARADO',source:'SERVIDOR',
          integrity:'VERIFICADO_SERVIDOR',actorId:uid,user:profile.name,cycle,createdAt:at,operationId:op,
          description:`Preparación de CSV Moodle: ${items.length} asignaciones.`,catalogVersionId:version});
      }
      return {state:'LISTO',operationId:op,rowCount:items.length};
    });
  };
}
module.exports={createTemplateExportService};
