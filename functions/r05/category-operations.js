'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite,guardedRead,readControl,catalogsReady}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const {ROOTS,SCAN,validateTemplateLots,validateExportReceipts,validateExportLinks,validateCategoryReceipts,validateTemplateReceipts,validateProgramReceipts,validateNomenclatureBatches,validateCategoryBatches,validateSubjectBatches,validateGroupBatches,validateTeacherBatches}=require('../cycles/catalog-operations');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,180}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const program=x=>{P.assert(typeof x==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(x),'Programa inválido.','invalid-argument');return x.toUpperCase();};
const alias=x=>x==='PROPEDEUTICOS_SALUD'?'PROPEDEUTICOS_FCS':x;
const clean=(value,max)=>{P.assert(typeof value==='string'&&value.trim()&&value.length<=max,'Campo de categoría inválido.','invalid-argument');return value.trim().replace(/\s+/g,' ');};
const idFor=(number,code)=>key(`${number}-${code}`.trim().replace(/\s+/g,'-').toLowerCase());

function assertUnreferenced(row,targets){
  P.assert(row&&typeof row==='object'&&!Array.isArray(row)&&typeof row.program==='string'&&row.program.trim()
    &&typeof row.group==='string','Asignación con referencia de categoría ambigua.','failed-precondition');
  const p=alias(row.program.trim().toUpperCase()),group=row.group.trim().toUpperCase();
  let groupProgram='';
  if(group){const match=group.match(/^\S+\s+([A-ZÑ-]+)\s+\S+/);P.assert(match,'Grupo con referencia de categoría ambigua.','failed-precondition');groupProgram=alias(match[1]);}
  else P.assert(['CURSO_ESPECIAL','PROPEDEUTICO'].includes(row.assignmentType),'Grupo ausente: referencia de categoría ambigua.','failed-precondition');
  // ING is also selected from subject and nomenclature text. Until that
  // classifier is shared with the server, any assignment conservatively blocks.
  P.assert(!targets.has('ING')&&!targets.has(p)&&(!groupProgram||!targets.has(groupProgram)),
    'La categoría puede ser utilizada por una asignación vigente o conservada.','failed-precondition');
}
function assertNoExplicitReference(value,category,field='',depth=0){
  P.assert(depth<=20,'Referencia de categoría demasiado profunda.','failed-precondition');
  if(value==null||value==='')return;
  const fields=['categoryId','moodleCategoryId','moodleCategoryNumber','categoryNumber','categoriaMoodle','categoriaId'];
  if(fields.includes(field)){
    const values=Array.isArray(value)?value:[value];
    P.assert(values.every(x=>typeof x==='string'),'Referencia de categoría ambigua.','failed-precondition');
    P.assert(!values.some(x=>x.trim()===category.id||x.trim()===category.categoryNumber.trim()),
      'La categoría tiene referencias conservadas.','failed-precondition');return;
  }
  if(Array.isArray(value)){for(const item of value)assertNoExplicitReference(item,category,'',depth+1);return;}
  if(typeof value!=='object'||value instanceof Date||Buffer.isBuffer(value))return;
  if(typeof value.path==='string'&&typeof value.isEqual==='function'){
    P.assert(value.path!==`moodle_categorias/${category.id}`,'La categoría tiene una referencia directa.','failed-precondition');return;
  }
  if((value.entity==='moodle_categorias'||value.collection==='moodle_categorias')&&value.entityId!==undefined)
    P.assert(typeof value.entityId==='string'&&value.entityId!==category.id,'La categoría tiene referencias conservadas.','failed-precondition');
  for(const [k,v] of Object.entries(value))assertNoExplicitReference(v,category,k,depth+1);
}

