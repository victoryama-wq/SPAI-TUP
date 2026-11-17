'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedRead,guardedWrite,readControl,catalogsReady}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const C=require('../cycles/catalog-operations');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key=value=>{P.assert(typeof value==='string'&&/^[\w.-]{1,180}$/.test(value)&&!['.','..'].includes(value),'Identificador inválido.','invalid-argument');return value;};
const code=value=>{P.assert(typeof value==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(value),'Código inválido.','invalid-argument');return value.toUpperCase();};
const string=(value,max,required=true)=>{P.assert(typeof value==='string'&&value.length<=max&&(!required||value.trim())&&!/[\u0000-\u001f]/.test(value),'Campo de catálogo inválido.','invalid-argument');return value.trim().replace(/\s+/g,' ');};
const fields=(value,allowed)=>P.assert(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k)),'Campo no admitido.','invalid-argument');
const norm=value=>value.normalize('NFKC').trim().toUpperCase();

// Inspect the actual structured references, including historical snapshots.
// Unknown types in a reference field are not interpreted as absence.
function assertUnreferenced(value,targets,field='',depth=0){
  P.assert(depth<=20,'Referencia demasiado profunda.','failed-precondition');
  if(value==null||value==='')return;
  const names=new Set(['program','programCode','programAbbreviation','abbreviation','sourceProgram','destinationProgram','sharedPrograms','programs','assignedPrograms','programIds','programId','nomenclatureId','nomenclatureCode']);
  const groups=new Set(['group','fullGroup','sourceGroup','destinationGroup','sharedGroups','groups','groupFullGroup','groupFullGroups']);
  if(names.has(field)||groups.has(field)){
    const values=Array.isArray(value)?value:[value];
    P.assert(values.every(v=>typeof v==='string'),'Referencia de programa ambigua.','failed-precondition');
    for(const item of values){const text=norm(item);if(!text)continue;
      if(names.has(field))P.assert(!targets.has(text),'El catálogo tiene referencias conservadas.','failed-precondition');
      else {const parts=text.split(/\s+/);P.assert(parts.length>=3,'Grupo con referencia ambigua.','failed-precondition');
        P.assert(!targets.has(parts[1]),'El catálogo tiene referencias de grupo.','failed-precondition');}
    }return;
  }
  if(Array.isArray(value)){for(const item of value)assertUnreferenced(item,targets,'',depth+1);return;}
  if(typeof value!=='object'||value instanceof Date||Buffer.isBuffer(value))return;
  if(typeof value.path==='string'&&typeof value.isEqual==='function'){
    const [collection,id]=value.path.split('/');
    P.assert(!['programas','nomenclaturas_programas'].includes(collection)||!targets.has(norm(id||'')),
      'El catálogo tiene una referencia directa.','failed-precondition');return;
  }
  if(['programas','nomenclaturas_programas'].includes(value.entity)||['programas','nomenclaturas_programas'].includes(value.collection)){
    P.assert(typeof value.entityId==='string'&&value.entityId.trim(),'Referencia de catálogo ambigua.','failed-precondition');
    P.assert(!targets.has(norm(value.entityId)),'El catálogo tiene referencias conservadas.','failed-precondition');
  }
  for(const [name,item] of Object.entries(value))assertUnreferenced(item,targets,name,depth+1);
}

function requireAssignmentAnchor(row){
  P.assert(row&&typeof row==='object'&&!Array.isArray(row)&&typeof row.program==='string'&&row.program.trim()
    &&typeof row.group==='string','Asignación con programa o grupo ambiguo.','failed-precondition');
  if(!row.group.trim())P.assert(['CURSO_ESPECIAL','PROPEDEUTICO'].includes(row.assignmentType),
    'Asignación sin grupo clasificable.','failed-precondition');
}

async function checkInventory(tx,db,targets,exclude){
  const roots=await db.listCollections();
  P.assert(roots.every(c=>C.ROOTS.has(c.id)),'Inventario con colección no clasificada.','failed-precondition');
  await C.validateTemplateLots(tx,db,'grupos');
  const exports=await C.validateExportReceipts(tx,db);await C.validateCategoryReceipts(tx,db);await C.validateTemplateReceipts(tx,db);await C.validateProgramReceipts(tx,db);await C.validateNomenclatureBatches(tx,db);await C.validateCategoryBatches(tx,db);await C.validateSubjectBatches(tx,db);await C.validateGroupBatches(tx,db);await C.validateTeacherBatches(tx,db);
  let assignments=[];
  const collections=[...new Set([...C.SCAN,'usuarios','delegaciones','roles_personalizados','asignaciones_roles','revisiones_roles'])];
  for(const name of collections){
    const rows=(await scanTransaction(tx,db.collection(name))).docs;
    if(name==='asignaciones')assignments=rows;
    for(const row of rows){
      P.assert((await row.ref.listCollections()).length===0,'Subcolección no clasificada.','failed-precondition');
      if(exclude.has(`${name}/${row.id}`))continue;
      if(name==='asignaciones')requireAssignmentAnchor(row.data());
      if(name==='recuperacion_asignaciones')requireAssignmentAnchor(row.data()?.snapshot);
      if(name==='grupos')P.assert(typeof row.data().fullGroup==='string'&&row.data().fullGroup.trim()
        ||typeof row.data().programAbbreviation==='string'&&row.data().programAbbreviation.trim(),
        'Grupo sin programa clasificable.','failed-precondition');
      assertUnreferenced(row.data(),targets);
    }
  }
  C.validateExportLinks(assignments,exports);
  const lots=(await scanTransaction(tx,db.collection('moodle_catalogos_plantillas'))).docs;
  for(const lot of lots){
    const rows=(await scanTransaction(tx,lot.ref.collection('filas'))).docs;
    for(const row of rows)assertUnreferenced(row.data(),targets);
  }
}

