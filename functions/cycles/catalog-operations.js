'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {scanTransaction}=require('../shared/transaction-scan');
const {guardedWrite,retired,catalogsReady}=require('./retirement-fence');
const copyRecords=require('../r04/copy-records');

const TARGETS={grupos:'grupos',asignaturas:'asignaturas',docentes:'docentes'};
// Closed-world integrity inventory. Unknown collections remain blocking.
const ROOTS=new Set(('ciclos ciclo_control ciclos_retirados grupos programas nomenclaturas_programas asignaturas docentes asignaciones configuracion ligas_meet solicitudes_sistemas solicitudes_compartidas solicitudes_baja_r04 recuperacion_asignaciones retiros_moodle_r04 bajas_captura_r04 operaciones_r03 intenciones_r03 claves_asignacion_r03 eventos_r03 operaciones_r04 r04_control operaciones_ciclo eventos_ciclo bitacora usuarios roles_personalizados delegaciones asignaciones_roles revisiones_roles previews_permisos mapeos_permisos eventos_seguridad avisos_seguridad bajas_usuarios bajas_correo bloqueos_identidad operaciones_baja eventos_baja intentos_baja demo_escenario agenda_operativa_equipo agenda_operativa_privada moodle_categorias moodle_plantillas notificaciones').split(' '));
// Actual security/service writers: lock and access-inheritance previews. These
// administrative records are preserved, just like role/delegation history;
// recognizing them never authorizes their deletion or academic cascades.
ROOTS.add('seguridad');
ROOTS.add('previews_herencia');
ROOTS.add('operaciones_seguridad');
for(const name of copyRecords.COLLECTIONS)ROOTS.add(name);
// R05's isolated Moodle lots contain only catalog metadata and template rows.
// Validate their complete shape before treating them as irrelevant to a group
// or teacher deletion; unknown schemas and children remain blocking.
ROOTS.add('moodle_catalogos_plantillas');
ROOTS.add('moodle_exportaciones_r05');
ROOTS.add('moodle_operaciones_categorias');
ROOTS.add('moodle_operaciones_plantillas');
ROOTS.add('operaciones_catalogos_r05');
ROOTS.add('importaciones_nomenclaturas_r05');
ROOTS.add('importaciones_categorias_r05');
ROOTS.add('importaciones_asignaturas_r05');
ROOTS.add('importaciones_grupos_r05');
ROOTS.add('importaciones_docentes_r05');
const LOT_FIELDS=new Set('schemaVersion lotId state fingerprint actorId actorName actorRole createdAt updatedAt rowCount stagedCount contentDigest errorCount baseVersion legacyFingerprint validatedPrograms result verifiedAt verifiedBy activatedAt activatedBy deactivatedAt deactivatedBy'.split(' '));
const TEMPLATE_FIELDS=new Set('templateCourse name modality programCode status catalogVersionId catalogState internalId createdBy createdByName createdByRole createdAt updatedAt'.split(' '));
async function validateTemplateLots(tx,db,kind){
  const lots=await scanTransaction(tx,db.collection('moodle_catalogos_plantillas'));
  for(const lot of lots.docs){
    const d=lot.data();
    P.assert(d.schemaVersion===1&&d.lotId===lot.id&&['PREPARANDO','CON_ERRORES','VERIFICADO','ACTIVO','INACTIVO'].includes(d.state)
      &&Object.keys(d).every(k=>LOT_FIELDS.has(k))&&Number.isSafeInteger(d.rowCount)&&d.rowCount>0&&d.rowCount<=10000
      &&Number.isSafeInteger(d.stagedCount)&&d.stagedCount>=0&&d.stagedCount<=d.rowCount
      &&Number.isSafeInteger(d.errorCount)&&d.errorCount>=0&&d.errorCount<=d.rowCount
      &&d.result&&Object.keys(d.result).every(k=>['state','lotId','rowCount','errorCount','rows'].includes(k))
      &&d.result.lotId===lot.id&&d.result.rowCount===d.rowCount&&d.result.errorCount===d.errorCount
      &&Array.isArray(d.validatedPrograms)&&d.validatedPrograms.every(p=>p&&Object.keys(p).every(k=>['code','valid','target'].includes(k))
        &&typeof p.code==='string'&&typeof p.valid==='boolean'&&(p.target===null||typeof p.target==='string'))
      &&Array.isArray(d.result.rows)&&d.result.rows.length===d.rowCount&&d.result.rows.every(r=>r&&
        Object.keys(r).every(k=>['rowNumber','templateCourse','errors'].includes(k))&&Number.isSafeInteger(r.rowNumber)
        &&typeof r.templateCourse==='string'&&Array.isArray(r.errors)&&r.errors.every(e=>typeof e==='string')),
      'Lote de plantillas con esquema no clasificado.','failed-precondition');
    const children=await lot.ref.listCollections();
    P.assert(children.every(c=>c.id==='filas'),'Lote de plantillas con subcolección no clasificada.','failed-precondition');
    const rows=await scanTransaction(tx,lot.ref.collection('filas'));
    for(const row of rows.docs){
      const t=row.data();
      P.assert(t.catalogVersionId===lot.id&&t.catalogState==='PREPARANDO'&&Object.keys(t).every(k=>TEMPLATE_FIELDS.has(k))
        &&['templateCourse','name','modality','programCode','status','internalId','createdBy','createdByName','createdByRole','createdAt','updatedAt']
          .every(k=>typeof t[k]==='string')&&['Activo','Inactivo'].includes(t.status),
      'Plantilla versionada con esquema no clasificado.','failed-precondition');
    }
    for(let i=0;i<rows.docs.length;i+=32){
      const descendants=await Promise.all(rows.docs.slice(i,i+32).map(row=>row.ref.listCollections()));
      P.assert(descendants.every(children=>children.length===0),
        'Plantilla versionada con subcolección no clasificada.','failed-precondition');
    }
    P.assert(rows.size===(d.state==='CON_ERRORES'?0:d.stagedCount)
      &&(['PREPARANDO','CON_ERRORES'].includes(d.state)||d.stagedCount===d.rowCount),
      'El lote de plantillas está incompleto.','failed-precondition');
    P.assert(kind!=='asignaturas'||rows.size===0,
      'La relación automática entre asignaturas y plantillas requiere revisión antes de una baja.','failed-precondition');
  }
}
const SCAN=('asignaciones solicitudes_sistemas solicitudes_compartidas solicitudes_baja_r04 recuperacion_asignaciones retiros_moodle_r04 bajas_captura_r04 ciclos ciclo_control ligas_meet notificaciones agenda_operativa_equipo grupos programas nomenclaturas_programas asignaturas docentes moodle_categorias moodle_plantillas intenciones_r03').split(' ');
const FIELD={
  grupos:new Set(['group','groupId','fullGroup','groupFullGroup','sourceGroup','destinationGroup','sharedGroups','specialGroups','groupIds','groupFullGroups','groups','groupCodeFull']),
  asignaturas:new Set(['subjectId','specialSubjectId','subjectIds','materiaId','asignaturaId']),
  docentes:new Set(['teacherId','teacherMoodleUser','specialTeacherMoodleUser','teacherIds','docenteId','teacherMoodleUsers']),
};
const key=v=>{P.assert(typeof v==='string'&&/^[a-zA-Z0-9_.-]{1,128}$/.test(v)&&!['.','..'].includes(v),'Identificador inválido.','invalid-argument');return v;};
const normalized=v=>String(v??'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');

