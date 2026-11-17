'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedRead,guardedWrite,readControl,catalogsReady,retired}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const C=require('../cycles/catalog-operations');
const collection='importaciones_docentes_r05';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,128}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const norm=x=>x.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ');
const fields=['moodleUser','teacherCode','fullName','status','email','paymentType','category','phone','location','notes','coordinatorIds'];
function shape(row){
 if(!row||typeof row!=='object'||!Object.keys(row).every(k=>['rowNumber','teacher','expectedUpdatedAt'].includes(k))
  ||!Number.isSafeInteger(row.rowNumber)||row.rowNumber<2||!(row.expectedUpdatedAt===null||typeof row.expectedUpdatedAt==='string'&&row.expectedUpdatedAt)
  ||!row.teacher||typeof row.teacher!=='object'||Array.isArray(row.teacher)||Object.keys(row.teacher).length!==fields.length
  ||!Object.keys(row.teacher).every(k=>fields.includes(k)))return false;
 const t=row.teacher;
 return fields.filter(k=>k!=='coordinatorIds').every(k=>typeof t[k]==='string'&&t[k].length<=1000&&!/[\u0000-\u001f]/.test(t[k]))
  &&/^[a-z0-9._-]{1,128}$/.test(t.moodleUser)&&!['.','..','temporalmente_sin_docente'].includes(t.moodleUser)
  &&t.fullName.trim().length>0&&t.fullName.length<=240&&['PENDIENTE','VALIDADO','INACTIVO'].includes(t.status)
  &&(!t.email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.email))&&(!t.phone||/^\d{10}$/.test(t.phone))
  &&['','EFECTIVO','SANTANDER','BANORTE'].includes(t.paymentType)&&['','V_35HRS','VIP_35HRS','M_25HRS','N_15HRS'].includes(t.category)
  &&['','FORANEO','LOCAL','VIRTUAL'].includes(t.location)&&Array.isArray(t.coordinatorIds)&&t.coordinatorIds.length<=40
  &&t.coordinatorIds.every(id=>typeof id==='string'&&/^[\w.-]{1,128}$/.test(id)&&!['.','..'].includes(id))
  &&new Set(t.coordinatorIds).size===t.coordinatorIds.length;
}
function validBatch(d,id){
 const allowed=['schemaVersion','actorId','batchId','fingerprint','state','rows','next','results','failure','createdAt','updatedAt'];
 if(!d||d.schemaVersion!==1||typeof d.actorId!=='string'||typeof d.batchId!=='string'||id!==hash([d.actorId,d.batchId])
  ||!Array.isArray(d.rows)||!d.rows.length||d.rows.length>150||!d.rows.every(shape)||Buffer.byteLength(JSON.stringify(d.rows))>600000
  ||d.fingerprint!==hash(d.rows)||!Object.keys(d).every(k=>allowed.includes(k)))return false;
 const ids=d.rows.map(r=>r.teacher.moodleUser),numbers=d.rows.map(r=>r.rowNumber),codes=d.rows.map(r=>r.teacher.teacherCode.trim().toUpperCase()).filter(Boolean);
 return new Set(ids).size===ids.length&&new Set(numbers).size===numbers.length&&new Set(codes).size===codes.length
  &&['LISTO','EJECUTANDO','COMPLETADO','DETENIDO'].includes(d.state)&&Number.isInteger(d.next)&&d.next>=0&&d.next<=d.rows.length
  &&Array.isArray(d.results)&&d.results.length===d.next&&d.results.every((r,i)=>r&&r.index===i&&r.teacherId===ids[i]&&Object.keys(r).every(k=>['index','teacherId'].includes(k)))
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
 P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.docentes==='EDIT','Sin edición vigente de docentes.');
 P.requireCapability(actor,'VALIDATE_TEACHERS');
 P.assert(actor.baseRole==='ADMIN_GENERAL'||P.subset(['*'],actor.scope.fields)&&P.subset(rows.map(r=>r.teacher.moodleUser),actor.scope.teachers),'Docente o campos fuera de ámbito.');
 P.assert(typeof profile?.name==='string'&&profile.name.trim(),'Identidad institucional incompleta.','failed-precondition');return {profile,actor};
}
const view=d=>({batchId:d.batchId,state:d.state,total:d.rows.length,next:d.next,rows:d.rows.map(r=>({rowNumber:r.rowNumber,moodleUser:r.teacher.moodleUser})),results:d.results,failure:d.failure});
async function verifyContext(tx,db,rows,actor){
 const cycles=(await scanTransaction(tx,db.collection('ciclos'))).docs.map(d=>({...d.data(),id:d.id})),current=cycles.filter(c=>['Preparacion','Captura','Captura cerrada'].includes(c.status));
 P.assert(cycles.length<=2&&current.length===1&&current[0].status==='Captura'&&P.subset([current[0].code],actor.scope.cycles)
  &&!await retired(tx,db,{cycle:current[0].code,cycleId:current[0].id}),'CAPTURA_BLOQUEADA: ciclo no vigente.','failed-precondition');
 await tx.get(db.doc('ciclo_control/operativo'));
 const users=new Map();
 for(const id of new Set(rows.flatMap(r=>r.teacher.coordinatorIds))){
  const profile=(await tx.get(db.doc('usuarios/'+key(id)))).data();
  P.assert(P.effective(profile).active&&profile.baseRole==='COORDINACION_ACADEMICA'&&profile.authUid===id&&typeof profile.name==='string'
   &&profile.name.trim()&&Array.isArray(profile.assignedPrograms)&&profile.assignedPrograms.every(p=>typeof p==='string')
   &&P.subset(profile.assignedPrograms,actor.scope.programs),'Coordinación no vigente o fuera de ámbito.','failed-precondition');
  users.set(id,profile);
 }
 return users;
}
function conflict(row,all,actor){
 const t=row.teacher,old=all.find(d=>d.id===t.moodleUser)?.data();
 if(old&&(old.deletedAt||old.moodleUser!==t.moodleUser||old.normalizedMoodleUser!==t.moodleUser
  ||!['updatedAt','createdAt','createdBy','createdByName','createdByRole','origin','lifecycleStatus'].every(k=>typeof old[k]==='string'&&old[k])
  ||!Array.isArray(old.createdByPrograms)||!old.createdByPrograms.every(x=>typeof x==='string')))return 'Docente existente ambiguo o retirado.';
 if((old?.updatedAt??null)!==row.expectedUpdatedAt)return 'El docente cambió desde la vista previa.';
 if(old&&!P.subset(old.createdByPrograms,actor.scope.programs))return 'Docente fuera del ámbito de programas.';
 if(!old&&actor.baseRole!=='ADMIN_GENERAL')return 'La creación CSV requiere administración general.';
 if(!old&&t.status==='INACTIVO')return 'Un alta CSV no puede iniciar inactiva.';
 if(old&&String(old.email||'').trim().toLowerCase()!==t.email.trim().toLowerCase())return 'La corrección del correo requiere su proceso autorizado.';
 const code=t.teacherCode.trim().toUpperCase();
 if(code&&all.some(doc=>doc.id!==t.moodleUser&&String(doc.data().teacherCode||'').trim().toUpperCase()===code))return 'El ID docente ya está en uso.';
 if(old?.status==='INACTIVO'&&['teacherCode','fullName','paymentType','category','phone','location','notes'].some(k=>String(old[k]||'')!==String(t[k]||'')))return 'Un docente inactivo no admite cambios ordinarios.';
 return '';
}
function checkReference(value,targets,field='',depth=0){
 P.assert(depth<=20,'Referencia demasiado profunda.','failed-precondition');if(value==null||value==='')return;
 if(['teacherId','teacherMoodleUser','specialTeacherMoodleUser','teacherIds','docenteId','teacherMoodleUsers'].includes(field)){
  const values=Array.isArray(value)?value:[value];P.assert(values.every(v=>typeof v==='string'),'Referencia docente ambigua.','failed-precondition');
  P.assert(!values.some(v=>targets.has(v.trim().toLowerCase())),'El docente tiene referencias conservadas.','failed-precondition');return;
 }
 if(Array.isArray(value)){for(const item of value)checkReference(item,targets,'',depth+1);return;}
 if(typeof value!=='object'||value instanceof Date||Buffer.isBuffer(value))return;
 if(typeof value.path==='string'&&typeof value.isEqual==='function'){
  const [coll,id]=value.path.split('/');P.assert(coll!=='docentes'||!targets.has(String(id).toLowerCase()),'El docente tiene referencia directa.','failed-precondition');return;}
 if(value.entity==='docentes'||value.collection==='docentes')P.assert(typeof value.entityId==='string'&&!targets.has(value.entityId.trim().toLowerCase()),'Referencia docente ambigua o vinculada.','failed-precondition');
 for(const [name,item] of Object.entries(value))checkReference(item,targets,name,depth+1);
}
async function verifyReferences(tx,db,rows,all){
 const targets=new Set(rows.filter(row=>{const old=all.find(d=>d.id===row.teacher.moodleUser)?.data();return old&&old.status!==row.teacher.status&&row.teacher.status==='INACTIVO';}).map(row=>row.teacher.moodleUser));
 if(!targets.size)return;
 P.assert((await db.listCollections()).every(c=>C.ROOTS.has(c.id)),'Inventario con colección no clasificada.','failed-precondition');
 await C.validateTemplateLots(tx,db,'docentes');const exports=await C.validateExportReceipts(tx,db);
 await C.validateCategoryReceipts(tx,db);await C.validateTemplateReceipts(tx,db);await C.validateProgramReceipts(tx,db);
 await C.validateNomenclatureBatches(tx,db);await C.validateCategoryBatches(tx,db);await C.validateSubjectBatches(tx,db);await C.validateGroupBatches(tx,db);await C.validateTeacherBatches(tx,db);
 let assignments=[];
 for(const name of C.SCAN){const docs=(await scanTransaction(tx,db.collection(name))).docs;if(name==='asignaciones')assignments=docs;
  for(const doc of docs){P.assert((await doc.ref.listCollections()).length===0,'Subcolección no clasificada.','failed-precondition');
   if(name==='docentes'&&targets.has(doc.id))continue;
   if(name==='asignaciones'||name==='recuperacion_asignaciones'){
    const data=name==='asignaciones'?doc.data():doc.data()?.snapshot;
    P.assert(data&&typeof data.teacherMoodleUser==='string'&&data.teacherMoodleUser.trim(),'Asignación con docente ambiguo.','failed-precondition');}
   checkReference(doc.data(),targets);
  }}
 C.validateExportLinks(assignments,exports);
}
function createTeacherBatch(db,{nowMillis=Date.now}={}){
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
   P.assert(validBatch(record,ref.id),'Lote inválido o con docentes duplicados.','invalid-argument');
   return guardedWrite(db,async(tx,fence)=>{
    P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');const {actor}=await actorFor(tx,db,uid,record.rows);
    const previous=await tx.get(ref);if(previous.exists){P.assert(validBatch(previous.data(),ref.id)&&previous.data().fingerprint===record.fingerprint,'Folio de lote reutilizado.','already-exists');return view(previous.data());}
    await verifyContext(tx,db,record.rows,actor);const all=(await scanTransaction(tx,db.collection('docentes'))).docs;
    for(const row of record.rows){const error=conflict(row,all,actor);P.assert(!error,`Fila ${row.rowNumber}: ${error}`,'failed-precondition');}
    await verifyReferences(tx,db,record.rows,all);tx.create(ref,record);return view(record);
   });
  }
  return guardedWrite(db,async(tx,fence)=>{
   P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');const snap=await tx.get(ref),d=snap.data();
   P.assert(snap.exists&&validBatch(d,ref.id)&&d.actorId===uid,'Lote no clasificable.','failed-precondition');
   const {profile,actor}=await actorFor(tx,db,uid,d.rows);if(['COMPLETADO','DETENIDO'].includes(d.state))return view(d);
   const row=d.rows[d.next];let reason='',users=new Map();
   try{users=await verifyContext(tx,db,[row],actor);}catch(cause){if(cause?.code!=='failed-precondition')throw cause;reason=cause.message;}
   const all=(await scanTransaction(tx,db.collection('docentes'))).docs;reason=reason||conflict(row,all,actor);
   if(!reason)try{await verifyReferences(tx,db,[row],all);}catch(cause){if(cause?.code!=='failed-precondition')throw cause;reason=cause.message;}
   const previousTime=Date.parse(row.expectedUpdatedAt||''),at=new Date(Math.max(nowMillis(),Number.isFinite(previousTime)?previousTime+1:0)).toISOString();
   if(reason){const next={...d,state:'DETENIDO',failure:{index:d.next,message:reason},updatedAt:at};tx.set(ref,next);return view(next);}
   const t=row.teacher,old=all.find(doc=>doc.id===t.moodleUser)?.data(),numbers=all.map(doc=>/^DOC-(\d+)$/i.exec(String(doc.data().teacherCode||''))?.[1]).filter(Boolean).map(Number).filter(Number.isSafeInteger);
   const reserved=new Set(d.rows.map(item=>item.teacher.teacherCode.trim().toUpperCase()).filter(Boolean));
   let nextCode=(numbers.length?Math.max(...numbers):0)+1;
   while(reserved.has(`DOC-${String(nextCode).padStart(4,'0')}`))nextCode++;
   const teacherCode=t.teacherCode.trim()||old?.teacherCode||`DOC-${String(nextCode).padStart(4,'0')}`;
   const coordinatorIds=[...t.coordinatorIds].sort(),coordinatorNames=[...new Set(coordinatorIds.map(id=>users.get(id).name.trim()))].sort();
   P.assert(profile.assignedPrograms===undefined||Array.isArray(profile.assignedPrograms)&&profile.assignedPrograms.every(v=>typeof v==='string'),
    'Procedencia institucional ambigua.','failed-precondition');
   const programs=[...new Set(coordinatorIds.length?coordinatorIds.flatMap(id=>users.get(id).assignedPrograms):profile.assignedPrograms??[])].sort();
   const fullName=t.fullName.trim().replace(/\s+/g,' ').toUpperCase(),count=d.next+1;
   const next={...d,next:count,results:[...d.results,{index:d.next,teacherId:t.moodleUser}],state:count===d.rows.length?'COMPLETADO':'EJECUTANDO',updatedAt:at};
   const teacher={...old,teacherCode,fullName,normalizedName:norm(fullName),moodleUser:t.moodleUser,normalizedMoodleUser:t.moodleUser,status:t.status,
    lifecycleStatus:old?.lifecycleStatus??'VIGENTE',origin:old?.origin??'CSV',email:old?.email??t.email.trim().toLowerCase(),paymentType:t.paymentType,
    category:t.category,phone:t.phone,location:t.location,notes:t.notes.trim(),createdBy:old?.createdBy??uid,createdByName:old?.createdByName??profile.name,
    createdByRole:old?.createdByRole??profile.role??actor.baseRole,createdByPrograms:old?.createdByPrograms??programs,
    assignedCoordinatorIds:coordinatorIds,assignedCoordinatorNames:coordinatorNames,
    validatedBy:t.status==='VALIDADO'&&old?.status!=='VALIDADO'?uid:old?.validatedBy??'',validatedAt:t.status==='VALIDADO'&&old?.status!=='VALIDADO'?at:old?.validatedAt??'',
    inactivatedBy:t.status==='INACTIVO'&&old?.status!=='INACTIVO'?uid:old?.inactivatedBy??'',inactivatedAt:t.status==='INACTIVO'&&old?.status!=='INACTIVO'?at:old?.inactivatedAt??'',
    importId:old?.importId??`docentes-${nowMillis()}`,createdAt:old?.createdAt??at,updatedAt:at,deletedAt:old?.deletedAt??'',deletedBy:old?.deletedBy??''};
   tx.set(db.doc('docentes/'+t.moodleUser),teacher);tx.set(ref,next);
   tx.create(db.doc('bitacora/docente_csv_'+hash([uid,batchId,d.next])),{module:'Docentes',action:'DOCENTE_CSV_GUARDADO',actorId:uid,user:profile.name,
    entity:'docentes',entityId:t.moodleUser,createdAt:at,batchId,rowNumber:row.rowNumber,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR'});
   return view(next);
  });
 };
}
module.exports={createTeacherBatch,validBatch,collection};
