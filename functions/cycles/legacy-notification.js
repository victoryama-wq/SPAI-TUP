'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {guardedWrite,retiredDependency}=require('./retirement-fence');
const receiptId=id=>'c05-effect-legacy-'+createHash('sha256').update(id).digest('hex');

// Reserve before contacting any transport. A crash or uncertain acknowledgement
// leaves the reservation in place; neither an expiry nor an automatic retry
// is proof that it is safe to send again.
async function deliverLegacyNotice(db,noticeId,send,{nowMillis=Date.now}={}) {
  const operationId=receiptId(noticeId),attemptId=randomUUID();
  const receipt=db.doc('r04_control/'+operationId);
  const ref=db.doc('notificaciones/'+noticeId);
  const claimed=await guardedWrite(db,async tx=>{
    const [notice,prior]=await Promise.all([tx.get(ref),tx.get(receipt)]);
    const data=notice.data();
    if(!data || data.r03EventId || await retiredDependency(tx,db,data))return {status:'OMITIDO'};
    if(prior.exists)return {status:prior.data().status,replay:true};
    if(data.emailStatus && data.emailStatus!=='PENDIENTE')return {status:'OMITIDO_ESTADO_PREVIO'};
    tx.create(receipt,{status:'PROCESSING',noticeId,kind:'LEGACY_MAIL',operationId,attemptId,startedAt:new Date(nowMillis()).toISOString(),leaseUntil:nowMillis()+30000});
    return {status:'CLAIMED',data};
  });
  if(claimed.status!=='CLAIMED')return claimed;
  let payload,error=null,status;
  try {
    payload=await send(claimed.data);
    status=['ENVIADO','SIMULADO_LOCAL'].includes(payload?.emailStatus)?'CONFIRMED':
      ['OMITIDO_HITO_NO_VALIDO','SIN_DESTINATARIOS','NO_ENVIADO'].includes(payload?.emailStatus)?'FAILED':'REQUIERE_REVISION';
  } catch(e) {
    error=String(e?.code||'TRANSPORT_ERROR').slice(0,100);
    status=e?.definitelyNotApplied===true?'FAILED':'REQUIERE_REVISION';
  }
  return guardedWrite(db,async tx=>{
    const [current,attempt]=await Promise.all([tx.get(ref),tx.get(receipt)]);
    if(attempt.data()?.status!=='PROCESSING'||attempt.data().attemptId!==attemptId)return {status:attempt.data()?.status,replay:true};
    if(status!=='CONFIRMED' && !['OMITIDO_HITO_NO_VALIDO','SIN_DESTINATARIOS'].includes(payload?.emailStatus))payload={emailStatus:status,emailError:error||'Resultado sin acuse confirmado.'};
    if(current.exists && !await retiredDependency(tx,db,current.data()))tx.update(ref,payload);
    tx.update(receipt,{status,error,updatedAt:new Date(nowMillis()).toISOString()});
    return {status};
  });
}
module.exports={deliverLegacyNotice,receiptId};
