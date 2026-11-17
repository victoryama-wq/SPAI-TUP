'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite,catalogsReady}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const C=require('../cycles/catalog-operations');
const {rowResult,validatePrograms}=require('./template-catalog');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,180}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const normal=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase().replace(/[\s-]+/g,'_');
const comparable=x=>normal(x).replace(/^\d+_+/, '').replace(/^(?:AX|PSIC|[A-Z]{2,12})\d{2,4}[_:]+/, '').replace(/[^A-Z0-9]+/g,'').replace(/CURSOPADRE$/,'').replace(/^ANATOMIAYFISIOLOGIAHUMANAI$/,'ANATOMIAYFISIOLOGIAI');
const initialCode=x=>/^([A-Z]{2,12}\d{1,4})(?=$|[^A-Z0-9])/.exec(normal(x))?.[1]||'';

function explicitReference(value,target,field='',depth=0){
  P.assert(depth<=20,'Referencia de plantilla demasiado profunda.','failed-precondition');
  if(value==null||value==='')return;
  if(['templateId','templateCourse','templateName','plantillaId','plantilla'].includes(field)){
    const values=Array.isArray(value)?value:[value];P.assert(values.every(v=>typeof v==='string'),'Referencia de plantilla ambigua.','failed-precondition');
    P.assert(!values.some(v=>target.has(normal(v))),'La plantilla tiene referencias conservadas.','failed-precondition');return;
  }
  if(Array.isArray(value)){for(const v of value)explicitReference(v,target,'',depth+1);return;}
  if(typeof value!=='object'||value instanceof Date||Buffer.isBuffer(value))return;
  if(typeof value.path==='string'&&typeof value.isEqual==='function'){
    const [collection,id]=value.path.split('/');
    P.assert(collection!=='moodle_plantillas'||!target.has(normal(id)),'La plantilla tiene una referencia directa.','failed-precondition');return;
  }
  if(value.entity==='moodle_plantillas'||value.collection==='moodle_plantillas'){
    P.assert(typeof value.entityId==='string'&&!target.has(normal(value.entityId)),'Referencia de plantilla ambigua o vinculada.','failed-precondition');
  }
  for(const [name,item] of Object.entries(value))explicitReference(item,target,name,depth+1);
}
function dynamicReference(assignment,programs,keys){
  P.assert(assignment&&typeof assignment==='object'&&typeof assignment.program==='string'&&assignment.program.trim()
    &&typeof assignment.subjectName==='string'&&assignment.subjectName.trim()&&typeof assignment.group==='string',
    'Asignación sin datos suficientes para verificar plantillas.','failed-precondition');
  // Generic templates can be selected by mode, subject, or explicitly in the
  // browser. Until the automatic classifier is shared, they conservatively
  // remain blocked in the presence of any assignment.
  P.assert(!programs.has(''),'Una asignación puede utilizar la plantilla genérica; requiere revisión.','failed-precondition');
  const group=assignment.group.trim();let groupProgram='';
  if(group){const m=group.toUpperCase().match(/^\S+\s+([A-ZÑ-]+)\s+\S+/);P.assert(m,'Grupo ambiguo al verificar plantillas.','failed-precondition');groupProgram=m[1];}
  else P.assert(['CURSO_ESPECIAL','PROPEDEUTICO'].includes(assignment.assignmentType),'Grupo ausente al verificar plantillas.','failed-precondition');
  const subject=normal(assignment.subjectName);
  const subjectCode=initialCode(subject), subjectComparable=comparable(subject);
  const abbreviated=subjectCode.startsWith('PSIC')?`PSIC${subjectCode.slice(4).slice(-2)}`:'';
  const special=new Set(['CURSO_DEMO_ENF','CURSO_DEMO_NUT','CURSO_DEMO_ESCOLARIZADO']);
  const shared={TALLERDECOMUNICACIONORALYESCRITA:'PSIC03',ANTROPOLOGIASOCIAL:'PSIC04'};
  const couldMatch=[...keys].some(k=>{
    const code=initialCode(k),match=comparable(k);
    return special.has(k)||(shared[subjectComparable]&&code===shared[subjectComparable])
      ||(subjectComparable&&match===subjectComparable)||(subjectCode&&code&&(subjectCode===code||abbreviated===code||subjectCode.startsWith(code)));
  });
  P.assert(assignment.sharedPrograms===undefined||Array.isArray(assignment.sharedPrograms)&&assignment.sharedPrograms.every(v=>typeof v==='string'),
    'Programas compartidos ambiguos al verificar plantillas.','failed-precondition');
  P.assert(!programs.has(normal(assignment.program))&&(!groupProgram||!programs.has(normal(groupProgram)))
    &&!(assignment.sharedPrograms||[]).some(v=>programs.has(normal(v)))&&!couldMatch,'Una asignación puede utilizar la plantilla.','failed-precondition');
}

