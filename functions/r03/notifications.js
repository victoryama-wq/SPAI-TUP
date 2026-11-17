'use strict';
const {randomUUID}=require('node:crypto');
const {guardedWrite,retiredDependency}=require('../cycles/retirement-fence');
const {createSimulatedTransport}=require('./simulated-transport');

async function deliver(db,eventId,{local=false,failDelivery=false,transport,nowMillis=Date.now}={}) {
  if(failDelivery)throw Object.assign(Error('Fallo de entrega ficticio.'),{code:'unavailable'});
  const ref=db.doc('eventos_r03/'+eventId);
  const eligible=await guardedWrite(db,async tx=>{
    const snap=await tx.get(ref);if(!snap.exists)return false;
    const event=snap.data();if(await retiredDependency(tx,db,event))return false;
    if(event.internalDelivered)return true;
    const loadedTitle={
      'r04.delete.capture':'Baja de asignación en SPAI',
      'r04.delete.loaded':'Baja en SPAI · Retiro en Moodle pendiente',
      'r04.moodleRetirement.confirm':'Declaración de retiro en Moodle',
    }[event.action];
    const deliveries={};
    for(const recipient of event.recipients||[]){
      deliveries[recipient.uid]={state:'PENDING',attempts:0,error:null,deduplicationKey:eventId+'_'+recipient.uid};
      tx.create(db.doc('notificaciones/r03_'+eventId+'_'+recipient.uid),{
        title:loadedTitle||(event.idCorrection?'Corrección de ID Moodle':'Operación académica confirmada'),
        message:event.idCorrection?event.actorName+' · '+event.cycle+': '+event.idCorrection.previousId+' → '+event.idCorrection.newId+
          (event.idCorrection.requestId?'. Seguimiento en Solicitudes.':'. Aviso informativo.') :
          event.actorName+' · '+(event.actorArea||event.actorRole)+': '+(loadedTitle||event.action)+'. Ciclo '+(event.cycle||'no aplica')+'.'+
          (event.action==='r04.delete.capture'?' ID Moodle: '+event.moodleId+'. Grupos: '+event.affectedGroups.join(', ')+'.':''),
        target:event.idCorrection?'SISTEMAS':'COORDINACION_ACADEMICA',targetUserId:recipient.uid,
        type:event.action.startsWith('share.')?'CLASE_COMPARTIDA':'ASIGNACION_MODIFICADA',
        entity:event.entity,entityId:event.entityId,actorId:event.actorId,actorName:event.actorName,actorRole:event.actorRole,actorArea:event.actorArea||'',
        r03EventId:eventId,readBy:[],createdAt:event.createdAt,emailStatus:'PENDIENTE',emailAttempts:0,emailError:null,
      });
    }
    tx.update(ref,{internalDelivered:true,deliveries,state:'PENDING',error:null});
    return true;
  });
  if(!eligible)return {state:'OMITIDO_EVENTO_INEXISTENTE_O_RETIRADO'};
  const snapshot=await ref.get();if(!snapshot.exists)return;
  const event=snapshot.data();
  if(!event)return {state:'OMITIDO_EVENTO_INEXISTENTE_O_RETIRADO'};
  // Existing review history is not silently replayed through a new transport.
  if(!event.deliveries)return {state:'LEGACY_NOT_REPLAYED'};
  const sender=local?(transport||createSimulatedTransport()):null;
  let failures=0,busy=0;
  for(const recipient of event.recipients||[]){
    const uid=recipient.uid,token=randomUUID();
    const claimed=await guardedWrite(db,async (tx,fence)=>{
      const current=(await tx.get(ref)).data();
      if(!current || await retiredDependency(tx,db,current))return null;
      const d=current.deliveries[uid];
      if(['DELIVERED_SIMULATED','DELIVERY_NOT_CONFIGURED','REQUIERE_CONCILIACION','EXTERNAL_CONFIRMED','EXTERNAL_FAILED'].includes(d.state))return null;
      if(fence && d.state==='ERROR_RETRYABLE')return null; // Older errors did not distinguish acknowledgement loss.
      if(d.state==='PROCESSING' && (fence || d.leaseUntil>nowMillis())){busy++;return null;}
      const next={...d,state:sender?'PROCESSING':'DELIVERY_NOT_CONFIGURED',attempts:d.attempts+(sender?1:0),error:sender?null:'Transporte real no autorizado.',leaseToken:token,leaseUntil:nowMillis()+15000};
      tx.update(ref,{deliveries:{...current.deliveries,[uid]:next}});
      tx.update(db.doc('notificaciones/r03_'+eventId+'_'+uid),{emailStatus:sender?'EN_PROCESO_SIMULADO':'PENDIENTE_VALIDACION_EXTERNA',emailAttempts:next.attempts,emailError:next.error});
      return sender?{...next,protected:Boolean(fence)}:null;
    });
    if(!claimed)continue;
    let receipt,error,knownFailure=false;
    try{
      receipt=await sender.send({deduplicationKey:claimed.deduplicationKey,recipient:{uid,email:recipient.email},actor:{uid:event.actorId,name:event.actorName,area:event.actorArea||event.actorRole},action:event.action,entityId:event.entityId,operationId:event.operationId});
      if(typeof receipt?.receiptId!=='string'||!receipt.receiptId)throw Error('Sin acuse del transporte');
    }
    catch(e){error=String(e.code||e.name||'TRANSPORT_ERROR').slice(0,120);knownFailure=e.definitelyNotApplied===true;if(!claimed.protected)failures++;}
    await guardedWrite(db,async tx=>{
      const current=(await tx.get(ref)).data();
      if(!current || await retiredDependency(tx,db,current))return;
      const d=current.deliveries[uid];
      if(d.state!=='PROCESSING'||d.leaseToken!==token)return;
      const state=error?(claimed.protected?(knownFailure?'EXTERNAL_FAILED':'REQUIERE_CONCILIACION'):'ERROR_RETRYABLE'):'DELIVERED_SIMULATED';
      const next={...d,state,error:error||null,leaseUntil:0,updatedAt:new Date(nowMillis()).toISOString(),...(!error?{receiptId:receipt.receiptId}: {})};
      tx.update(ref,{deliveries:{...current.deliveries,[uid]:next}});
      tx.update(db.doc('notificaciones/r03_'+eventId+'_'+uid),{emailStatus:error?state:'ENTREGADO_SIMULADO',emailAttempts:next.attempts,emailError:next.error});
    });
  }
  await guardedWrite(db,async tx=>{
    const current=(await tx.get(ref)).data();
    if(!current || await retiredDependency(tx,db,current))return;
    const rows=Object.values(current.deliveries);
    const failed=rows.find(x=>x.state==='ERROR_RETRYABLE');
    tx.update(ref,{state:deliveryState(rows,local),attempts:rows.reduce((s,x)=>s+x.attempts,0),error:failed?.error||null});
  });
  if(failures||busy)throw Object.assign(Error('El evento permanece pendiente de reintento; el cambio académico sigue confirmado.'),{code:'unavailable'});
  return {state:(await ref.get()).data()?.state||'OMITIDO_EVENTO_INEXISTENTE_O_RETIRADO'};
}
function deliveryState(rows,local=true){
  if(rows.some(x=>x.state==='REQUIERE_CONCILIACION'))return 'REQUIERE_CONCILIACION';
  if(rows.some(x=>x.state==='ERROR_RETRYABLE'))return 'ERROR_RETRYABLE';
  if(rows.some(x=>['PROCESSING','PENDING'].includes(x.state)))return 'PENDING';
  if(rows.some(x=>x.state==='EXTERNAL_FAILED'))return 'EXTERNAL_FAILED';
  if(rows.some(x=>x.state==='EXTERNAL_CONFIRMED'))return 'EXTERNAL_CONFIRMED';
  return local?'SIMULADO_LOCAL':'DELIVERY_NOT_CONFIGURED';
}
module.exports={deliver,deliveryState};
