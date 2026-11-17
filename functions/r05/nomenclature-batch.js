'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite,guardedRead,readControl,catalogsReady}=require('../cycles/retirement-fence');
const {scanTransaction}=require('../shared/transaction-scan');
const {createProgramOperations}=require('./program-operations');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
 ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const rowsHash=rows=>hash(canonical(rows));
const key=value=>{P.assert(typeof value==='string'&&/^[\w.-]{1,180}$/.test(value)&&!['.','..'].includes(value),'Identificador inválido.','invalid-argument');return value;};
const definitive=new Set(['invalid-argument','permission-denied','failed-precondition','aborted','already-exists','not-found','resource-exhausted']);
const collection='importaciones_nomenclaturas_r05';
const hasFields=(value,allowed)=>value&&typeof value==='object'&&!Array.isArray(value)
 &&Object.keys(value).length===allowed.length&&allowed.every(k=>typeof value[k]==='string')&&Object.keys(value).every(k=>allowed.includes(k));
function coherentRows(rows){
 const aliases=new Set(),programs=new Map();
 for(const row of rows){
  if(!row?.program||!row?.nomenclature||typeof row.program.code!=='string'||typeof row.nomenclature.abbreviation!=='string')return false;
  const code=row.program.code.trim().toUpperCase(),alias=row.nomenclature.abbreviation.trim().toUpperCase();
  if(!code||!alias||typeof row.nomenclature.programCode!=='string'||row.nomenclature.programCode.trim().toUpperCase()!==code||aliases.has(alias))return false;
  aliases.add(alias);
  const signature=hash(canonical({program:{...row.program,code},expectedProgram:row.expectedProgram??null}));
  if(programs.has(code)&&programs.get(code)!==signature)return false;
  programs.set(code,signature);
 }return true;
}
function validBatch(d,id){
 const allowed=['schemaVersion','actorId','batchId','fingerprint','state','rows','validated','next','results','failure','createdAt','updatedAt'];
 return d&&d.schemaVersion===1&&typeof d.actorId==='string'&&typeof d.batchId==='string'&&id===hash([d.actorId,d.batchId])
  &&typeof d.fingerprint==='string'&&/^[0-9a-f]{64}$/.test(d.fingerprint)&&d.fingerprint===rowsHash(d.rows)
  &&['VALIDANDO','LISTO','EJECUTANDO','COMPLETADO','RECHAZADO','DETENIDO'].includes(d.state)
  &&Array.isArray(d.rows)&&d.rows.length>0&&d.rows.length<=150&&coherentRows(d.rows)&&Number.isInteger(d.validated)&&d.validated>=0&&d.validated<=d.rows.length
  &&Number.isInteger(d.next)&&d.next>=0&&d.next<=d.rows.length&&Array.isArray(d.results)&&d.results.length===d.next
  &&d.rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>['program','nomenclature','nomenclatureId','expectedProgram','expectedNomenclature'].includes(k))
    &&hasFields(row.program,['code','name','academicArea','programType','modality','coordinator','status'])
    &&hasFields(row.nomenclature,['abbreviation','programCode','programName','planName','planCode','status','notes'])
    &&['nomenclatureId','expectedProgram','expectedNomenclature'].every(k=>row[k]===undefined||typeof row[k]==='string'))
  &&d.results.every((item,index)=>item?.index===index&&Object.keys(item).every(k=>['index','result'].includes(k))
    &&item?.result?.state==='CONFIRMED'&&item.result.action==='save'&&typeof item.result.programId==='string'
    &&typeof item.result.nomenclatureId==='string'&&typeof item.result.created==='boolean'&&typeof item.result.programUpdatedAt==='string'
    &&typeof item.result.nomenclatureUpdatedAt==='string'&&item.result.programId===d.rows[index].program.code.toUpperCase()
    &&Object.keys(item.result).every(k=>['state','action','programId','nomenclatureId','created','programUpdatedAt','nomenclatureUpdatedAt'].includes(k)))
  &&(d.failure===null||d.failure&&Number.isInteger(d.failure.index)&&d.failure.index>=0&&d.failure.index<d.rows.length
    &&typeof d.failure.code==='string'&&definitive.has(d.failure.code)&&typeof d.failure.message==='string'&&d.failure.message.length<=500
    &&Object.keys(d.failure).every(k=>['index','code','message'].includes(k)))
  &&(d.state==='VALIDANDO'?d.next===0&&d.validated<d.rows.length&&d.failure===null:true)
  &&(['LISTO','EJECUTANDO','COMPLETADO','DETENIDO'].includes(d.state)?d.validated===d.rows.length:true)
  &&(d.state==='LISTO'?d.next===0:true)&&(d.state==='EJECUTANDO'?d.next>0&&d.next<d.rows.length:true)
  &&(d.state==='COMPLETADO'?d.next===d.rows.length&&d.failure===null:true)
  &&(['RECHAZADO','DETENIDO'].includes(d.state)?d.failure!==null:d.failure===null)
  &&(d.state==='RECHAZADO'?d.next===0&&d.failure.index===d.validated:true)
  &&(d.state==='DETENIDO'?d.next<d.rows.length&&d.failure.index===d.next:true)
  &&Buffer.byteLength(JSON.stringify(d.rows),'utf8')<=600000
  &&typeof d.createdAt==='string'&&typeof d.updatedAt==='string'&&Object.keys(d).every(k=>allowed.includes(k));
}
async function actorFor(tx,db,uid){
 const profile=(await tx.get(db.doc('usuarios/'+uid))).data();
 const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+key(profile.delegationId)))).data():null;
 const mapping=profile?.permissionSchemaVersion!==2?(await tx.get(db.doc('mapeos_permisos/'+uid))).data():null;
 const actor=P.effective(profile,grant,{mapping});
 P.assert(actor.active&&['ADMIN_GENERAL','ADMIN_OPERATIVO'].includes(actor.baseRole)&&actor.permissions.nomenclaturas==='EDIT','Sin edición vigente de nomenclaturas.');
 return actor;
}
const scopeRows=(actor,rows)=>P.assert(P.subset([...new Set(rows.map(row=>String(row.program?.code||'').toUpperCase()))],actor.scope.programs),'Ámbito revocado.');
function view(d){return {batchId:d.batchId,state:d.state,validated:d.validated,total:d.rows.length,next:d.next,
 rows:d.rows.map((row,index)=>({index,abbreviation:row.nomenclature.abbreviation})),results:d.results,failure:d.failure};}
