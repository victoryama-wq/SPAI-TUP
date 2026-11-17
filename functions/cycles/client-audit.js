'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite}=require('./retirement-fence');
const modules={Grupos:'grupos',Docentes:'docentes',Asignaturas:'asignaturas',Nomenclaturas:'nomenclaturas',Moodle:'moodle'};
// Original catalogue pages report their own result. This is a declaration,
// never a verified academic transaction or a destruction receipt.
function createClientAudit(db,{nowMillis=Date.now}={}){
 return (auth,input)=>guardedWrite(db,async tx=>{
  P.assert(auth?.uid,'Inicia sesión.','unauthenticated');
  P.assert(input?.action==='audit.client'&&typeof input.operationId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(input.operationId),'Declaración inválida.','invalid-argument');
  const payload=input.payload||{},module=modules[payload.module];
  P.assert(module&&Object.keys(payload).every(k=>['module','action','entity','entityId'].includes(k)),'Sólo se admite el registro mínimo.','invalid-argument');
  for(const k of ['action','entity','entityId'])P.assert(typeof payload[k]==='string'&&payload[k].length>0&&payload[k].length<160,'Registro mínimo inválido.','invalid-argument');
  const profile=(await tx.get(db.doc('usuarios/'+auth.uid))).data();
  const grant=profile?.delegationId?(await tx.get(db.doc('delegaciones/'+profile.delegationId))).data():null;
  const actor=P.effective(profile,grant);
  P.assert(actor.active&&actor.permissions[module]==='EDIT','Sin permiso para registrar esta declaración.');
  const id='client_'+createHash('sha256').update(JSON.stringify([auth.uid,input.operationId])).digest('hex');
  const ref=db.doc('bitacora/'+id),previous=await tx.get(ref),fingerprint=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  if(previous.exists){P.assert(previous.data().contentHash===fingerprint,'Identificador reutilizado.','already-exists');return {state:'RECORDED_CLIENT_DECLARATION',id};}
  tx.create(ref,{...payload,description:payload.action+': '+payload.entityId,actorId:auth.uid,actorName:profile.name||auth.uid,actorRole:profile.baseRole,
   createdAt:new Date(nowMillis()).toISOString(),operationId:input.operationId,contentHash:fingerprint,
   source:'CLIENTE',integrity:'NO_VERIFICADO',result:{state:'RECORDED_CLIENT_DECLARATION',receiptId:id}});
  return {state:'RECORDED_CLIENT_DECLARATION',id};
 });
}
module.exports={createClientAudit};