async function validateCategoryReceipts(tx,db){
  const receipts=await scanTransaction(tx,db.collection('moodle_operaciones_categorias'));
  const fields=new Set('schemaVersion actorId operationId fingerprint action categoryId programs fields createdAt result'.split(' '));
  for(const doc of receipts.docs){
    const d=doc.data();
    P.assert(d.schemaVersion===1&&typeof d.actorId==='string'&&typeof d.operationId==='string'
      &&doc.id===hash([d.actorId,d.operationId])&&typeof d.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(d.fingerprint)
      &&['save','delete'].includes(d.action)&&typeof d.categoryId==='string'&&typeof d.createdAt==='string'
      &&Array.isArray(d.programs)&&d.programs.every(v=>typeof v==='string'&&v.length>0)
      &&Array.isArray(d.fields)&&d.fields.every(v=>['categoryNumber','programCode','programName','status'].includes(v))
      &&d.result?.state==='CONFIRMED'&&d.result.id===d.categoryId&&d.result.action===d.action
      &&Object.keys(d.result).every(k=>['state','id','action'].includes(k))&&Object.keys(d).every(k=>fields.has(k)),
    'Recibo de categoría con esquema no clasificado.','failed-precondition');
    P.assert((await doc.ref.listCollections()).length===0,'Recibo de categoría con subcolección no clasificada.','failed-precondition');
  }
}