function createCategoryOperations(db,{nowMillis=Date.now}={}){
  return async(auth,input)=>{
    P.assert(auth?.uid,'Inicia sesión.','unauthenticated');
    const uid=key(auth.uid),operationId=key(input?.operationId),action=input?.action;
    P.assert(['save','delete','validate'].includes(action),'Operación no admitida.','invalid-argument');
    P.assert(Object.keys(input||{}).every(k=>['action','operationId','id','expectedUpdatedAt','categoryNumber','programCode','programName','status'].includes(k)),
      'Campo no admitido.','invalid-argument');
    const requestedId=input.id?key(input.id):null;
    if(action==='delete')P.assert(requestedId&&Object.keys(input).every(k=>['action','operationId','id','expectedUpdatedAt'].includes(k)),
      'Identifica la categoría que se retirará.','invalid-argument');
    let payload;
    if(action!=='delete'){
      const categoryNumber=clean(input.categoryNumber,128),programCode=program(input.programCode),programName=clean(input.programName,240);
      P.assert(!categoryNumber.includes('/')&&!/[\u0000-\u001f]/.test(categoryNumber)&&['Activo','Inactivo'].includes(input.status),
        'Categoría o estado inválido.','invalid-argument');
      payload={categoryNumber,programCode,programName,status:input.status};idFor(categoryNumber,programCode);
    }
    const fingerprint=hash({action,requestedId,expectedUpdatedAt:input.expectedUpdatedAt??null,payload:payload??null});
    const receiptRef=db.doc('moodle_operaciones_categorias/'+hash([uid,operationId]));
    const run=action==='validate'?guardedRead:guardedWrite;
    return run(db,async(tx,fence)=>{
      if(action==='validate')fence=(await readControl(tx,db)).value;
      P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');
      const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
      const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
      const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
      const actor=P.effective(profile,grant,{mapping,nowMillis:nowMillis()});
      P.assert(actor.active&&actor.permissions.moodle==='EDIT'&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole),'Sin edición vigente de Moodle.');
      P.requireCapability(actor,'MANAGE_MOODLE_TEMPLATES');
      P.assert(typeof profile?.name==='string'&&profile.name.trim(),'Identidad institucional incompleta.','failed-precondition');
      const previous=action==='validate'?null:(await tx.get(receiptRef)).data();
      if(previous){
        P.assert(previous.fingerprint===fingerprint,'Identificador reutilizado con otra petición.','already-exists');
        P.assert(P.subset(previous.programs,actor.scope.programs)
          &&(actor.baseRole!=='ADMIN_OPERATIVO'||P.subset(previous.fields,actor.scope.fields)), 'Ámbito revocado.');
        return previous.result;
      }
      const all=await scanTransaction(tx,db.collection('moodle_categorias'));
      for(const s of all.docs){const d=s.data();P.assert(typeof d.categoryNumber==='string'&&d.categoryNumber.trim()
        &&typeof d.programCode==='string'&&d.programCode.trim()&&typeof d.programName==='string'
        &&['Activo','Inactivo'].includes(d.status),'Categoría existente ambigua.','failed-precondition');}
      let ref=requestedId?db.doc('moodle_categorias/'+requestedId):null;
      let current=requestedId?all.docs.find(s=>s.id===requestedId):null;
      if(requestedId)P.assert(current,'La categoría ya no está disponible.','not-found');
      if(!requestedId&&payload){
        const matches=all.docs.filter(s=>s.data().categoryNumber.trim()===payload.categoryNumber
          &&s.data().programCode.trim().toUpperCase()===payload.programCode);
        P.assert(matches.length<=1,'Categoría duplicada o ambigua.','failed-precondition');
        current=matches[0]||null;ref=current?.ref||db.doc('moodle_categorias/'+idFor(payload.categoryNumber,payload.programCode));
        P.assert(current||!all.docs.some(s=>s.id===ref.id),'El identificador de categoría colisiona.','already-exists');
      }
      const old=current?.data();
      if(old)P.assert(typeof input.expectedUpdatedAt==='string'&&input.expectedUpdatedAt&&old.updatedAt===input.expectedUpdatedAt,
        'La categoría cambió. Actualiza antes de confirmar.','aborted');
      else P.assert(input.expectedUpdatedAt===undefined||input.expectedUpdatedAt===null,'La categoría ya no corresponde a la vista.','aborted');
      const oldProgram=old?program(old.programCode.trim()):null;
      const programs=[...new Set([oldProgram,payload?.programCode].filter(Boolean))];
      P.assert(P.subset(programs,actor.scope.programs),'Programa fuera de ámbito.');
      if(payload){
        const target=alias(payload.programCode);
        if(!['PROPEDEUTICOS_TUP','PROPEDEUTICOS_FCS'].includes(target)){
          const direct=(await tx.get(db.doc('programas/'+key(target)))).data();
          const aliases=await scanTransaction(tx,db.collection('nomenclaturas_programas').where('abbreviation','==',target));
          const candidates=new Set(aliases.docs.filter(s=>s.data().status==='ACTIVA').map(s=>program(s.data().programCode)));
          if(direct)candidates.add(target);
          P.assert(candidates.size===1,'Programa inexistente o nomenclatura ambigua.','failed-precondition');
          const resolved=[...candidates][0],record=resolved===target?direct:(await tx.get(db.doc('programas/'+key(resolved)))).data();
          P.assert(record?.status==='Activo'&&typeof record.code==='string'&&record.code.toUpperCase()===resolved,
            'Programa no vigente.','failed-precondition');
        }
        const duplicates=all.docs.filter(s=>s.id!==ref.id&&alias(s.data().programCode.trim().toUpperCase())===target);
        P.assert(!duplicates.length,'Ya existe una categoría para este programa; su selección sería ambigua.','failed-precondition');
      }
      const changed=action==='delete'?[]
        :old?Object.keys(payload).filter(field=>payload[field]!==old[field]):[];
      if(actor.baseRole==='ADMIN_OPERATIVO'&&old&&action!=='delete')P.assert(P.subset(changed,actor.scope.fields),'Campos fuera de ámbito.');
      if(old&&(action==='delete'||changed.length)){
        const targets=new Set([oldProgram,payload?.programCode].filter(Boolean).map(alias));
        const roots=await db.listCollections();
        P.assert(roots.every(c=>ROOTS.has(c.id)),'El inventario contiene una colección no clasificada.','failed-precondition');
        await validateTemplateLots(tx,db,'grupos');
        const exports=await validateExportReceipts(tx,db);await validateCategoryReceipts(tx,db);await validateTemplateReceipts(tx,db);await validateProgramReceipts(tx,db);await validateNomenclatureBatches(tx,db);await validateCategoryBatches(tx,db);await validateSubjectBatches(tx,db);await validateGroupBatches(tx,db);await validateTeacherBatches(tx,db);
        const scanned=[];let assignments=[];
        for(const collection of SCAN){
          const rows=(await scanTransaction(tx,db.collection(collection))).docs;
          if(collection==='asignaciones')assignments=rows;
          for(const s of rows){
            P.assert((await s.ref.listCollections()).length===0,'Hay subcolecciones sin clasificación.','failed-precondition');
            if(collection==='asignaciones')assertUnreferenced(s.data(),targets);
            if(collection==='recuperacion_asignaciones')assertUnreferenced(s.data()?.snapshot,targets);
            if(collection!=='moodle_categorias')scanned.push(s);
          }
        }
        validateExportLinks(assignments,exports);
        for(const s of scanned)assertNoExplicitReference(s.data(),{id:ref.id,categoryNumber:old.categoryNumber});
      }
      if(action==='validate')return {state:'VALIDATED',id:ref.id};
      // The public revision is a timestamp; keep it strictly increasing even
      // when two writes execute in the same millisecond.
      const prior=old?Date.parse(old.updatedAt):NaN;
      P.assert(!old||Number.isFinite(prior),'La versión de la categoría es ambigua.','failed-precondition');
      const at=new Date(Math.max(nowMillis(),Number.isFinite(prior)?prior+1:0)).toISOString();
      const next=payload?{...payload,createdBy:old?.createdBy||uid,createdByName:old?.createdByName||profile.name,
        createdByRole:old?.createdByRole||profile.role||profile.baseRole,createdAt:old?.createdAt||at,updatedAt:at}:null;
      const result={state:'CONFIRMED',id:ref.id,action};
      if(action==='delete')tx.delete(ref);else tx.set(ref,next);
      tx.create(db.doc('bitacora/categoria_'+hash([uid,operationId])),{module:'Moodle',action:action==='delete'?'CATEGORIA_BAJA_VERIFICADA':'CATEGORIA_GUARDADA',
        actorId:uid,user:profile.name,entity:'moodle_categorias',entityId:ref.id,createdAt:at,operationId,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR',
        previous:old||null,next,description:`Categoría Moodle ${action==='delete'?'retirada':'guardada'}: ${ref.id}.`});
      tx.create(receiptRef,{schemaVersion:1,actorId:uid,operationId,fingerprint,action,categoryId:ref.id,programs,fields:changed,createdAt:at,result});
      return result;
    });
  };
}
module.exports={createCategoryOperations};
