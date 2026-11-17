'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {readControl}=require('../cycles/retirement-fence');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,128}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};

// Independent server-paged group read. It never returns a partial scope: each
// authorized partition participates in the count and in the merged page.
function createGroupPage(db,{documentId=()=>require('firebase-admin/firestore').FieldPath.documentId()}={}){
 return async(auth,input={})=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid);
  P.assert(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>['cycle','program','status','prefix','size','cursor'].includes(k)),
   'Filtro desconocido.','invalid-argument');
  const {cycle,program,status,cursor}=input,size=input.size??25,prefix=String(input.prefix??'').trim().replace(/\s+/g,' ').toUpperCase();
  P.assert(Number.isInteger(size)&&size>=1&&size<=100&&(input.prefix===undefined||typeof input.prefix==='string')&&prefix.length<=150&&!/[\u0000-\u001f]/.test(prefix),'Paginación inválida.','invalid-argument');
  P.assert(cycle===undefined||typeof cycle==='string'&&/^\d{2}-\d$/.test(cycle),'Ciclo inválido.','invalid-argument');
  P.assert(program===undefined||typeof program==='string'&&/^[A-Z0-9._-]{1,128}$/.test(program),'Programa inválido.','invalid-argument');
  P.assert(status===undefined||['Activo','Inactivo'].includes(status),'Estado inválido.','invalid-argument');
  return db.runTransaction(async tx=>{
   const control=(await readControl(tx,db)).value;
   if(control?.source==='laboratory')P.assert(['OPEN','FINISHED'].includes(control.state),'Vista en mantenimiento.','failed-precondition');
   const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
   const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
   const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
   const actor=P.effective(profile,grant,{mapping});
   P.assert(actor.active&&['VIEW','EDIT'].includes(actor.permissions.grupos),'Sin consulta vigente de grupos.');
   const global=['ADMIN_GENERAL','COORDINACION_ACADEMICA','ALTA_DOCENTES'].includes(actor.baseRole)||actor.scope.programs.includes('*');
   const scope=[...new Set(actor.scope.programs)].sort();
   if(program&&!global)P.assert(scope.includes(program),'Programa fuera del ámbito vigente.');
   const filterHash=hash({uid,role:actor.baseRole,scope:global?['*']:scope,cycle:cycle??null,program:program??null,status:status??null,prefix});
   if(cursor)P.assert(cursor&&typeof cursor==='object'&&!Array.isArray(cursor)&&Object.keys(cursor).every(k=>['id','fullGroup','filterHash'].includes(k))
    &&typeof cursor.id==='string'&&cursor.id.length>0&&cursor.id.length<=128&&!cursor.id.includes('/')
    &&typeof cursor.fullGroup==='string'&&cursor.fullGroup.length>0&&cursor.fullGroup.length<=240&&cursor.filterHash===filterHash,
    'El cursor no corresponde al filtro o ámbito vigente.','invalid-argument');
   const partitions=program?[[program]]:global?[null]:Array.from({length:Math.ceil(scope.length/30)},(_,i)=>scope.slice(i*30,i*30+30));
   const pages=[];let total=0;
   for(const part of partitions){
    let base=db.collection('grupos');
    if(part)base=part.length===1?base.where('programAbbreviation','==',part[0]):base.where('programAbbreviation','in',part);
    if(cycle)base=base.where('cycleCode','==',cycle);
    if(status)base=base.where('status','==',status);
    if(prefix)base=base.where('fullGroup','>=',prefix).where('fullGroup','<=',prefix+'\uf8ff');
    const ordered=base.orderBy('fullGroup','asc').orderBy(documentId(),'asc');
    const allCount=(await tx.get(base.count())).data().count,orderedCount=(await tx.get(ordered.count())).data().count;
    P.assert(allCount===orderedCount,'Hay grupos sin nombre clasificable; no se muestra una página incompleta.','failed-precondition');total+=allCount;
    const page=await tx.get((cursor?ordered.startAfter(cursor.fullGroup,cursor.id):ordered).limit(size+1));
    P.assert(page.docs.every(row=>typeof row.data().fullGroup==='string'&&row.data().fullGroup.trim()),'Hay un grupo sin nombre clasificable.','failed-precondition');
    pages.push(...page.docs);
   }
   pages.sort((a,b)=>Buffer.compare(Buffer.from(a.data().fullGroup,'utf8'),Buffer.from(b.data().fullGroup,'utf8'))
    ||Buffer.compare(Buffer.from(a.id,'utf8'),Buffer.from(b.id,'utf8')));
   const selected=pages.slice(0,size),last=selected.at(-1),next=pages.length>size&&last?{id:last.id,fullGroup:last.data().fullGroup,filterHash}:null;
   return {rows:selected.map(row=>({...row.data(),id:row.id})),total,next};
  });
 };
}
module.exports={createGroupPage};