async function validateTemplateReceipts(tx,db){
  const rows=(await scanTransaction(tx,db.collection('moodle_operaciones_plantillas'))).docs;
  const fields=new Set('schemaVersion actorId operationId fingerprint templateId programs fields createdAt result'.split(' '));
  for(const row of rows){const d=row.data();
    P.assert(d.schemaVersion===1&&typeof d.actorId==='string'&&typeof d.operationId==='string'&&row.id===hash([d.actorId,d.operationId])
      &&typeof d.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(d.fingerprint)&&typeof d.templateId==='string'
      &&Array.isArray(d.programs)&&d.programs.every(v=>typeof v==='string'&&v.length>0)
      &&Array.isArray(d.fields)&&d.fields.every(v=>['templateCourse','name','modality','programCode','status'].includes(v))
      &&typeof d.createdAt==='string'&&d.result?.state==='CONFIRMED'&&d.result.action==='save'&&d.result.id===d.templateId
      &&Object.keys(d.result).every(k=>['state','action','id'].includes(k))&&Object.keys(d).every(k=>fields.has(k)),
      'Recibo de plantilla no clasificado.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Recibo de plantilla con subcolección no clasificada.','failed-precondition');
  }
}

async function validateProgramReceipts(tx,db){
  const receipts=await scanTransaction(tx,db.collection('operaciones_catalogos_r05'));
  const fields=new Set('schemaVersion actorId operationId fingerprint action programs fields createdAt result'.split(' '));
  const changed=new Set('code name academicArea programType modality coordinator status abbreviation programCode programName planName planCode notes'.split(' '));
  for(const row of receipts.docs){const d=row.data();
    P.assert(d.schemaVersion===1&&typeof d.actorId==='string'&&typeof d.operationId==='string'&&row.id===hash([d.actorId,d.operationId])
      &&typeof d.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(d.fingerprint)&&['save','deleteNomenclature','deleteProgram'].includes(d.action)
      &&Array.isArray(d.programs)&&d.programs.length===1&&d.programs.every(v=>typeof v==='string'&&v.length>0)
      &&Array.isArray(d.fields)&&d.fields.every(v=>changed.has(v))&&typeof d.createdAt==='string'
      &&d.result?.state==='CONFIRMED'&&d.result.action===d.action&&d.result.programId===d.programs[0]
      &&(d.result.nomenclatureId===null||typeof d.result.nomenclatureId==='string')&&typeof d.result.created==='boolean'
      &&(d.result.programUpdatedAt===null||typeof d.result.programUpdatedAt==='string')
      &&(d.result.nomenclatureUpdatedAt===null||typeof d.result.nomenclatureUpdatedAt==='string')
      &&Object.keys(d.result).every(k=>['state','action','programId','nomenclatureId','created','programUpdatedAt','nomenclatureUpdatedAt'].includes(k))
      &&Object.keys(d).every(k=>fields.has(k)),'Recibo de catálogo no clasificado.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Recibo de catálogo con subcolección no clasificada.','failed-precondition');
  }
}

