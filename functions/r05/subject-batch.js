'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedRead,guardedWrite,readControl,catalogsReady}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const C=require('../cycles/catalog-operations');
const collection='importaciones_asignaturas_r05';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key=value=>{P.assert(typeof value==='string'&&/^[\w.-]{1,128}$/.test(value)&&!['.','..'].includes(value),'Identificador inválido.','invalid-argument');return value;};
const normalized=value=>value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ');
const shape=row=>row&&typeof row==='object'&&!Array.isArray(row)
 &&Object.keys(row).every(k=>['rowNumber','subjectId','name','status','expectedUpdatedAt'].includes(k))
 &&Number.isSafeInteger(row.rowNumber)&&row.rowNumber>=2&&typeof row.subjectId==='string'
 &&/^[A-Z0-9._-]{1,128}$/.test(row.subjectId)&&!['.','..'].includes(row.subjectId)
 &&typeof row.name==='string'&&row.name.trim()===row.name&&row.name.length>0&&row.name.length<=240&&!/[\u0000-\u001f]/.test(row.name)
 &&['Activo','Inactivo'].includes(row.status)&&(row.expectedUpdatedAt===null||typeof row.expectedUpdatedAt==='string'&&!!row.expectedUpdatedAt);
function validBatch(d,id){
 const fields=['schemaVersion','actorId','batchId','fingerprint','state','rows','next','results','failure','createdAt','updatedAt'];
 if(!d||d.schemaVersion!==1||typeof d.actorId!=='string'||typeof d.batchId!=='string'||id!==hash([d.actorId,d.batchId])
  ||!Array.isArray(d.rows)||!d.rows.length||d.rows.length>150||!d.rows.every(shape)||Buffer.byteLength(JSON.stringify(d.rows))>600000
  ||d.fingerprint!==hash(d.rows)||!Object.keys(d).every(k=>fields.includes(k)))return false;
 const ids=d.rows.map(r=>r.subjectId),names=d.rows.map(r=>normalized(r.name)),numbers=d.rows.map(r=>r.rowNumber);
 return new Set(ids).size===ids.length&&new Set(names).size===names.length&&new Set(numbers).size===numbers.length
  &&['LISTO','EJECUTANDO','COMPLETADO','DETENIDO'].includes(d.state)&&Number.isInteger(d.next)&&d.next>=0&&d.next<=d.rows.length
  &&Array.isArray(d.results)&&d.results.length===d.next&&d.results.every((r,i)=>r&&r.index===i&&r.subjectId===ids[i]
    &&Object.keys(r).every(k=>['index','subjectId'].includes(k)))
  &&(d.state==='LISTO'?d.next===0:true)&&(d.state==='EJECUTANDO'?d.next>0&&d.next<d.rows.length:true)
  &&(d.state==='COMPLETADO'?d.next===d.rows.length:true)&&(d.state==='DETENIDO'?d.next<d.rows.length:true)
  &&(d.state==='DETENIDO'?d.failure&&d.failure.index===d.next&&typeof d.failure.message==='string'
    &&Object.keys(d.failure).every(k=>['index','message'].includes(k)):d.failure===null)
  &&typeof d.createdAt==='string'&&typeof d.updatedAt==='string';
}
async function actorFor(tx,db,uid){
 const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
 const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
 const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
 const actor=P.effective(profile,grant,{mapping});
 P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.asignaturas==='EDIT'
  &&P.subset(['*'],actor.scope.programs),'Sin edición vigente del catálogo completo de asignaturas.');
 P.assert(typeof profile?.name==='string'&&profile.name.trim(),'Identidad institucional incompleta.','failed-precondition');
 return {profile,actor};
}
const view=d=>({batchId:d.batchId,state:d.state,total:d.rows.length,next:d.next,
 rows:d.rows.map(r=>({rowNumber:r.rowNumber,subjectId:r.subjectId})),results:d.results,failure:d.failure});