function createProgramOperations(db,{nowMillis=Date.now}={}){
 return async(auth,input)=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');
  const uid=key(auth.uid),operationId=key(input?.operationId),action=input?.action;
  P.assert(['save','validate','deleteNomenclature','deleteProgram'].includes(action),'Operación no admitida.','invalid-argument');
  fields(input,['action','operationId','program','nomenclature','programId','nomenclatureId','expectedProgram','expectedNomenclature']);
  let program,nomenclature;
  if(['save','validate'].includes(action)){
    fields(input.program,['code','name','academicArea','programType','modality','coordinator','status']);
    fields(input.nomenclature,['abbreviation','programCode','programName','planName','planCode','status','notes']);
    program={code:code(input.program.code),name:string(input.program.name,240),academicArea:string(input.program.academicArea,240),
      programType:string(input.program.programType,100),modality:string(input.program.modality,100),coordinator:string(input.program.coordinator,240,false),status:input.program.status};
    nomenclature={abbreviation:code(input.nomenclature.abbreviation),programCode:code(input.nomenclature.programCode),programName:string(input.nomenclature.programName,240),
      planName:string(input.nomenclature.planName,240),planCode:code(input.nomenclature.planCode),status:input.nomenclature.status,notes:string(input.nomenclature.notes,1000,false)};
    P.assert(program.code===nomenclature.programCode&&program.name===nomenclature.programName&&['Activo','Inactivo'].includes(program.status)
      &&['Licenciatura','Maestría','Doctorado','Especialidad','Posgrado'].includes(program.programType)
      &&['ACTIVA','INACTIVA'].includes(nomenclature.status)&&!(program.status==='Inactivo'&&nomenclature.status==='ACTIVA'),
      'Programa o nomenclatura inconsistentes.','invalid-argument');
  }
  const programId=program?program.code:(input.programId?code(input.programId):null);
  const nomenclatureId=input.nomenclatureId?key(input.nomenclatureId):null;
  P.assert(action!=='deleteProgram'||programId,'Identifica el programa.','invalid-argument');
  P.assert(action!=='deleteNomenclature'||nomenclatureId,'Identifica la nomenclatura.','invalid-argument');
  const fingerprint=hash({action,program,nomenclature,programId,nomenclatureId,expectedProgram:input.expectedProgram??null,expectedNomenclature:input.expectedNomenclature??null});
  const receiptRef=db.doc('operaciones_catalogos_r05/'+hash([uid,operationId]));
  return (action==='validate'?guardedRead:guardedWrite)(db,async(tx,fence)=>{
    if(action==='validate')fence=(await readControl(tx,db)).value;
    P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
    const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
    const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
    const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
    const actor=P.effective(profile,grant,{mapping,nowMillis:nowMillis()});
    P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.nomenclaturas==='EDIT','Sin edición vigente de nomenclaturas.');
    P.assert(typeof profile?.name==='string'&&profile.name.trim(),'Identidad institucional incompleta.','failed-precondition');
    const previous=action==='validate'?null:(await tx.get(receiptRef)).data();
    if(previous){P.assert(previous.fingerprint===fingerprint,'Identificador reutilizado.','already-exists');
      P.assert(P.subset(previous.programs,actor.scope.programs)&&P.subset(previous.fields,actor.scope.fields),'Ámbito revocado.');return previous.result;}
    const all=(await scanTransaction(tx,db.collection('nomenclaturas_programas'))).docs;
    for(const row of all){const d=row.data();P.assert(typeof d.abbreviation==='string'&&d.abbreviation.trim()&&typeof d.programCode==='string'&&d.programCode.trim(),'Nomenclatura ambigua.','failed-precondition');}
    let alias=nomenclatureId?all.find(row=>row.id===nomenclatureId):null;
    if(nomenclatureId)P.assert(alias,'Nomenclatura no disponible.','not-found');
    if(!nomenclatureId&&nomenclature){const matches=all.filter(row=>norm(row.data().abbreviation)===nomenclature.abbreviation);
      P.assert(matches.length<=1,'Abreviatura ambigua.','failed-precondition');alias=matches[0]||null;}
    if(nomenclature)P.assert(!all.some(row=>row.id!==alias?.id&&norm(row.data().abbreviation)===nomenclature.abbreviation),'Abreviatura duplicada.','already-exists');
    const oldAlias=alias?.data(),actualProgram=programId||code(oldAlias.programCode),programRef=db.doc('programas/'+actualProgram);
    const programs=(await scanTransaction(tx,db.collection('programas'))).docs;
    for(const row of programs)P.assert(typeof row.data().code==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(row.data().code),
      'Programa con código ambiguo.','failed-precondition');
    const matches=programs.filter(row=>norm(row.data().code)===actualProgram);
    P.assert(matches.length<=1&&(!matches.length||matches[0].id===actualProgram),'Programa duplicado o con identidad ambigua.','failed-precondition');
    const oldProgram=(await tx.get(programRef)).data();
    if(action==='deleteProgram')P.assert(oldProgram,'Programa no disponible.','not-found');
    if(oldAlias)P.assert(input.expectedNomenclature&&oldAlias.updatedAt===input.expectedNomenclature,'La nomenclatura cambió.','aborted');
    else P.assert(!input.expectedNomenclature,'La nomenclatura cambió.','aborted');
    if(oldProgram)P.assert(input.expectedProgram&&oldProgram.updatedAt===input.expectedProgram,'El programa cambió.','aborted');
    else P.assert(!input.expectedProgram,'El programa cambió.','aborted');
    if(oldAlias&&program)P.assert(code(oldAlias.programCode)===program.code,'Cambiar el programa de una nomenclatura requiere revisión.','failed-precondition');
    P.assert(P.subset([actualProgram],actor.scope.programs),'Programa fuera de ámbito.');
    const programChanges=program&&oldProgram?Object.keys(program).filter(k=>program[k]!==oldProgram[k]):[];
    const aliasChanges=nomenclature&&oldAlias?Object.keys(nomenclature).filter(k=>nomenclature[k]!==oldAlias[k]):[];
    const changed=[...new Set([...programChanges,...aliasChanges])];
    if(actor.baseRole==='ADMIN_OPERATIVO'&&(oldProgram||oldAlias))P.assert(P.subset(changed,actor.scope.fields),'Campos fuera de ámbito.');
    if(action==='deleteProgram')P.assert(!all.some(row=>code(row.data().programCode)===actualProgram),'El programa conserva nomenclaturas.','failed-precondition');
    if((oldProgram&&programChanges.length)||(oldAlias&&aliasChanges.length)||action.startsWith('delete')){
      const targets=new Set([actualProgram,oldAlias?.abbreviation,nomenclature?.abbreviation,nomenclatureId].filter(Boolean).map(norm));
      await checkInventory(tx,db,targets,new Set([`programas/${actualProgram}`,...(alias?[`nomenclaturas_programas/${alias.id}`]:[])]));
    }
    if(action==='validate')return {state:'VALIDATED'};
    const previousTimes=[oldProgram?.updatedAt,oldAlias?.updatedAt].filter(Boolean).map(Date.parse);
    P.assert(previousTimes.every(Number.isFinite),'Versión de catálogo ambigua.','failed-precondition');
    const at=new Date(Math.max(nowMillis(),...previousTimes.map(n=>n+1))).toISOString();
    const target=alias?.ref||(nomenclature?db.collection('nomenclaturas_programas').doc():null);
    const result={state:'CONFIRMED',action,programId:actualProgram,nomenclatureId:target?.id||null,created:!!nomenclature&&!alias,
      programUpdatedAt:action==='deleteProgram'?null:action==='deleteNomenclature'?(oldProgram?.updatedAt||null):at,
      nomenclatureUpdatedAt:action==='save'?at:null};
    if(action==='deleteNomenclature')tx.delete(alias.ref);
    else if(action==='deleteProgram')tx.delete(programRef);
    else {
      tx.set(programRef,{...oldProgram,...program,createdAt:oldProgram?.createdAt||at,updatedAt:at});
      tx.set(target,{...oldAlias,...nomenclature,usageCount:oldAlias?.usageCount??0,createdAt:oldAlias?.createdAt||at,updatedAt:at});
    }
    tx.create(db.doc('bitacora/catalogo_'+hash([uid,operationId])),{module:'Nomenclaturas',action:'CATALOGO_VERIFICADO',actorId:uid,user:profile.name,
      entity:action==='deleteProgram'?'programas':'nomenclaturas_programas',entityId:target?.id||actualProgram,createdAt:at,operationId,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR',
      previous:{program:oldProgram||null,nomenclature:oldAlias||null},next:action.startsWith('delete')?null:{program,nomenclature}});
    tx.create(receiptRef,{schemaVersion:1,actorId:uid,operationId,fingerprint,action,programs:[actualProgram],fields:changed,createdAt:at,result});
    return result;
  });
 };
}
module.exports={createProgramOperations,assertUnreferenced};
