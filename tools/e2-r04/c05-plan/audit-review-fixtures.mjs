import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';

const sha=value=>createHash('sha256').update(value).digest('hex');
export const AUDIT_MAILS=[
  {noticeId:'c05-audit-sim-review',title:'Aviso verificado para tu revisión'},
  {noticeId:'c05-audit-sim-auto',title:'Aviso verificado para automatización'},
];
// This stand-in owns its receipt ledger. Accept the delivery before dropping
// the connection; the separate read of the ledger proves the outcome.
export async function auditTransportRows(){
  const ledger=new Map(),received=[];
  const provider=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(req.method==='POST'&&path==='/deliver'){
      try{
        const body=JSON.parse(await Array.fromAsync(req).then(parts=>Buffer.concat(parts).toString('utf8')));
        if(!AUDIT_MAILS.some(x=>x.noticeId===body.noticeId)||body.destination!=='pruebas@example.invalid'||ledger.has(body.noticeId)){
          res.writeHead(409).end();return;
        }
        const reference='SIM-ACEPTADO-'+sha(body.noticeId+'|'+body.attemptId).slice(0,12).toUpperCase();
        const proof={...body,reference,outcome:'CONFIRMED',acceptedAt:new Date().toISOString()};
        ledger.set(body.noticeId,proof);received.push(body.noticeId);
        req.socket.destroy();
      }catch{res.writeHead(400).end();}
      return;
    }
    const key=path.slice('/ledger/'.length),proof=ledger.get(key);
    if(req.method==='GET'&&path.startsWith('/ledger/')&&proof){
      res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(proof));return;
    }
    res.writeHead(501).end();
  });
  provider.listen(0,'127.0.0.1');await once(provider,'listening');
  const origin='http://127.0.0.1:'+provider.address().port,rows=[];
  try{
    for(const {noticeId,title} of AUDIT_MAILS){
      const operationId='c05-effect-legacy-'+sha(noticeId),attemptId='intento-'+noticeId,destination='pruebas@example.invalid';
      const request=(path,options={})=>fetch(origin+path,{signal:AbortSignal.timeout(4000),redirect:'error',...options});
      await assert.rejects(request('/deliver',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({noticeId,operationId,attemptId,destination})}));
      const response=await request('/ledger/'+noticeId);assert.equal(response.status,200);
      const proof=await response.json();
      assert.equal(proof.operationId,operationId);assert.equal(proof.attemptId,attemptId);assert.equal(proof.outcome,'CONFIRMED');
      const at=proof.acceptedAt;
      rows.push({path:'notificaciones/'+noticeId,data:{title,message:'Entrega al sustituto HTTP local; el acuse en línea no llegó.',
        target:'SISTEMAS',emailRecipients:[destination],emailStatus:'REQUIERE_REVISION',readBy:[],
        createdAt:at,entity:'docentes',entityId:'demo-docente-1'}});
      rows.push({path:'r04_control/'+operationId,data:{kind:'LEGACY_MAIL',noticeId,operationId,attemptId,
        status:'REQUIERE_REVISION',startedAt:at,error:'Acuse no recibido. El registro independiente del simulador está disponible.',
        simulatedProviderProof:proof}});
    }
    assert.deepEqual(received,AUDIT_MAILS.map(x=>x.noticeId));
    return rows;
  }finally{provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));}
}
