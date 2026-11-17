'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {readControl}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,128}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const norm=x=>String(x??'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ');
const iso=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString()===x;
const compare=(a,b)=>Buffer.compare(Buffer.from(a.data().fullName,'utf8'),Buffer.from(b.data().fullName,'utf8'))||Buffer.compare(Buffer.from(a.id,'utf8'),Buffer.from(b.id,'utf8'));
function createTeacherPage(db){
 return async(auth,input={})=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid);
  P.assert(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>['status','search','from','to','size','cursor'].includes(k)),
   'Filtro desconocido.','invalid-argument');
  const {status,cursor,from,to}=input,size=input.size??25;
  P.assert(Number.isInteger(size)&&size>=1&&size<=100&&(input.search===undefined||typeof input.search==='string'&&input.search.length<=150),
   'Paginación inválida.','invalid-argument');
  P.assert(status===undefined||['PENDIENTE','VALIDADO','INACTIVO'].includes(status),'Estado inválido.','invalid-argument');
  P.assert((from===undefined||iso(from))&&(to===undefined||iso(to))&&(!from||!to||from<=to),'Intervalo de fechas inválido.','invalid-argument');
  const search=norm(input.search??'');
  return db.runTransaction(async tx=>{
   const control=(await readControl(tx,db)).value;if(control?.source==='laboratory')P.assert(['OPEN','FINISHED'].includes(control.state),'Vista en mantenimiento.','failed-precondition');
   const profile=(await tx.get(db.doc('usuarios/'+uid))).data(),grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
   const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null,actor=P.effective(profile,grant,{mapping});
   P.assert(actor.active&&['VIEW','EDIT'].includes(actor.permissions.docentes),'Sin consulta vigente de docentes.');
   const global=['ADMIN_GENERAL','COORDINACION_ACADEMICA','ALTA_DOCENTES'].includes(actor.baseRole);
   const scope=[...new Set(actor.scope.teachers)].sort();
   const filterHash=hash({uid,role:actor.baseRole,scope:global?['*']:scope,status:status??null,search,from:from??null,to:to??null});
   if(cursor)P.assert(cursor&&typeof cursor==='object'&&!Array.isArray(cursor)&&Object.keys(cursor).every(k=>['id','fullName','filterHash'].includes(k))
    &&typeof cursor.id==='string'&&cursor.id.length>0&&cursor.id.length<=128&&!cursor.id.includes('/')
    &&typeof cursor.fullName==='string'&&cursor.fullName.length>0&&cursor.fullName.length<=240&&cursor.filterHash===filterHash,
    'El cursor no corresponde al filtro o ámbito vigente.','invalid-argument');
   const docs=(await scanTransaction(tx,db.collection('docentes'))).docs;
   const authorized=docs.filter(doc=>{
    const d=doc.data();if(global)return true;
    if(actor.baseRole==='ADMIN_OPERATIVO')return scope.includes('*')||scope.includes(doc.id);
    return scope.includes('*')||scope.includes(doc.id)||d.createdBy===uid||Array.isArray(d.assignedCoordinatorIds)&&d.assignedCoordinatorIds.includes(uid);
   });
   P.assert(authorized.every(doc=>typeof doc.data().fullName==='string'&&doc.data().fullName.trim()
     &&(doc.data().assignedCoordinatorNames===undefined||Array.isArray(doc.data().assignedCoordinatorNames)&&doc.data().assignedCoordinatorNames.every(v=>typeof v==='string'))
     &&(doc.data().createdByPrograms===undefined||Array.isArray(doc.data().createdByPrograms)&&doc.data().createdByPrograms.every(v=>typeof v==='string'))
     &&(!(from||to)||iso(doc.data().createdAt))),
    'Hay docentes con formato ambiguo.','failed-precondition');
   let filtered=authorized.filter(doc=>{const d=doc.data(),user=norm(d.normalizedMoodleUser||d.moodleUser||doc.id);
    if(d.deletedAt||user==='temporalmente_sin_docente'||norm(d.fullName)==='temporalmente sin docente')return false;
    if(status&&d.status!==status)return false;
    if(from&&d.createdAt<from||to&&d.createdAt>to)return false;
    const text=norm([d.fullName,d.normalizedName,d.moodleUser,d.normalizedMoodleUser,d.teacherCode,d.email,d.paymentType,d.category,
      String(d.category??'').replaceAll('_','-'),d.phone,d.location,d.status,d.status==='VALIDADO'?'Activo':d.status,d.origin,d.createdByName,d.createdByRole,
      ...(d.createdByPrograms||[]),...(d.assignedCoordinatorNames||[])].filter(v=>v!=null).join(' '));
    return !search||text.includes(search);
   });
   filtered.sort(compare);const total=filtered.length;
   if(cursor)filtered=filtered.filter(doc=>compare(doc,{id:cursor.id,data:()=>({fullName:cursor.fullName})})>0);
   const page=filtered.slice(0,size+1),selected=page.slice(0,size),last=selected.at(-1),next=page.length>size&&last?{id:last.id,fullName:last.data().fullName,filterHash}:null;
   return {rows:selected.map(doc=>({...doc.data(),id:doc.id})),total,next};
  });
 };
}
module.exports={createTeacherPage};
