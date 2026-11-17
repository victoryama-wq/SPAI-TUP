'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const {guardedWrite,retired,catalogsReady}=require('./retirement-fence');
const {changeDigest}=require('../shared/minimal-audit');
const key=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const text=(v,max=1000)=>typeof v==='string'&&v.length<=max;
const normalized=v=>v.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ');
// One existing CSV row per transaction. The original preview keeps its operation
// ID on retry; receipts contain references/results, never a teacher snapshot.
function createTeacherCsv(db,{nowMillis=Date.now}={}){
 return async(auth,input)=>{
  P.assert(auth?.uid&&key(auth.uid),'Inicia sesión.','unauthenticated');
  P.assert(input?.action==='teacher.importCsv'&&key(input.operationId)&&/^docentes-[0-9]+$/.test(input.importId||''),'Importación inválida.','invalid-argument');
  P.assert(Object.keys(input).every(k=>['action','operationId','importId','actorId','id','expectedUpdatedAt','values','responsibleIds'].includes(k)),'Campos de importación no admitidos.','invalid-argument');
  P.assert(input.actorId===auth.uid,'La sesión de Sistemas cambió desde la vista previa. Revisa el CSV con la sesión actual.');
  const id=input.id,v=input.values,expected=input.expectedUpdatedAt;
  P.assert(typeof id==='string'&&/^[a-z0-9._-]{1,128}$/.test(id)&&id!=='temporalmente_sin_docente','Usuario Moodle inválido.','invalid-argument');
  const fields=['teacherCode','fullName','email','status','paymentType','category','phone','location','notes'];
  P.assert(v&&Object.keys(v).length===fields.length&&fields.every(k=>text(v[k]))&&Object.keys(v).every(k=>fields.includes(k)),'Ficha CSV inválida.','invalid-argument');
  P.assert(v.fullName.trim()&&v.teacherCode.trim()&&['PENDIENTE','VALIDADO'].includes(v.status),'Indica una ficha pendiente o validada. Las inactivaciones se revisan en el panel.','failed-precondition');
  P.assert(['','SANTANDER','BANORTE','EFECTIVO'].includes(v.paymentType)&&['','V_35HRS','VIP_35HRS','M_25HRS','N_15HRS'].includes(v.category)&&['','FORANEO','LOCAL','VIRTUAL'].includes(v.location)&&(!v.phone||/^\d{10}$/.test(v.phone)),'Datos de ficha inválidos.','invalid-argument');
  P.assert(expected===null||text(expected,100)&&expected.length>0,'Falta la versión original de la fila.','invalid-argument');
  P.assert(Array.isArray(input.responsibleIds)&&input.responsibleIds.length<=40&&input.responsibleIds.every(key)&&new Set(input.responsibleIds).size===input.responsibleIds.length,'Responsables inválidos o repetidos.','invalid-argument');
  const fingerprint=changeDigest(input),receiptId='teacher-csv-'+createHash('sha256').update(JSON.stringify([auth.uid,input.operationId])).digest('hex');
  return guardedWrite(db,async(tx,fence)=>{
   P.assert(catalogsReady(fence),'PUBLICACION_NO_PREPARADA: importación protegida no habilitada.','failed-precondition');
   const profile=(await tx.get(db.doc('usuarios/'+auth.uid))).data(),actor=P.effective(profile,null,{nowMillis:nowMillis()});
   P.assert(actor.active&&profile.authUid===auth.uid&&actor.baseRole==='ADMIN_GENERAL'&&actor.permissions.docentes==='EDIT','La importación CSV corresponde a Sistemas.');
   const receipt=db.doc('r04_control/'+receiptId),prior=await tx.get(receipt);
   if(prior.exists){P.assert(prior.data().fingerprint===fingerprint,'Identificador reutilizado con otra fila.','already-exists');return prior.data().result;}
   const control=(await tx.get(db.doc('ciclo_control/operativo'))).data();
   P.assert(control?.state==='READY'&&control.status==='Captura'&&!await retired(tx,db,{cycle:control.code,cycleId:control.cycleId}),'La carga docente requiere el ciclo operativo en Captura.','failed-precondition');
   const ref=db.doc('docentes/'+id),snap=await tx.get(ref),old=snap.data();
   P.assert(expected===null?!snap.exists:snap.exists&&old.updatedAt===expected,'La ficha cambió desde la vista previa. Vuelve a revisar el CSV.','aborted');
   P.assert(!old?.deletedAt,'El docente fue retirado. No se reactiva mediante CSV.','failed-precondition');
   P.assert(!old||['assignedCoordinatorIds','assignedCoordinatorNames','assignedIntakeIds','assignedIntakeNames'].every(k=>old[k]===undefined||Array.isArray(old[k])&&old[k].every(x=>typeof x==='string')),'Los vínculos existentes requieren revisión; no se sobrescribieron.','failed-precondition');
   P.assert(!old||['PENDIENTE','VALIDADO'].includes(old.status)&&old.status===v.status,'El CSV no cambia el estado de una ficha existente. Usa la operación de estado del panel.','failed-precondition');
   P.assert(!old||old.moodleUser===id&&old.normalizedMoodleUser===id,'La identidad existente requiere revisión de Sistemas.','failed-precondition');
   const email=old?.email??id+'@tecplayacar.edu.mx';
   P.assert(!v.email||v.email.trim().toLowerCase()===email,'El CSV no corrige la identidad Moodle ni el correo institucional.','failed-precondition');
   const responsible=await Promise.all(input.responsibleIds.map(uid=>tx.get(db.doc('usuarios/'+uid))));
   const coordinators=[],intake=[];
   for(const s of responsible){const p=s.data(),effective=P.effective(p,null,{nowMillis:nowMillis()});
    P.assert(effective.active&&p.authUid===s.id&&effective.permissions.docentes==='EDIT'&&['COORDINACION_ACADEMICA','ALTA_DOCENTES'].includes(p.baseRole)&&text(p.name,200)&&p.name.trim(),'Responsable inactivo, sin edición de Docentes o con perfil no admitido.','failed-precondition');
    (p.baseRole==='ALTA_DOCENTES'?intake:coordinators).push({id:s.id,name:p.name});
   }
   const at=new Date(nowMillis()).toISOString();
   const details={teacherCode:v.teacherCode.trim(),fullName:v.fullName.trim().toUpperCase(),normalizedName:normalized(v.fullName),paymentType:v.paymentType,category:v.category,phone:v.phone,location:v.location,notes:v.notes.trim(),
    assignedCoordinatorIds:[...new Set([...(old?.assignedCoordinatorIds??[]),...coordinators.map(p=>p.id)])],assignedCoordinatorNames:[...new Set([...(old?.assignedCoordinatorNames??[]),...coordinators.map(p=>p.name)])],
    assignedIntakeIds:[...new Set([...(old?.assignedIntakeIds??[]),...intake.map(p=>p.id)])],assignedIntakeNames:[...new Set([...(old?.assignedIntakeNames??[]),...intake.map(p=>p.name)])],
    updatedAt:at,updatedBy:auth.uid,updatedByName:profile.name||auth.uid,updatedByRole:profile.baseRole};
   if(snap.exists)tx.update(ref,details);
   else tx.create(ref,{...details,moodleUser:id,normalizedMoodleUser:id,email,status:v.status,lifecycleStatus:'VIGENTE',origin:'CSV',
    createdBy:auth.uid,createdByName:profile.name||auth.uid,createdByRole:profile.baseRole,createdByPrograms:P.list(profile.assignedPrograms),createdAt:at,importId:input.importId,
    validatedBy:v.status==='VALIDADO'?auth.uid:'',validatedAt:v.status==='VALIDADO'?at:'',inactivatedBy:'',inactivatedAt:'',deletedAt:'',deletedBy:''});
   const result={state:'CONFIRMED',id,operation:snap.exists?'ACTUALIZAR':'CREAR',updatedAt:at,receiptId};
   tx.create(db.doc('bitacora/'+receiptId),{module:'Docentes',action:snap.exists?'DOCENTE_CSV_ACTUALIZADO':'DOCENTE_CSV_CREADO',entity:'docentes',entityId:id,
    actorId:auth.uid,actorName:profile.name||auth.uid,actorRole:profile.baseRole,createdAt:at,operationId:input.operationId,batchId:input.importId,
    description:'Ficha docente importada por CSV; responsables comprobados.',source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR',result:{state:'CONFIRMED',receiptId},contentHash:fingerprint});
   tx.create(receipt,{kind:'TEACHER_CSV_ROW',actorId:auth.uid,fingerprint,importId:input.importId,result,at});
   return result;
  });
 };
}
module.exports={createTeacherCsv};
