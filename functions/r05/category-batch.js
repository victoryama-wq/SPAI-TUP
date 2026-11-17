'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite,guardedRead,catalogsReady}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const {createCategoryOperations}=require('./category-operations');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const key=x=>{P.assert(typeof x==='string'&&/^[\w.-]{1,180}$/.test(x)&&!['.','..'].includes(x),'Identificador inválido.','invalid-argument');return x;};
const definitive=new Set(['invalid-argument','permission-denied','failed-precondition','aborted','already-exists','not-found','resource-exhausted']);
const alias=x=>x==='PROPEDEUTICOS_SALUD'?'PROPEDEUTICOS_FCS':x;
const collection='importaciones_categorias_r05';
function validBatch(d,id){
 const fields=['schemaVersion','actorId','batchId','fingerprint','state','rows','validated','next','results','failure','createdAt','updatedAt'];
 if(!d||d.schemaVersion!==1||typeof d.actorId!=='string'||typeof d.batchId!=='string'||id!==hash([d.actorId,d.batchId])
  ||!Array.isArray(d.rows)||!d.rows.length||d.rows.length>150||Buffer.byteLength(JSON.stringify(d.rows),'utf8')>600000
  ||d.fingerprint!==hash(canonical(d.rows))||!Object.keys(d).every(k=>fields.includes(k)))return false;
 const programs=new Set(),numbers=new Set();
 for(const row of d.rows){
  if(!row||!Number.isSafeInteger(row.rowNumber)||row.rowNumber<2||numbers.has(row.rowNumber)||!row.command
   ||Object.keys(row).some(k=>!['rowNumber','command'].includes(k))
   ||Object.keys(row.command).some(k=>!['id','expectedUpdatedAt','categoryNumber','programCode','programName','status'].includes(k))
   ||!['categoryNumber','programCode','programName','status'].every(k=>typeof row.command[k]==='string')
   ||!['id','expectedUpdatedAt'].every(k=>row.command[k]===undefined||typeof row.command[k]==='string'))return false;
  const program=alias(row.command.programCode.trim().toUpperCase());if(!program||programs.has(program))return false;
  programs.add(program);numbers.add(row.rowNumber);
 }
 return ['VALIDANDO','LISTO','EJECUTANDO','COMPLETADO','RECHAZADO','DETENIDO'].includes(d.state)
  &&Number.isInteger(d.validated)&&d.validated>=0&&d.validated<=d.rows.length&&Number.isInteger(d.next)&&d.next>=0&&d.next<=d.rows.length
  &&Array.isArray(d.results)&&d.results.length===d.next&&d.results.every((entry,index)=>entry?.index===index
    &&Object.keys(entry).every(k=>['index','result'].includes(k))&&entry.result?.state==='CONFIRMED'&&entry.result.action==='save'
    &&typeof entry.result.id==='string'&&Object.keys(entry.result).every(k=>['state','action','id'].includes(k)))
  &&(d.failure===null||d.failure&&Number.isInteger(d.failure.index)&&d.failure.index>=0&&d.failure.index<d.rows.length
    &&definitive.has(d.failure.code)&&typeof d.failure.message==='string'&&d.failure.message.length<=500
    &&Object.keys(d.failure).every(k=>['index','code','message'].includes(k)))
  &&(d.state==='VALIDANDO'?d.next===0&&d.validated<d.rows.length&&d.failure===null:true)
  &&(['LISTO','EJECUTANDO','COMPLETADO','DETENIDO'].includes(d.state)?d.validated===d.rows.length:true)
  &&(d.state==='LISTO'?d.next===0:true)&&(d.state==='EJECUTANDO'?d.next>0&&d.next<d.rows.length:true)
  &&(d.state==='COMPLETADO'?d.next===d.rows.length&&d.failure===null:true)
  &&(['RECHAZADO','DETENIDO'].includes(d.state)?d.failure!==null:d.failure===null)
  &&(d.state==='RECHAZADO'?d.next===0&&d.failure.index===d.validated:true)
  &&(d.state==='DETENIDO'?d.next<d.rows.length&&d.failure.index===d.next:true)
  &&typeof d.createdAt==='string'&&typeof d.updatedAt==='string';
}
async function actorFor(tx,db,uid){
 const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
 const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
 const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
 const actor=P.effective(profile,grant,{mapping});
 P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.moodle==='EDIT','Sin edición vigente de Moodle.');
 P.requireCapability(actor,'MANAGE_MOODLE_TEMPLATES');return actor;
}
const programs=rows=>[...new Set(rows.map(row=>row.command.programCode.trim().toUpperCase()))];
const scopeRows=(actor,rows)=>P.assert(P.subset(programs(rows),actor.scope.programs),'Ámbito revocado.');
const view=d=>({batchId:d.batchId,state:d.state,validated:d.validated,total:d.rows.length,next:d.next,
 rows:d.rows.map(row=>({rowNumber:row.rowNumber,programCode:row.command.programCode})),results:d.results,failure:d.failure});