async function validateNomenclatureBatches(tx,db){
  const {validBatch}=require('../r05/nomenclature-batch');
  const rows=(await scanTransaction(tx,db.collection('importaciones_nomenclaturas_r05'))).docs;
  for(const row of rows){P.assert(validBatch(row.data(),row.id),'Lote de nomenclaturas no clasificado.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Lote con subcolección no clasificada.','failed-precondition');
    const d=row.data();for(const entry of d.results){const operationId=hash([d.actorId,d.batchId,entry.index]);
      const receipt=(await tx.get(db.doc('operaciones_catalogos_r05/'+hash([d.actorId,operationId])))).data();
      P.assert(receipt?.actorId===d.actorId&&receipt.operationId===operationId
        &&['state','action','programId','nomenclatureId','created','programUpdatedAt','nomenclatureUpdatedAt'].every(k=>receipt.result?.[k]===entry.result[k]),
        'El resultado del lote no coincide con su recibo.','failed-precondition');}}
}
async function validateCategoryBatches(tx,db){
  const {validBatch}=require('../r05/category-batch');
  const rows=(await scanTransaction(tx,db.collection('importaciones_categorias_r05'))).docs;
  for(const row of rows){P.assert(validBatch(row.data(),row.id),'Lote de categorías no clasificado.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Lote con subcolección no clasificada.','failed-precondition');
    const d=row.data();for(const entry of d.results){const operationId=hash([d.actorId,d.batchId,entry.index]);
      const receipt=(await tx.get(db.doc('moodle_operaciones_categorias/'+hash([d.actorId,operationId])))).data();
      P.assert(receipt?.actorId===d.actorId&&receipt.operationId===operationId
        &&['state','action','id'].every(k=>receipt.result?.[k]===entry.result[k]),
        'El resultado del lote no coincide con su recibo.','failed-precondition');}}
}
async function validateSubjectBatches(tx,db){
  const {validBatch}=require('../r05/subject-batch');
  const rows=(await scanTransaction(tx,db.collection('importaciones_asignaturas_r05'))).docs;
  for(const row of rows){P.assert(validBatch(row.data(),row.id),'Lote de asignaturas no clasificado.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Lote con subcolección no clasificada.','failed-precondition');
    const d=row.data();for(const result of d.results){const audit=(await tx.get(db.doc('bitacora/asignatura_csv_'+hash([d.actorId,d.batchId,result.index])))).data();
      P.assert(audit?.actorId===d.actorId&&audit.batchId===d.batchId&&audit.action==='ASIGNATURA_CSV_GUARDADA'
        &&audit.entity==='asignaturas'&&audit.entityId===result.subjectId&&audit.rowNumber===d.rows[result.index].rowNumber,
      'El resultado del lote no coincide con su bitácora.','failed-precondition');}}
}
async function validateGroupBatches(tx,db){
  const {validBatch}=require('../r05/group-batch');
  const rows=(await scanTransaction(tx,db.collection('importaciones_grupos_r05'))).docs;
  for(const row of rows){P.assert(validBatch(row.data(),row.id),'Lote de grupos no clasificado.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Lote con subcolección no clasificada.','failed-precondition');
    const d=row.data();for(const result of d.results){const audit=(await tx.get(db.doc('bitacora/grupo_csv_'+hash([d.actorId,d.batchId,result.index])))).data();
      P.assert(audit?.actorId===d.actorId&&audit.batchId===d.batchId&&audit.action==='GRUPO_CSV_GUARDADO'
        &&audit.entity==='grupos'&&audit.entityId===result.groupId&&audit.rowNumber===d.rows[result.index].rowNumber
        &&audit.cycle===d.rows[result.index].group.cycleCode,'El resultado del lote no coincide con su bitácora.','failed-precondition');}}
}
async function validateTeacherBatches(tx,db){
  const {validBatch}=require('../r05/teacher-batch');
  const rows=(await scanTransaction(tx,db.collection('importaciones_docentes_r05'))).docs;
  for(const row of rows){P.assert(validBatch(row.data(),row.id),'Lote de docentes no clasificado.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Lote con subcolección no clasificada.','failed-precondition');
    const d=row.data();for(const result of d.results){const audit=(await tx.get(db.doc('bitacora/docente_csv_'+hash([d.actorId,d.batchId,result.index])))).data();
      P.assert(audit?.actorId===d.actorId&&audit.batchId===d.batchId&&audit.action==='DOCENTE_CSV_GUARDADO'
        &&audit.entity==='docentes'&&audit.entityId===result.teacherId&&audit.rowNumber===d.rows[result.index].rowNumber,
      'El resultado del lote no coincide con su bitácora.','failed-precondition');}}
}

