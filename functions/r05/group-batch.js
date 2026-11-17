'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedRead,guardedWrite,readControl,catalogsReady,retired}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const C=require('../cycles/catalog-operations');
const collection='importaciones_grupos_r05';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,128}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const groupFields=['fullGroup','cycleCode','programAbbreviation','groupCode','section','programName','modality','shift','academicArea','status'];
const idOf=x=>x.replace(/[^A-Z0-9]+/g,'_');
function shape(row){
 if(!row||typeof row!=='object'||!Object.keys(row).every(k=>['rowNumber','group','expectedUpdatedAt'].includes(k))
  ||!Number.isSafeInteger(row.rowNumber)||row.rowNumber<2||!(row.expectedUpdatedAt===null||typeof row.expectedUpdatedAt==='string'&&row.expectedUpdatedAt)
  ||!row.group||typeof row.group!=='object'||Array.isArray(row.group)||Object.keys(row.group).length!==groupFields.length
  ||!Object.keys(row.group).every(k=>groupFields.includes(k))||!groupFields.every(k=>typeof row.group[k]==='string'&&row.group[k].length<=240&&!/[\u0000-\u001f]/.test(row.group[k])))return false;
 const g=row.group,m=/^(\d{2}-\d)\s+([A-Z]+)\s+([A-Z0-9]+)\s+([A-Z0-9. ]+)$/.exec(g.fullGroup);
 if(!m||g.fullGroup!==g.fullGroup.trim().replace(/\s+/g,' ')||g.cycleCode!==m[1]||g.programAbbreviation!==m[2]||g.groupCode!==m[3]||g.section!==m[4]
  ||!g.programName.trim()||!g.academicArea.trim()||!['Activo','Inactivo'].includes(g.status))return false;
 const special=g.groupCode==='EJE'&&g.section.endsWith('C.A');
 const modality=special?'Escolarizado':({'1':'Escolarizado','4':'Escolarizado','2':'Ejecutivo','5':'Virtual'})[g.groupCode[0]];
 const shift=special?'No identificado':({'1':'Matutino','3':'Matutino','2':'Vespertino','4':'Vespertino','8':'Nocturno'})[g.groupCode[1]];
 return !!modality&&!!shift&&g.modality===modality&&g.shift===shift&&idOf(g.fullGroup).length<=128;
}
function validBatch(d,id){
 const fields=['schemaVersion','actorId','batchId','fingerprint','state','rows','next','results','failure','createdAt','updatedAt'];
 if(!d||d.schemaVersion!==1||typeof d.actorId!=='string'||typeof d.batchId!=='string'||id!==hash([d.actorId,d.batchId])
  ||!Array.isArray(d.rows)||!d.rows.length||d.rows.length>150||!d.rows.every(shape)||Buffer.byteLength(JSON.stringify(d.rows))>600000
  ||d.fingerprint!==hash(d.rows)||!Object.keys(d).every(k=>fields.includes(k)))return false;
 const ids=d.rows.map(r=>idOf(r.group.fullGroup)),numbers=d.rows.map(r=>r.rowNumber);
 return new Set(ids).size===ids.length&&new Set(numbers).size===numbers.length&&['LISTO','EJECUTANDO','COMPLETADO','DETENIDO'].includes(d.state)
  &&Number.isInteger(d.next)&&d.next>=0&&d.next<=d.rows.length&&Array.isArray(d.results)&&d.results.length===d.next
  &&d.results.every((r,i)=>r&&r.index===i&&r.groupId===ids[i]&&Object.keys(r).every(k=>['index','groupId'].includes(k)))
  &&(d.state==='LISTO'?d.next===0:true)&&(d.state==='EJECUTANDO'?d.next>0&&d.next<d.rows.length:true)
  &&(d.state==='COMPLETADO'?d.next===d.rows.length:true)&&(d.state==='DETENIDO'?d.next<d.rows.length:true)
  &&(d.state==='DETENIDO'?d.failure&&d.failure.index===d.next&&typeof d.failure.message==='string'&&Object.keys(d.failure).every(k=>['index','message'].includes(k)):d.failure===null)
  &&typeof d.createdAt==='string'&&typeof d.updatedAt==='string';
}
async function actorFor(tx,db,uid,rows){
 const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
 const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
 const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
 const actor=P.effective(profile,grant,{mapping});
 P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.grupos==='EDIT','Sin edición vigente de grupos.');
 P.assert(P.subset(rows.map(r=>r.group.programAbbreviation),actor.scope.programs)&&P.subset(rows.map(r=>r.group.cycleCode),actor.scope.cycles),'Grupo fuera de ámbito vigente.');
 P.assert(typeof profile?.name==='string'&&profile.name.trim(),'Identidad institucional incompleta.','failed-precondition');return {profile,actor};
}
const view=d=>({batchId:d.batchId,state:d.state,total:d.rows.length,next:d.next,
 rows:d.rows.map(r=>({rowNumber:r.rowNumber,fullGroup:r.group.fullGroup})),results:d.results,failure:d.failure});