function createNomenclatureBatch(db,{nowMillis=Date.now,programOperations=createProgramOperations(db)}={}){
 return async(auth,input)=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');const uid=key(auth.uid),action=input?.action;
  P.assert(['begin','list','step'].includes(action),'Operación no admitida.','invalid-argument');
  P.assert(Object.keys(input||{}).every(k=>['action','batchId','rows'].includes(k)),'Campo no admitido.','invalid-argument');
  if(action==='list')return guardedRead(db,async tx=>{
   const actor=await actorFor(tx,db,uid),rows=(await scanTransaction(tx,db.collection(collection).where('actorId','==',uid))).docs;
   const result=[];for(const row of rows){const d=row.data();P.assert(validBatch(d,row.id),'Lote con formato desconocido.','failed-precondition');
    P.assert((await row.ref.listCollections()).length===0,'Lote con subcolección desconocida.','failed-precondition');
    const programs=[...new Set(d.rows.map(row=>row.program.code.toUpperCase()))];
    if(P.subset(programs,actor.scope.programs))result.push(view(d));}
   return {batches:result};
  });
  const batchId=key(input.batchId),ref=db.doc(collection+'/'+hash([uid,batchId]));
  if(action==='begin'){
   P.assert(Array.isArray(input.rows)&&input.rows.length>0&&input.rows.length<=150&&Buffer.byteLength(JSON.stringify(input.rows),'utf8')<=600000,
    'El lote admite hasta 150 filas y 600.000 bytes.','invalid-argument');
   const at=new Date(nowMillis()).toISOString(),payload={schemaVersion:1,actorId:uid,batchId,fingerprint:rowsHash(input.rows),state:'VALIDANDO',rows:input.rows,
    validated:0,next:0,results:[],failure:null,createdAt:at,updatedAt:at};
   P.assert(validBatch(payload,ref.id),'Lote inválido.','invalid-argument');
   return guardedWrite(db,async(tx,fence)=>{
    P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA.','failed-precondition');const actor=await actorFor(tx,db,uid);scopeRows(actor,input.rows);
    const previous=(await tx.get(ref)).data();
    if(previous){P.assert(validBatch(previous,ref.id)&&previous.fingerprint===payload.fingerprint,'Folio de lote reutilizado.','already-exists');return view(previous);}
    tx.create(ref,payload);return view(payload);
   });
  }
  const batch=await guardedRead(db,async tx=>{
   const actor=await actorFor(tx,db,uid),snap=await tx.get(ref);P.assert(snap.exists,'Lote no encontrado.','not-found');
   const d=snap.data();P.assert(validBatch(d,ref.id)&&d.actorId===uid,'Lote no clasificable.','failed-precondition');scopeRows(actor,d.rows);return d;
  });
  if(['COMPLETADO','RECHAZADO','DETENIDO'].includes(batch.state))return view(batch);
  const validating=batch.state==='VALIDANDO',index=validating?batch.validated:batch.next;
  P.assert(index<batch.rows.length,'Estado de lote inconsistente.','failed-precondition');
  const row=batch.rows[index],prior=[...batch.results].reverse().find(item=>item.result.programId===String(row.program.code).toUpperCase())?.result.programUpdatedAt;
  const command={...row,...(!validating&&prior?{expectedProgram:prior}:{}),action:validating?'validate':'save',operationId:hash([uid,batchId,index])};
  let result,error;
  try{result=await programOperations({uid},command);}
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
module.exports={createNomenclatureBatch,validBatch,collection};