// These receipts have no embedded academic target: each assignment retains its
// own snapshot. Only recognize a closed schema, and verify the complete set of
// links before allowing an unrelated catalogue operation to proceed.
async function validateExportReceipts(tx,db){
  const docs=await scanTransaction(tx,db.collection('moodle_exportaciones_r05'));
  const allowed=new Set('schemaVersion operationId actorId cycle catalogVersionId fingerprint state rowCount stagedCount createdAt updatedAt completedAt cancelledAt'.split(' '));
  const entries=new Map();
  for(const snapshot of docs.docs){
    const d=snapshot.data();
    P.assert(d.schemaVersion===1&&typeof d.actorId==='string'&&/^[\w.-]{1,180}$/.test(d.actorId)
      &&typeof d.operationId==='string'&&/^[\w.-]{1,180}$/.test(d.operationId)
      &&snapshot.id===hash([d.actorId,d.operationId])&&['PREPARANDO','LISTO','CANCELADO'].includes(d.state)
      &&Object.keys(d).every(k=>allowed.has(k)),'Recibo de CSV con esquema no clasificado.','failed-precondition');
    P.assert((await snapshot.ref.listCollections()).length===0,'Recibo de CSV con subcolección no clasificada.','failed-precondition');
    if(d.state==='CANCELADO'&&d.cycle===undefined){
      P.assert(Object.keys(d).every(k=>['schemaVersion','actorId','operationId','state','cancelledAt'].includes(k))
        &&typeof d.cancelledAt==='string','Cancelación de CSV no verificable.','failed-precondition');
    }else{
      P.assert(typeof d.cycle==='string'&&d.cycle.length>0&&(d.catalogVersionId===null||typeof d.catalogVersionId==='string'&&d.catalogVersionId.length>0)
        &&typeof d.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(d.fingerprint)
        &&Number.isSafeInteger(d.rowCount)&&d.rowCount>0&&d.rowCount<=1000&&Number.isSafeInteger(d.stagedCount)
        &&d.stagedCount>=0&&d.stagedCount<=d.rowCount&&typeof d.createdAt==='string'
        &&(d.state!=='LISTO'||d.stagedCount===d.rowCount&&typeof d.completedAt==='string')
        &&(d.state!=='CANCELADO'||typeof d.cancelledAt==='string'),'Recibo de CSV incompleto o ambiguo.','failed-precondition');
    }
    P.assert(d.state!=='PREPARANDO','Hay una preparación de CSV sin resolver.','failed-precondition');
    entries.set(snapshot.id,{data:d,assignments:new Set()});
  }
  return entries;
}
function validateExportLinks(assignments,receipts){
  const fields=new Set('kind operationId actorId preparedAt templateId templateCourse name catalogVersionId catalogOrigin'.split(' '));
  for(const doc of assignments){
    const row=doc.data(),history=row.moodleTemplateHistory??[];
    P.assert(Array.isArray(history),'Historial Moodle no clasificable.','failed-precondition');
    const own=new Set();
    for(const h of history){
      P.assert(h&&Object.keys(h).every(k=>fields.has(k))&&h.kind==='CSV_PREPARADO'&&typeof h.actorId==='string'
        &&typeof h.operationId==='string'&&typeof h.preparedAt==='string'&&typeof h.templateId==='string'
        &&typeof h.templateCourse==='string'&&h.templateCourse&&typeof h.name==='string'&&h.name
        &&(h.catalogOrigin==='LEGADO'&&h.catalogVersionId===null||h.catalogOrigin==='LOTE'&&typeof h.catalogVersionId==='string'&&h.catalogVersionId),
      'Referencia histórica de plantilla no clasificable.','failed-precondition');
      const id=hash([h.actorId,h.operationId]),entry=receipts.get(id);
      P.assert(entry&&!own.has(id)&&entry.data.cycle===row.cycle&&entry.data.catalogVersionId===h.catalogVersionId,
        'Referencia de CSV sin recibo compatible.','failed-precondition');
      own.add(id);entry.assignments.add(doc.id);
    }
    const declared=row.moodleLoadedTemplate;
    if(declared!==undefined){
      P.assert(declared&&typeof declared==='object'&&!Array.isArray(declared)&&declared.declaredLocally===true
        &&typeof declared.declaredAt==='string'&&typeof declared.declaredBy==='string','Declaración Moodle no clasificable.','failed-precondition');
      if(declared.state==='SIN_REFERENCIA')P.assert(Object.keys(declared).every(k=>['state','reason','declaredAt','declaredBy','declaredLocally'].includes(k))
        &&typeof declared.reason==='string'&&declared.reason.trim().length>=8,'Declaración sin referencia no verificable.','failed-precondition');
      else{
        P.assert(declared.state==='DECLARADA'&&Object.keys(declared).every(k=>['state','refId','operationId','actorId','preparedAt','templateId','templateCourse','name','catalogVersionId','catalogOrigin','declaredAt','declaredBy','declaredLocally'].includes(k))
          &&typeof declared.refId==='string'&&receipts.get(declared.refId)?.data.state==='LISTO'
          &&history.some(h=>hash([h.actorId,h.operationId])===declared.refId
            &&['operationId','actorId','preparedAt','templateId','templateCourse','name','catalogVersionId','catalogOrigin'].every(k=>h[k]===declared[k])),
        'Declaración de CSV sin referencia compatible.','failed-precondition');
      }
    }
  }
  for(const {data,assignments:ids} of receipts.values())if(data.cycle!==undefined){
    P.assert(data.state==='LISTO'?ids.size===data.rowCount:ids.size<=data.stagedCount,
      'Las asignaciones asociadas al CSV no están completas.','failed-precondition');
  }
}