async function verifyContext(tx,db,rows){
 const cycles=(await scanTransaction(tx,db.collection('ciclos'))).docs.map(d=>({...d.data(),id:d.id}));
 const current=cycles.filter(c=>['Preparacion','Captura','Captura cerrada'].includes(c.status));
 P.assert(cycles.length<=2&&current.length===1&&current[0].status==='Captura'&&rows.every(r=>r.group.cycleCode===current[0].code)
  &&!await retired(tx,db,{cycle:current[0].code,cycleId:current[0].id}),'CAPTURA_BLOQUEADA: ciclo no vigente.','failed-precondition');
 await tx.get(db.doc('ciclo_control/operativo'));
 const aliases=(await scanTransaction(tx,db.collection('nomenclaturas_programas'))).docs.map(d=>d.data());
 for(const code of new Set(rows.map(r=>r.group.programAbbreviation))){
  const matches=aliases.filter(a=>a.abbreviation===code&&a.status==='ACTIVA');
  P.assert(matches.length===1&&typeof matches[0].programCode==='string','Nomenclatura inexistente o ambigua.','failed-precondition');
  const program=(await tx.get(db.doc('programas/'+key(matches[0].programCode)))).data();
  P.assert(program?.code===matches[0].programCode&&program.status==='Activo','Programa inexistente o inactivo.','failed-precondition');
 }
}
function conflict(row,all){
 const g=row.group,id=idOf(g.fullGroup),old=all.find(d=>d.id===id)?.data();
 if(old&&(old.fullGroup!==g.fullGroup||old.cycleCode!==g.cycleCode||old.programAbbreviation!==g.programAbbreviation
  ||typeof old.updatedAt!=='string'||!old.updatedAt||typeof old.createdAt!=='string'||!old.createdAt))return 'Grupo existente ambiguo.';
 if((old?.updatedAt??null)!==row.expectedUpdatedAt)return 'El grupo cambió desde la vista previa.';
 if(all.some(d=>d.id!==id&&d.data().fullGroup===g.fullGroup))return 'El grupo ya tiene otra identidad.';
 return '';
}
function checkReference(value,targets,field='',depth=0){
 P.assert(depth<=20,'Referencia demasiado profunda.','failed-precondition');if(value==null||value==='')return;
 if(['group','groupId','fullGroup','groupFullGroup','sourceGroup','destinationGroup','sharedGroups','specialGroups','groupIds','groupFullGroups','groups','groupCodeFull'].includes(field)){
  const values=Array.isArray(value)?value:[value];P.assert(values.every(v=>typeof v==='string'),'Referencia de grupo ambigua.','failed-precondition');
  P.assert(!values.some(v=>targets.has(v.trim().replace(/\s+/g,' ').toUpperCase())),'El grupo tiene referencias conservadas.','failed-precondition');return;
 }
 if(Array.isArray(value)){for(const item of value)checkReference(item,targets,'',depth+1);return;}
 if(typeof value!=='object'||value instanceof Date||Buffer.isBuffer(value))return;
 if(typeof value.path==='string'&&typeof value.isEqual==='function'){
  const [coll,id]=value.path.split('/');P.assert(coll!=='grupos'||!targets.has(String(id).toUpperCase()),'El grupo tiene una referencia directa.','failed-precondition');return;}
 if(value.entity==='grupos'||value.collection==='grupos')P.assert(typeof value.entityId==='string'&&!targets.has(value.entityId.trim().toUpperCase()),'Referencia de grupo ambigua o vinculada.','failed-precondition');
 for(const [name,item] of Object.entries(value))checkReference(item,targets,name,depth+1);
}
async function verifyReferences(tx,db,rows,all){
 const changed=rows.filter(row=>{const old=all.find(d=>d.id===idOf(row.group.fullGroup))?.data();return old&&groupFields.some(k=>old[k]!==row.group[k]);});
 if(!changed.length)return;
 const targets=new Set(changed.flatMap(r=>[r.group.fullGroup,idOf(r.group.fullGroup)]));
 P.assert((await db.listCollections()).every(c=>C.ROOTS.has(c.id)),'Inventario con colección no clasificada.','failed-precondition');
 await C.validateTemplateLots(tx,db,'grupos');const exports=await C.validateExportReceipts(tx,db);
 await C.validateCategoryReceipts(tx,db);await C.validateTemplateReceipts(tx,db);await C.validateProgramReceipts(tx,db);
 await C.validateNomenclatureBatches(tx,db);await C.validateCategoryBatches(tx,db);await C.validateSubjectBatches(tx,db);await C.validateGroupBatches(tx,db);await C.validateTeacherBatches(tx,db);
 let assignments=[];
 for(const name of C.SCAN){const docs=(await scanTransaction(tx,db.collection(name))).docs;if(name==='asignaciones')assignments=docs;
  for(const doc of docs){P.assert((await doc.ref.listCollections()).length===0,'Subcolección no clasificada.','failed-precondition');
   if(name==='grupos'&&targets.has(doc.id))continue;
   if(name==='asignaciones'||name==='recuperacion_asignaciones'){
    const data=name==='asignaciones'?doc.data():doc.data()?.snapshot;
    P.assert(data&&typeof data.group==='string'&&(data.group.trim()||['CURSO_ESPECIAL','PROPEDEUTICO'].includes(data.assignmentType)),
      'Asignación con grupo ambiguo.','failed-precondition');}
   checkReference(doc.data(),targets);
  }}
 C.validateExportLinks(assignments,exports);
}
function createGroupBatch(db,{nowMillis=Date.now}={}){
 return async(auth,input)=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid),action=input?.action;
  P.assert(['begin','list','step'].includes(action)&&Object.keys(input||{}).every(k=>['action','batchId','rows'].includes(k)),'Operación no admitida.','invalid-argument');
  if(action==='list')return guardedRead(db,async tx=>{
   const control=await readControl(tx,db);P.assert(catalogsReady(control.value),'PUBLICACION_NO_PREPARADA.','failed-precondition');await actorFor(tx,db,uid,[]);
   const docs=(await scanTransaction(tx,db.collection(collection).where('actorId','==',uid))).docs,result=[];
   for(const doc of docs){const d=doc.data();P.assert(validBatch(d,doc.id)&&(await doc.ref.listCollections()).length===0,'Lote no clasificable.','failed-precondition');
    try{await actorFor(tx,db,uid,d.rows);result.push(view(d));}catch(cause){if(cause?.code!=='permission-denied')throw cause;}}
   return {batches:result};
  });
  const batchId=key(input.batchId),ref=db.doc(collection+'/'+hash([uid,batchId]));
  if(action==='begin'){
   P.assert(Array.isArray(input.rows)&&input.rows.length>0&&input.rows.length<=150,'Lote inválido.','invalid-argument');
   const at=new Date(nowMillis()).toISOString(),record={schemaVersion:1,actorId:uid,batchId,fingerprint:hash(input.rows),state:'LISTO',rows:input.rows,next:0,results:[],failure:null,createdAt:at,updatedAt:at};
   P.assert(validBatch(record,ref.id),'Lote inválido o con grupos duplicados.','invalid-argument');
   return guardedWrite(db,async(tx,fence)=>{
    P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');await actorFor(tx,db,uid,record.rows);
    const previous=await tx.get(ref);if(previous.exists){P.assert(validBatch(previous.data(),ref.id)&&previous.data().fingerprint===record.fingerprint,'Folio de lote reutilizado.','already-exists');return view(previous.data());}
    await verifyContext(tx,db,record.rows);const all=(await scanTransaction(tx,db.collection('grupos'))).docs;
    for(const row of record.rows){const error=conflict(row,all);P.assert(!error,`Fila ${row.rowNumber}: ${error}`,'failed-precondition');}
    await verifyReferences(tx,db,record.rows,all);tx.create(ref,record);return view(record);
   });
  }
  return guardedWrite(db,async(tx,fence)=>{
   P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
   const snap=await tx.get(ref),d=snap.data();P.assert(snap.exists&&validBatch(d,ref.id)&&d.actorId===uid,'Lote no clasificable.','failed-precondition');
   const {profile}=await actorFor(tx,db,uid,d.rows);if(['COMPLETADO','DETENIDO'].includes(d.state))return view(d);
   const row=d.rows[d.next];let reason='';
   try{await verifyContext(tx,db,[row]);}catch(cause){if(cause?.code!=='failed-precondition')throw cause;reason=cause.message;}
   const all=(await scanTransaction(tx,db.collection('grupos'))).docs;reason=reason||conflict(row,all);
   if(!reason)try{await verifyReferences(tx,db,[row],all);}catch(cause){if(cause?.code!=='failed-precondition')throw cause;reason=cause.message;}
   const previousTime=Date.parse(row.expectedUpdatedAt||''),at=new Date(Math.max(nowMillis(),Number.isFinite(previousTime)?previousTime+1:0)).toISOString();
   if(reason){const next={...d,state:'DETENIDO',failure:{index:d.next,message:reason},updatedAt:at};tx.set(ref,next);return view(next);}
   const id=idOf(row.group.fullGroup),old=all.find(doc=>doc.id===id)?.data(),count=d.next+1;
   const next={...d,next:count,results:[...d.results,{index:d.next,groupId:id}],state:count===d.rows.length?'COMPLETADO':'EJECUTANDO',updatedAt:at};
   tx.set(db.doc('grupos/'+id),{...old,...row.group,createdAt:old?.createdAt??at,updatedAt:at});tx.set(ref,next);
   tx.create(db.doc('bitacora/grupo_csv_'+hash([uid,batchId,d.next])),{module:'Grupos',action:'GRUPO_CSV_GUARDADO',actorId:uid,user:profile.name,
    entity:'grupos',entityId:id,cycle:row.group.cycleCode,createdAt:at,batchId,rowNumber:row.rowNumber,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR'});
   return view(next);
  });
 };
}
module.exports={createGroupBatch,validBatch,collection};
