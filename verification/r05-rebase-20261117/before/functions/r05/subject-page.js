'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {readControl}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,128}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const normalize=x=>String(x??'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ');
const state=x=>{const s=normalize(x);return ['activo','activa','active','si','s','true','1'].includes(s)?'Activo':['inactivo','inactiva','inactive','no','n','false','0'].includes(s)?'Inactivo':null;};
const timestamp=d=>typeof d.updatedAt==='string'&&d.updatedAt||typeof d.createdAt==='string'&&d.createdAt||'';
const compare=(a,b)=>Buffer.compare(Buffer.from(timestamp(b.data()),'utf8'),Buffer.from(timestamp(a.data()),'utf8'))
 ||Buffer.compare(Buffer.from(b.id,'utf8'),Buffer.from(a.id,'utf8'));
function createSubjectPage(db,{documentId=()=>require('firebase-admin/firestore').FieldPath.documentId()}={}){
 return async(auth,input={})=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid);
  P.assert(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>['status','search','size','cursor'].includes(k)),
   'Filtro desconocido.','invalid-argument');
  const {status,cursor}=input,size=input.size??25;
  P.assert(Number.isInteger(size)&&size>=1&&size<=100&&(input.search===undefined||typeof input.search==='string'&&input.search.length<=150),
   'Paginación inválida.','invalid-argument');
  P.assert(status===undefined||['Activo','Inactivo'].includes(status),'Estado inválido.','invalid-argument');
  const search=normalize(input.search??'');
  return db.runTransaction(async tx=>{
   const control=(await readControl(tx,db)).value;
   if(control?.source==='laboratory')P.assert(['OPEN','FINISHED'].includes(control.state),'Vista en mantenimiento.','failed-precondition');
   const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
   const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
   const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
   const actor=P.effective(profile,grant,{mapping});
   P.assert(actor.active&&['VIEW','EDIT'].includes(actor.permissions.asignaturas),'Sin consulta vigente de asignaturas.');
   const manage=['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.asignaturas==='EDIT';
   const wanted=manage?status:'Activo';
   const filterHash=hash({uid,role:actor.baseRole,manage,status:status??null,search});
   if(cursor)P.assert(cursor&&typeof cursor==='object'&&!Array.isArray(cursor)&&Object.keys(cursor).every(k=>['id','timestamp','filterHash'].includes(k))
    &&typeof cursor.id==='string'&&cursor.id.length>0&&cursor.id.length<=128&&!cursor.id.includes('/')
    &&typeof cursor.timestamp==='string'&&cursor.timestamp.length<=100&&cursor.filterHash===filterHash,
    'El cursor no corresponde al filtro o ámbito vigente.','invalid-argument');
   if(!manage&&status==='Inactivo')return {rows:[],total:0,next:null,mode:'INDEXADO'};
   const collection=db.collection('asignaturas');
   const all=(await tx.get(collection.count())).data().count;
   const active=(await tx.get(collection.where('status','==','Activo').count())).data().count;
   const inactive=(await tx.get(collection.where('status','==','Inactivo').count())).data().count;
   const orderedCount=(await tx.get(collection.orderBy('updatedAt','desc').count())).data().count;
   let docs,total,mode;
   if(!search&&active+inactive===all&&orderedCount===all){
    let base=collection;if(wanted)base=base.where('status','==',wanted);
    const ordered=base.orderBy('updatedAt','desc').orderBy(documentId(),'desc');
    total=(await tx.get(base.count())).data().count;
    const snap=await tx.get((cursor?ordered.startAfter(cursor.timestamp,cursor.id):ordered).limit(size+1));docs=snap.docs;
    P.assert(docs.every(doc=>typeof doc.data().updatedAt==='string'&&doc.data().updatedAt),'Hay asignaturas con fecha no clasificable.','failed-precondition');mode='INDEXADO';
   }else{
    const allDocs=(await scanTransaction(tx,collection)).docs;
    P.assert(allDocs.every(doc=>typeof doc.data().name==='string'&&typeof doc.data().subjectId==='string'
      &&(doc.data().updatedAt===undefined||typeof doc.data().updatedAt==='string')&&(doc.data().createdAt===undefined||typeof doc.data().createdAt==='string')),
    'Hay asignaturas con formato ambiguo.','failed-precondition');
    let filtered=allDocs.filter(doc=>(!wanted||state(doc.data().status)===wanted)
      &&(!search||normalize([doc.data().normalizedName,doc.data().name,doc.data().subjectId].filter(Boolean).join(' ')).includes(search)));
    filtered.sort(compare);total=filtered.length;
    if(cursor)filtered=filtered.filter(doc=>compare(doc,{id:cursor.id,data:()=>({updatedAt:cursor.timestamp})})>0);
    docs=filtered.slice(0,size+1);mode='COMPATIBILIDAD';
   }
   P.assert(docs.every(doc=>typeof doc.data().name==='string'&&typeof doc.data().subjectId==='string'&&typeof timestamp(doc.data())==='string'),
    'Hay asignaturas con formato ambiguo.','failed-precondition');
   const selected=docs.slice(0,size),last=selected.at(-1),next=docs.length>size&&last?{id:last.id,timestamp:timestamp(last.data()),filterHash}:null;
   return {rows:selected.map(doc=>({...doc.data(),id:doc.id})),total,next,mode};
  });
 };
}
module.exports={createSubjectPage};