function checkLinks(row,target){
  function visit(value, field,depth){
    P.assert(depth<=20,'Referencia fuera del esquema verificable.','failed-precondition');
    if(value==null||value==='')return;
    if(typeof value==='object'&&typeof value.path==='string'&&typeof value.isEqual==='function'){
      P.assert(value.path!==target.path,'El registro tiene una referencia directa.','failed-precondition');return;
    }
    if(FIELD[target.kind].has(field)){
      for(const entry of Array.isArray(value)?value:[value]){
        P.assert(typeof entry==='string','Hay una referencia académica ambigua.','failed-precondition');
        P.assert(!target.keys.has(normalized(entry)),'El registro tiene referencias vigentes o conservadas.','failed-precondition');
      }
      return;
    }
    if(Array.isArray(value)){for(const entry of value)visit(entry,'',depth+1);return;}
    if(typeof value!=='object'||value instanceof Date||Buffer.isBuffer(value))return;
    if((value.entity===target.kind||value.collection===target.kind)&&value.entityId!==undefined)
      P.assert(typeof value.entityId==='string'&&!target.keys.has(normalized(value.entityId)),'Hay una referencia vinculada al registro.','failed-precondition');
    const requestType=value.requestType||value.type;
    if(value.createdEntityId!==undefined&&((target.kind==='grupos'&&requestType==='ALTA_GRUPO')||
      (target.kind==='docentes'&&requestType==='DOCENTE_NUEVO')))
      P.assert(typeof value.createdEntityId==='string'&&!target.keys.has(normalized(value.createdEntityId)),
        'Hay un efecto histórico vinculado al registro.','failed-precondition');
    if(value.business?.type==='ASIGNACION_ESPECIAL'&&typeof value.business.destination==='string'){
      const [group,subject]=value.business.destination.split('|');
      const ref=target.kind==='grupos'?group:target.kind==='asignaturas'?subject:null;
      P.assert(!ref||!target.keys.has(normalized(ref)),'Existe una intención vinculada al registro.','failed-precondition');
    }
    if(value.business?.type==='DOCENTE_NUEVO'&&target.kind==='docentes')
      P.assert(!target.keys.has(normalized(value.business.destination)),'Existe una intención vinculada al docente.','failed-precondition');
    for(const [k,v] of Object.entries(value))visit(v,k,depth+1);
  }
  visit(row,'',0);
}