function conflict(row,all){
 const current=all.find(doc=>doc.id===row.subjectId),data=current?.data();
 if(current&&(!data||data.subjectId!==row.subjectId||typeof data.name!=='string'||!data.name.trim()
  ||!['updatedAt','createdAt','createdBy','createdByName','createdByRole'].every(k=>typeof data[k]==='string'&&data[k])))return 'Asignatura existente ambigua.';
 if((data?.updatedAt??null)!==row.expectedUpdatedAt)return 'La asignatura cambió desde la vista previa.';
 if(all.some(doc=>doc.id!==row.subjectId&&typeof doc.data().name==='string'&&normalized(doc.data().name)===normalized(row.name)))return 'El nombre ya pertenece a otro ID.';
 if(all.some(doc=>typeof doc.data().name!=='string'||!doc.data().name.trim()||typeof doc.data().subjectId!=='string'||doc.data().subjectId!==doc.id))return 'Catálogo con asignatura ambigua.';
 return '';
}
function checkReference(value,targets,field='',depth=0){
 P.assert(depth<=20,'Referencia demasiado profunda.','failed-precondition');
 if(value==null||value==='')return;
 if(['subjectId','specialSubjectId','subjectIds','materiaId','asignaturaId'].includes(field)){
  const values=Array.isArray(value)?value:[value];P.assert(values.every(v=>typeof v==='string'),'Referencia de asignatura ambigua.','failed-precondition');
  P.assert(!values.some(v=>targets.has(v.trim().toUpperCase())),'La asignatura tiene referencias conservadas.','failed-precondition');return;
 }
 if(Array.isArray(value)){for(const item of value)checkReference(item,targets,'',depth+1);return;}
 if(typeof value!=='object'||value instanceof Date||Buffer.isBuffer(value))return;
 if(typeof value.path==='string'&&typeof value.isEqual==='function'){
  const [coll,id]=value.path.split('/');P.assert(coll!=='asignaturas'||!targets.has(String(id).toUpperCase()),'La asignatura tiene una referencia directa.','failed-precondition');return;
 }
 if(value.entity==='asignaturas'||value.collection==='asignaturas')P.assert(typeof value.entityId==='string'&&!targets.has(value.entityId.trim().toUpperCase()),'Referencia de asignatura ambigua o vinculada.','failed-precondition');
 for(const [name,item] of Object.entries(value))checkReference(item,targets,name,depth+1);
}
async function verifyReferences(tx,db,rows,all){
 const targets=new Set(rows.filter(row=>{const old=all.find(doc=>doc.id===row.subjectId)?.data();return old&&(old.name!==row.name||old.status!==row.status);}).map(row=>row.subjectId));
 if(!targets.size)return;
 P.assert((await db.listCollections()).every(c=>C.ROOTS.has(c.id)),'Inventario con colección no clasificada.','failed-precondition');
 await C.validateTemplateLots(tx,db,'asignaturas');
 const exports=await C.validateExportReceipts(tx,db);await C.validateCategoryReceipts(tx,db);await C.validateTemplateReceipts(tx,db);
 await C.validateProgramReceipts(tx,db);await C.validateNomenclatureBatches(tx,db);await C.validateCategoryBatches(tx,db);await C.validateSubjectBatches(tx,db);await C.validateGroupBatches(tx,db);await C.validateTeacherBatches(tx,db);
 let assignments=[];
 for(const name of C.SCAN){
  const docs=(await scanTransaction(tx,db.collection(name))).docs;if(name==='asignaciones')assignments=docs;
  if(name==='moodle_plantillas')P.assert(!docs.length,'La relación automática con plantillas legadas requiere revisión.','failed-precondition');
  for(const doc of docs){
   P.assert((await doc.ref.listCollections()).length===0,'Subcolección no clasificada.','failed-precondition');
   if(name==='asignaturas'&&targets.has(doc.id))continue;
   if(name==='asignaciones'||name==='recuperacion_asignaciones'){
    const data=name==='asignaciones'?doc.data():doc.data()?.snapshot;
    P.assert(data&&typeof data.subjectId==='string'&&data.subjectId.trim(),'Asignación con asignatura ambigua.','failed-precondition');
   }
   checkReference(doc.data(),targets);
  }
 }
 C.validateExportLinks(assignments,exports);
}
function createSubjectBatch(db,{nowMillis=Date.now}={}){
 return async(auth,input)=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid),action=input?.action;
  P.assert(['begin','list','step'].includes(action)&&Object.keys(input||{}).every(k=>['action','batchId','rows'].includes(k)),'Operación no admitida.','invalid-argument');
  if(action==='list')return guardedRead(db,async tx=>{
   const control=await readControl(tx,db);P.assert(catalogsReady(control.value),'PUBLICACION_NO_PREPARADA.','failed-precondition');await actorFor(tx,db,uid);
   const docs=(await scanTransaction(tx,db.collection(collection).where('actorId','==',uid))).docs,result=[];
   for(const doc of docs){P.assert(validBatch(doc.data(),doc.id)&&(await doc.ref.listCollections()).length===0,'Lote no clasificable.','failed-precondition');result.push(view(doc.data()));}
   return {batches:result};
  });
  const batchId=key(input.batchId),ref=db.doc(collection+'/'+hash([uid,batchId]));
  if(action==='begin'){
   P.assert(Array.isArray(input.rows)&&input.rows.length>0&&input.rows.length<=150,'Lote inválido.','invalid-argument');
   const at=new Date(nowMillis()).toISOString(),record={schemaVersion:1,actorId:uid,batchId,fingerprint:hash(input.rows),state:'LISTO',rows:input.rows,next:0,results:[],failure:null,createdAt:at,updatedAt:at};
   P.assert(validBatch(record,ref.id),'Lote inválido o con filas duplicadas.','invalid-argument');
   return guardedWrite(db,async(tx,fence)=>{
    P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');await actorFor(tx,db,uid);
    const previous=await tx.get(ref);if(previous.exists){P.assert(validBatch(previous.data(),ref.id)&&previous.data().fingerprint===record.fingerprint,'Folio de lote reutilizado.','already-exists');return view(previous.data());}
    const all=(await scanTransaction(tx,db.collection('asignaturas'))).docs;
    for(const row of record.rows){const error=conflict(row,all);P.assert(!error,`Fila ${row.rowNumber}: ${error}`,'failed-precondition');}
    await verifyReferences(tx,db,record.rows,all);
    tx.create(ref,record);return view(record);
   });
  }
  return guardedWrite(db,async(tx,fence)=>{
   P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');const {profile}=await actorFor(tx,db,uid);
   const snap=await tx.get(ref),d=snap.data();P.assert(snap.exists&&validBatch(d,ref.id)&&d.actorId===uid,'Lote no clasificable.','failed-precondition');
   if(['COMPLETADO','DETENIDO'].includes(d.state))return view(d);
   const row=d.rows[d.next],all=(await scanTransaction(tx,db.collection('asignaturas'))).docs,error=conflict(row,all);
   const previousTime=Date.parse(row.expectedUpdatedAt||''),at=new Date(Math.max(nowMillis(),Number.isFinite(previousTime)?previousTime+1:0)).toISOString();
   let reason=error;
   if(!reason)try{await verifyReferences(tx,db,[row],all);}catch(cause){if(cause?.code!=='failed-precondition')throw cause;reason=cause.message;}
   if(reason){const next={...d,state:'DETENIDO',failure:{index:d.next,message:reason},updatedAt:at};tx.set(ref,next);return view(next);}
   const current=all.find(doc=>doc.id===row.subjectId)?.data(),name=row.name.trim().replace(/\s+/g,' ').toUpperCase();
   const nextSubject={...current,subjectId:row.subjectId,name,normalizedName:normalized(name),status:row.status,origin:'CSV',
    createdBy:current?.createdBy??uid,createdByName:current?.createdByName??profile.name,createdByRole:current?.createdByRole??profile.role??profile.baseRole,
    createdAt:current?.createdAt??at,updatedAt:at};
   const count=d.next+1,next={...d,next:count,results:[...d.results,{index:d.next,subjectId:row.subjectId}],state:count===d.rows.length?'COMPLETADO':'EJECUTANDO',updatedAt:at};
   tx.set(db.doc('asignaturas/'+row.subjectId),nextSubject);tx.set(ref,next);
   tx.create(db.doc('bitacora/asignatura_csv_'+hash([uid,batchId,d.next])),{module:'Asignaturas',action:'ASIGNATURA_CSV_GUARDADA',actorId:uid,user:profile.name,
    entity:'asignaturas',entityId:row.subjectId,createdAt:at,batchId,rowNumber:row.rowNumber,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR'});
   return view(next);
  });
 };
}
module.exports={createSubjectBatch,validBatch,collection};
