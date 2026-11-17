'use strict';
// This is deliberately not SMTP. Only a verified local emulator can call the
// loopback stand-in. No configurable remote URL or real credentials are accepted.
function createSimulatedTransport(){
  const match=/^127\.0\.0\.1:(18080|20080|22080|24080|38080)$/.exec(process.env.FIRESTORE_EMULATOR_HOST||'');
  if(!match || (process.env.GCLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT)!=='demo-spai-tup')throw Error('Transporte simulado requiere instancia R03 local.');
  const url=`http://127.0.0.1:${Number(match[1])-8080+4703}/deliver`;
  return {async send(message){
    const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(message),signal:AbortSignal.timeout(4000),redirect:'error'});
    if(!response.ok)throw Object.assign(Error('Entrega simulada pendiente de reintento.'),{code:'SIMULATED_HTTP_'+response.status});
    const result=await response.json();
    if(result.state!=='ACCEPTED_SIMULATED'||!result.receiptId)throw Object.assign(Error('Respuesta simulada no válida.'),{code:'SIMULATED_INVALID_RESPONSE'});
    return result;
  }};
}
module.exports={createSimulatedTransport};