function createCatalogOperations(db,{nowMillis=Date.now}={}){
  const importTeacherCsv=require('./teacher-csv').createTeacherCsv(db,{nowMillis});
  return async function command(caller,data){
    if(data?.action==='teacher.importCsv')return importTeacherCsv(caller,data);
    P.assert(caller?.uid,'Inicia sesión.','unauthenticated');
    const actorId=key(caller.uid),action=data?.action;
    P.assert(['delete','teacher.assignCoordinators'].includes(action),'Operación no admitida.','invalid-argument');
    const kind=action==='delete'?data.kind:'docentes';
    P.assert(Object.hasOwn(TARGETS,kind),'No existe una verificación suficiente para ese catálogo.','failed-precondition');
    P.assert(Array.isArray(data.items)&&data.items.length>0&&data.items.length<=40,'Indica de 1 a 40 registros.','invalid-argument');
    const ids=data.items.map(x=>key(x.id)),op=key(data.operationId);
    P.assert(new Set(ids).size===ids.length&&((kind!=='grupos'&&kind!=='asignaturas'||action!=='delete')?ids.length===1:true),'Lote inválido.','invalid-argument');
    const receipt=db.doc('r04_control/catalog-op-'+hash([actorId,op])),fingerprint=hash(data);
    return guardedWrite(db,async(tx,fence)=>{
      P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA: requiere control protegido verificado.','failed-precondition');
      const profile=(await tx.get(db.doc('usuarios/'+actorId))).data();
      const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
      const actor=P.effective(profile,grant,{nowMillis:nowMillis()});
      P.assert(actor.active&&actor.permissions[kind]==='EDIT','No tienes edición vigente.');
      const general=actor.baseRole==='ADMIN_GENERAL',aux=actor.baseRole==='ADMIN_OPERATIVO';
      const allowTeacher=actor.capabilities.includes('VALIDATE_TEACHERS');
      const within=(key,value)=>P.subset([value],actor.scope[key]);
      const authz=targets=>{
        if(kind==='grupos')P.assert((general||aux)&&targets.every(t=>within('cycles',t.cycleCode)&&within('programs',t.programAbbreviation)),'Grupo fuera del ámbito vigente.');
        if(kind==='asignaturas')P.assert((general||aux)&&within('programs','*'),'El catálogo de asignaturas requiere edición global.');
        if(kind==='docentes')for(const t of targets){
          if(action!=='delete')P.assert(allowTeacher&&(general||aux&&within('teachers',t.id)&&within('fields','*')
            && P.subset(t.createdByPrograms||[],actor.scope.programs)),'Docente fuera de la delegación de validación.');
          else P.assert(['COORDINACION_ACADEMICA','ALTA_DOCENTES'].includes(actor.baseRole)&&t.createdBy===actorId&&t.origin==='MANUAL'
            &&t.status==='PENDIENTE'&&t.lifecycleStatus==='NUEVO','Sólo se admite el retiro lógico de un alta manual propia, nueva y pendiente.');
        }
      };
      const prior=(await tx.get(receipt)).data();
      if(prior){authz(prior.authorization);P.assert(prior.fingerprint===fingerprint,'Identificador reutilizado con otros datos.','already-exists');return prior.result;}
      const snaps=await Promise.all(ids.map(id=>tx.get(db.doc(kind+'/'+id))));
      const records=snaps.map((s,i)=>{
        P.assert(s.exists&&!s.data().deletedAt,'El registro ya no está disponible.','not-found');
        const record=s.data();
        P.assert(typeof data.items[i].updatedAt==='string'&&data.items[i].updatedAt
          && data.items[i].updatedAt===record.updatedAt,'El registro cambió. Actualiza antes de confirmar.','aborted');
        return {...record,id:s.id};
      });
      authz(records);
      const at=new Date(nowMillis()).toISOString();
      let result={state:'CONFIRMED',count:records.length,releasedMoodleUser:false};
      if(action!=='delete'){
        P.assert(Array.isArray(data.coordinatorIds)&&data.coordinatorIds.length<=40,'Lista de coordinaciones inválida.','invalid-argument');
        const coordinators=[...new Set(data.coordinatorIds.map(key))].sort();
        const profiles=await Promise.all(coordinators.map(id=>tx.get(db.doc('usuarios/'+id))));
        const names=new Set();
        for(const s of profiles){
          const p=s.data();
          P.assert(P.effective(p).active&&p.baseRole==='COORDINACION_ACADEMICA'&&p.authUid===s.id&&typeof p.name==='string'
            &&Array.isArray(p.assignedPrograms)&&p.assignedPrograms.every(k=>typeof k==='string'&&within('programs',k)),
          'Coordinación no vigente o fuera del ámbito.','failed-precondition');
          names.add(p.name);
        }
        const details=data.details||{};
        P.assert(details&&typeof details==='object'&&!Array.isArray(details)&&Object.entries(details).every(([k,v])=>
          ['teacherCode','fullName','normalizedName','paymentType','category','phone','location','notes'].includes(k)&&typeof v==='string'&&v.length<=1000),
          'Campos de edición docente inválidos.','invalid-argument');
        if(Object.keys(details).length){
          const control=(await tx.get(db.doc('ciclo_control/operativo'))).data();
          P.assert(control?.state==='READY'&&control.status==='Captura'&&within('cycles',control.code)
            &&!await retired(tx,db,{cycle:control.code,cycleId:control.cycleId})&&['PENDIENTE','VALIDADO'].includes(records[0].status),
          'La edición ordinaria requiere Captura vigente.','failed-precondition');
        }
        tx.update(snaps[0].ref,{...details,assignedCoordinatorIds:coordinators,assignedCoordinatorNames:[...names].sort(),
          updatedAt:at,updatedBy:actorId});
      }else{
        if(kind!=='asignaturas'){
          const control=(await tx.get(db.doc('ciclo_control/operativo'))).data();
          P.assert(control?.state==='READY'&&control.status==='Captura'&&within('cycles',control.code)
            && !await retired(tx,db,{cycle:control.code,cycleId:control.cycleId})
            &&(kind!=='grupos'||records.every(t=>t.cycleCode===control.code&&normalized(t.fullGroup).replace(/[^A-Z0-9]+/g,'_')===t.id)),
          'La baja requiere el ciclo vigente en Captura.','failed-precondition');
        }
        const roots=await db.listCollections();
        P.assert(roots.every(c=>ROOTS.has(c.id)),'El inventario contiene una colección no clasificada.','failed-precondition');
        await validateTemplateLots(tx,db,kind);
        const exportReceipts=await validateExportReceipts(tx,db);
        await validateCategoryReceipts(tx,db);
        await validateTemplateReceipts(tx,db);
        await validateProgramReceipts(tx,db);
        await validateNomenclatureBatches(tx,db);
        await validateCategoryBatches(tx,db);
        await validateSubjectBatches(tx,db);
        await validateGroupBatches(tx,db);
        await validateTeacherBatches(tx,db);
        for(const c of copyRecords.COLLECTIONS){
          const control=await scanTransaction(tx,db.collection(c));
          P.assert(control.docs.every(s=>copyRecords.supported(c,s.id,s.data())),'Control de copias con esquema desconocido.','failed-precondition');
        }
        const dataByCollection=await Promise.all(SCAN.map(async c=>{
          const q=await scanTransaction(tx,db.collection(c));
          return [c,q.docs];
        }));
        const scanned=dataByCollection.flatMap(([,rows])=>rows);
        validateExportLinks(dataByCollection.find(([name])=>name==='asignaciones')[1],exportReceipts);
        // No application writer may create academic subcollections. If a legacy child exists, stop.
        const children=await Promise.all(scanned.map(s=>s.ref.listCollections()));
        P.assert(children.every(x=>!x.length),'Hay subcolecciones sin clasificación.','failed-precondition');
        const selected=new Set(snaps.map(s=>s.ref.path));
        for(const r of records){
          const names=kind==='grupos'?[r.id,r.fullGroup]:kind==='asignaturas'?[r.id,r.subjectId]:[r.id,r.moodleUser,r.normalizedMoodleUser];
          P.assert(names.every(v=>typeof v==='string'&&v.trim())&&names.slice(1).every(v=>kind==='grupos'||normalized(v)===normalized(r.id)),
            'La identidad del registro es ambigua.','failed-precondition');
          const target={kind,keys:new Set(names.map(normalized)),path:kind+'/'+r.id};
          for(const s of scanned)if(!selected.has(s.ref.path))checkLinks(s.data(),target);
        }
        if(kind==='docentes')tx.update(snaps[0].ref,{deletedAt:at,deletedBy:actorId,updatedAt:at,updatedBy:actorId});
        else for(const s of snaps)tx.delete(s.ref);
      }
      const before=records.map(t=>({id:t.id,status:t.status||null,updatedAt:t.updatedAt}));
      tx.create(db.doc('bitacora/catalog_'+receipt.id),{module:kind==='grupos'?'Grupos':kind==='docentes'?'Docentes':'Asignaturas',
        action:action==='delete'?(kind==='docentes'?'DOCENTE_RETIRO_LOGICO':'BAJA_CATALOGO_VERIFICADA'):'DOCENTE_COORDINACION_ASIGNADA',actorId,user:profile.name||actorId,
        source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR',createdAt:at,operationId:op,
        description:(action==='delete'?'Baja verificada: ':'Coordinaciones actualizadas: ')+ids.join(', '),before});
      const authorization=records.map(r=>({id:r.id,cycleCode:r.cycleCode||null,programAbbreviation:r.programAbbreviation||null,
        status:r.status||null,origin:r.origin||null,lifecycleStatus:r.lifecycleStatus||null,createdBy:r.createdBy||null,createdByPrograms:r.createdByPrograms||[]}));
      tx.create(receipt,{kind:'CATALOG_OP',fingerprint,authorization,result,at});
      return result;
    });
  };
}
module.exports={createCatalogOperations,ROOTS,SCAN,validateTemplateLots,validateExportReceipts,validateExportLinks,validateCategoryReceipts,validateTemplateReceipts,validateProgramReceipts,validateNomenclatureBatches,validateCategoryBatches,validateSubjectBatches,validateGroupBatches,validateTeacherBatches};
