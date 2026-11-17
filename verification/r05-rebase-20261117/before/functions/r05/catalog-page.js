'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {readControl}=require('../cycles/retirement-fence');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,128}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const kinds={nomenclaturas:{collection:'nomenclaturas_programas',module:'nomenclaturas',sort:'abbreviation',statuses:['ACTIVA','INACTIVA']},
 categorias:{collection:'moodle_categorias',module:'moodle',sort:'programCode',statuses:['Activo','Inactivo']},
 plantillas:{collection:'moodle_plantillas',module:'moodle',sort:'templateCourse',statuses:['Activo','Inactivo']}};
function createCatalogPage(db,{documentId=()=>require('firebase-admin/firestore').FieldPath.documentId()}={}){
 return async(auth,input={})=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid);
  P.assert(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>['kind','program','status','prefix','size','cursor'].includes(k))
    &&Object.hasOwn(kinds,input.kind),'Catálogo o filtro desconocido.','invalid-argument');
  const config=kinds[input.kind],{program,status,cursor}=input,size=input.size??25,prefix=String(input.prefix??'').trim().toUpperCase();
  P.assert(Number.isInteger(size)&&size>=1&&size<=100&&(input.prefix===undefined||typeof input.prefix==='string')&&prefix.length<=128&&!/[\u0000-\u001f]/.test(prefix),
   'Paginación inválida.','invalid-argument');
  P.assert(program===undefined||typeof program==='string'&&/^[A-Z0-9._-]{1,128}$/.test(program),'Programa inválido.','invalid-argument');
  P.assert(status===undefined||config.statuses.includes(status),'Estado inválido.','invalid-argument');
  return db.runTransaction(async tx=>{
   const control=(await readControl(tx,db)).value;if(control?.source==='laboratory')P.assert(['OPEN','FINISHED'].includes(control.state),'Vista en mantenimiento.','failed-precondition');
   const profile=(await tx.get(db.doc('usuarios/'+uid))).data(),grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
   const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null,actor=P.effective(profile,grant,{mapping});
   P.assert(actor.active&&['VIEW','EDIT'].includes(actor.permissions[config.module])
    &&(input.kind==='nomenclaturas'||['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)),'Sin consulta vigente de catálogo.');
   const global=actor.baseRole==='ADMIN_GENERAL'||(input.kind==='nomenclaturas'&&['COORDINACION_ACADEMICA','ALTA_DOCENTES'].includes(actor.baseRole))||actor.scope.programs.includes('*');
   const scope=[...new Set(actor.scope.programs)].sort();if(program&&!global)P.assert(scope.includes(program),'Programa fuera del ámbito vigente.');
   let collection=db.collection(config.collection),version=null;
   if(input.kind==='plantillas'){
    const pointer=await tx.get(db.doc('configuracion/moodle_catalogo_plantillas'));
    if(pointer.exists){version=key(pointer.data()?.catalogoActivoVersionId);const lot=await tx.get(db.doc('moodle_catalogos_plantillas/'+version));
     P.assert(lot.exists&&lot.data()?.state==='ACTIVO'&&lot.data()?.lotId===version,'Catálogo activo no clasificable.','failed-precondition');
     collection=lot.ref.collection('filas');}
   }
   const filterHash=hash({uid,kind:input.kind,version,role:actor.baseRole,scope:global?['*']:scope,program:program??null,status:status??null,prefix});
   if(cursor)P.assert(cursor&&typeof cursor==='object'&&!Array.isArray(cursor)&&Object.keys(cursor).every(k=>['id','value','filterHash'].includes(k))
    &&typeof cursor.id==='string'&&cursor.id.length>0&&cursor.id.length<=128&&!cursor.id.includes('/')
    &&typeof cursor.value==='string'&&cursor.value.length>0&&cursor.value.length<=240&&cursor.filterHash===filterHash,
    'El cursor no corresponde al filtro o ámbito vigente.','invalid-argument');
   const partitions=program?[[program]]:global?[null]:Array.from({length:Math.ceil(scope.length/30)},(_,i)=>scope.slice(i*30,i*30+30));
   const pages=[];let total=0;
   for(const part of partitions){
    let base=collection;
    if(part)base=part.length===1?base.where('programCode','==',part[0]):base.where('programCode','in',part);
    if(status)base=base.where('status','==',status);
    if(prefix)base=base.where(config.sort,'>=',prefix).where(config.sort,'<=',prefix+'\uf8ff');
    const ordered=base.orderBy(config.sort,'asc').orderBy(documentId(),'asc');
    const count=(await tx.get(base.count())).data().count,orderedCount=(await tx.get(ordered.count())).data().count;
    P.assert(count===orderedCount,'Hay registros sin clave clasificable; no se muestra una página incompleta.','failed-precondition');total+=count;
    const page=await tx.get((cursor?ordered.startAfter(cursor.value,cursor.id):ordered).limit(size+1));
    P.assert(page.docs.every(row=>typeof row.data()[config.sort]==='string'&&row.data()[config.sort].trim()),'Hay un registro sin clave clasificable.','failed-precondition');pages.push(...page.docs);
   }
   pages.sort((a,b)=>Buffer.compare(Buffer.from(a.data()[config.sort],'utf8'),Buffer.from(b.data()[config.sort],'utf8'))||Buffer.compare(Buffer.from(a.id,'utf8'),Buffer.from(b.id,'utf8')));
   const selected=pages.slice(0,size),last=selected.at(-1),next=pages.length>size&&last?{id:last.id,value:last.data()[config.sort],filterHash}:null;
   return {rows:selected.map(row=>({...row.data(),id:row.id})),total,next};
  });
 };
}
module.exports={createCatalogPage};