function createTemplateOperations(db,{nowMillis=Date.now}={}){
 return async(auth,input)=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid),operationId=key(input?.operationId);
  P.assert(input?.action==='save'&&Object.keys(input).every(k=>['action','operationId','id','expectedUpdatedAt','templateCourse','name','modality','programCode','status'].includes(k)),
    'Operación no admitida.','invalid-argument');
  const requestedId=input.id?key(input.id):null,parsed=rowResult(input,0);
  P.assert(parsed.errors.length===0,parsed.errors.join(' '),'invalid-argument');
  const payload={templateCourse:parsed.templateCourse,name:parsed.name,modality:parsed.modality,programCode:parsed.programCode,status:parsed.status};
  const fingerprint=hash({requestedId,expectedUpdatedAt:input.expectedUpdatedAt??null,payload});
  const receipt=db.doc('moodle_operaciones_plantillas/'+hash([uid,operationId]));
  return guardedWrite(db,async(tx,fence)=>{
   P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
   const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
   const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
   const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
   const actor=P.effective(profile,grant,{mapping,nowMillis:nowMillis()});
   P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.moodle==='EDIT','Sin edición vigente de Moodle.');
   P.requireCapability(actor,'MANAGE_MOODLE_TEMPLATES');
   P.assert(typeof profile?.name==='string'&&profile.name.trim(),'Identidad institucional incompleta.','failed-precondition');
   const previous=(await tx.get(receipt)).data();
   if(previous){P.assert(previous.fingerprint===fingerprint,'Identificador reutilizado.','already-exists');
    P.assert(P.subset(previous.programs,actor.scope.programs)&&P.subset(previous.fields,actor.scope.fields),'Ámbito revocado.');return previous.result;}
   const pointer=await tx.get(db.doc('configuracion/moodle_catalogo_plantillas'));
   P.assert(!pointer.exists,'El catálogo ya se administra por versiones; prepara un reemplazo.','failed-precondition');
   const all=(await scanTransaction(tx,db.collection('moodle_plantillas'))).docs;
   for(const row of all){const d=row.data();P.assert(typeof d.templateCourse==='string'&&d.templateCourse.trim()
     &&typeof d.programCode==='string'&&typeof d.name==='string'&&typeof d.modality==='string'&&['Activo','Inactivo'].includes(d.status),
     'Plantilla heredada ambigua.','failed-precondition');}
   const current=requestedId?all.find(row=>row.id===requestedId):null;
   if(requestedId)P.assert(current,'Plantilla no disponible.','not-found');
   const old=current?.data();
   if(old)P.assert(typeof input.expectedUpdatedAt==='string'&&old.updatedAt===input.expectedUpdatedAt,'La plantilla cambió.','aborted');
   else P.assert(input.expectedUpdatedAt===undefined||input.expectedUpdatedAt===null,'La plantilla cambió.','aborted');
   P.assert(!all.some(row=>row.id!==requestedId&&normal(row.data().templateCourse)===normal(payload.templateCourse)),
    'El nombre corto ya existe.','already-exists');
   const programs=[...new Set([old?.programCode,payload.programCode].filter(v=>typeof v==='string').map(v=>v.trim().toUpperCase()||'*'))];
   P.assert(P.subset(programs,actor.scope.programs),'Programa fuera de ámbito.');
   if(payload.programCode){const resolved=await validatePrograms(tx,db,[payload.programCode]);
    P.assert(resolved.length===1&&resolved[0].valid,'Programa inexistente o ambiguo.','failed-precondition');}
   const changed=old?Object.keys(payload).filter(k=>payload[k]!==old[k]):[];
   if(actor.baseRole==='ADMIN_OPERATIVO'&&old)P.assert(P.subset(changed,actor.scope.fields),'Campos fuera de ámbito.');
   if(old&&changed.length){
    const roots=await db.listCollections();P.assert(roots.every(c=>C.ROOTS.has(c.id)),'Inventario con colección no clasificada.','failed-precondition');
    await C.validateTemplateLots(tx,db,'grupos');const exports=await C.validateExportReceipts(tx,db);
    await C.validateCategoryReceipts(tx,db);await C.validateProgramReceipts(tx,db);await C.validateNomenclatureBatches(tx,db);await C.validateCategoryBatches(tx,db);await C.validateSubjectBatches(tx,db);await C.validateGroupBatches(tx,db);await C.validateTeacherBatches(tx,db);await C.validateTemplateReceipts(tx,db);
    const targets=new Set([requestedId,old.templateCourse,old.name,payload.templateCourse,payload.name].map(normal));
    const relevantPrograms=new Set([old.programCode,payload.programCode].map(normal));let assignments=[];
    for(const collection of C.SCAN){const rows=(await scanTransaction(tx,db.collection(collection))).docs;
     if(collection==='asignaciones')assignments=rows;
     for(const row of rows){P.assert((await row.ref.listCollections()).length===0,'Subcolección no clasificada.','failed-precondition');
      if(row.ref.path===current.ref.path)continue;
      if(collection==='asignaciones')dynamicReference(row.data(),relevantPrograms,targets);
      if(collection==='recuperacion_asignaciones')dynamicReference(row.data()?.snapshot,relevantPrograms,targets);
      explicitReference(row.data(),targets);
     }
    }
    C.validateExportLinks(assignments,exports);
   }
   const before=old?Date.parse(old.updatedAt):NaN;P.assert(!old||Number.isFinite(before),'Versión de plantilla ambigua.','failed-precondition');
   const at=new Date(Math.max(nowMillis(),Number.isFinite(before)?before+1:0)).toISOString();
   const numbers=all.flatMap(row=>[row.id,row.data().internalId]).map(value=>typeof value==='string'?/^TPL(\d+)$/i.exec(value)?.[1]:undefined)
    .filter(Boolean).map(Number).filter(Number.isSafeInteger);
   const id=requestedId||`TPL${String((numbers.length?Math.max(...numbers):0)+1).padStart(4,'0')}`;
   P.assert(!all.some(row=>row.id===id)||!!old,'Identificador de plantilla ocupado.','already-exists');
   const next={...old,...payload,internalId:old?.internalId||id,createdBy:old?.createdBy||uid,createdByName:old?.createdByName||profile.name,
    createdByRole:old?.createdByRole||profile.role||profile.baseRole,createdAt:old?.createdAt||at,updatedAt:at};
   const result={state:'CONFIRMED',id,action:'save'};tx.set(db.doc('moodle_plantillas/'+key(id)),next);
   tx.create(db.doc('bitacora/plantilla_'+hash([uid,operationId])),{module:'Moodle',action:'PLANTILLA_GUARDADA',actorId:uid,user:profile.name,
    entity:'moodle_plantillas',entityId:id,createdAt:at,operationId,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR',previous:old||null,next});
   tx.create(receipt,{schemaVersion:1,actorId:uid,operationId,fingerprint,templateId:id,programs,fields:changed,createdAt:at,result});
   return result;
  });
 };
}
module.exports={createTemplateOperations};