function createCategoryBatch(db,{nowMillis=Date.now,categoryOperations=createCategoryOperations(db)}={}){
 return async(auth,input)=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid),action=input?.action;
  P.assert(['begin','list','step'].includes(action)&&Object.keys(input||{}).every(k=>['action','batchId','rows'].includes(k)),
   'Operación no admitida.','invalid-argument');
  if(action==='list')return guardedRead(db,async tx=>{
   const actor=await actorFor(tx,db,uid),rows=(await scanTransaction(tx,db.collection(collection).where('actorId','==',uid))).docs,result=[];
   for(const row of rows){const d=row.data();P.assert(validBatch(d,row.id),'Lote con formato desconocido.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Lote con subcolección desconocida.','failed-precondition');
    if(P.subset(programs(d.rows),actor.scope.programs))result.push(view(d));}
   return {batches:result};
  });
  const batchId=key(input.batchId),ref=db.doc(collection+'/'+hash([uid,batchId]));
  if(action==='begin'){
   P.assert(Array.isArray(input.rows)&&input.rows.length>0&&input.rows.length<=150&&Buffer.byteLength(JSON.stringify(input.rows),'utf8')<=600000,
    'El lote admite hasta 150 filas y 600.000 bytes.','invalid-argument');
   const at=new Date(nowMillis()).toISOString(),record={schemaVersion:1,actorId:uid,batchId,fingerprint:hash(canonical(input.rows)),state:'VALIDANDO',rows:input.rows,
    validated:0,next:0,results:[],failure:null,createdAt:at,updatedAt:at};
   P.assert(validBatch(record,ref.id),'Lote inválido o con programas duplicados.','invalid-argument');
   return guardedWrite(db,async(tx,fence)=>{
    P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');const actor=await actorFor(tx,db,uid);scopeRows(actor,input.rows);
    const existing=(await tx.get(ref)).data();
    if(existing){P.assert(validBatch(existing,ref.id)&&existing.fingerprint===record.fingerprint,'Folio de lote reutilizado.','already-exists');return view(existing);}
    tx.create(ref,record);return view(record);
   });
  }
  const batch=await guardedRead(db,async tx=>{
   const actor=await actorFor(tx,db,uid),snap=await tx.get(ref);P.assert(snap.exists,'Lote no encontrado.','not-found');
   const d=snap.data();P.assert(validBatch(d,ref.id)&&d.actorId===uid,'Lote no clasificable.','failed-precondition');scopeRows(actor,d.rows);return d;
  });
  if(['COMPLETADO','RECHAZADO','DETENIDO'].includes(batch.state))return view(batch);
  const validating=batch.state==='VALIDANDO',index=validating?batch.validated:batch.next;
  P.assert(index<batch.rows.length,'Estado de lote inconsistente.','failed-precondition');
  const command={...batch.rows[index].command,action:validating?'validate':'save',operationId:hash([uid,batchId,index])};
  let result,error;
  try{result=await categoryOperations({uid},command);}
  catch(cause){if(!definitive.has(cause?.code))throw cause;error={index,code:cause.code,message:String(cause.message||'Operación rechazada.').slice(0,500)};}
  return guardedWrite(db,async(tx,fence)=>{
   P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');const actor=await actorFor(tx,db,uid);
   const snap=await tx.get(ref),current=snap.data();P.assert(snap.exists&&validBatch(current,ref.id),'Lote no clasificable.','failed-precondition');scopeRows(actor,current.rows);
   if(current.state!==batch.state||(validating?current.validated:current.next)!==index)return view(current);
   const at=new Date(nowMillis()).toISOString();let next;
   if(error)next={...current,state:validating?'RECHAZADO':'DETENIDO',failure:error,updatedAt:at};
   else if(validating){const count=index+1;next={...current,validated:count,state:count===current.rows.length?'LISTO':'VALIDANDO',updatedAt:at};}
   else {const count=index+1;next={...current,next:count,results:[...current.results,{index,result}],state:count===current.rows.length?'COMPLETADO':'EJECUTANDO',updatedAt:at};}
   tx.set(ref,next);return view(next);
  });
 };
}
module.exports={createCategoryBatch,validBatch,collection};
