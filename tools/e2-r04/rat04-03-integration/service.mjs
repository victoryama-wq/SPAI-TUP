// HTTP integration uses the original persistent executor, never a deletion adapter.
import { PersistentLab } from '../rat04-03-persistence/lab.mjs';
import { digest } from '../rat04-03-evaluator/evaluator.mjs';
import { allCopies } from '../rat04-03-evaluator/fixtures.mjs';
import { selectionStamp } from '../rat04-03-evaluator/evaluator.mjs';
import { profiles, principal, fail } from './access.mjs';

const clone=structuredClone;
const opOK=id=>/^fixture:[a-zA-Z0-9_-]{1,100}$/.test(id||'');
const inventoryHash=f=>digest({inventory:f.inventory,subjects:f.subjects,policies:f.policies,custodians:f.custodians});
const viewVersion=j=>digest({state:j.state,steps:j.steps,authorizations:j.authorizations,receipt:j.receipt,lastBlock:j.lastBlock??null});
const done=s=>s.state==='DESTRUIDA_VERIFICADA_SIMULADA';
const uncertain=s=>['INTENCION_DURABLE','DESPACHADA','RESULTADO_INCIERTO','DESTRUCCION_REPORTADA'].includes(s.state);

export function initializeControl(run,scenario,{multiple=false}={}) {
  const lab=new PersistentLab(run,scenario,true);lab.initialize({multiple});
  lab.store.transaction(s=>{
    s.fixture.authorizations={};s.fixture.selection.authorizationId=null;
    s.integration={schema:1,started:Date.now(),clockBase:Date.parse(s.fixture.now),plans:{},requests:{},trace:[]};
  });lab.close();
}

export async function createService(env,{run,scenario,checkpoint=async()=>{},coordinationFactory}={}) {
  const lab=new PersistentLab(run,scenario),trace=[];
  if(lab.store.read().integration?.schema!==1)fail('INTEGRATION_CONTROL_REQUIRED');
  const coordination=coordinationFactory?.({lab,run,scenario});
  let queue=Promise.resolve();
  const serial=fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p;};
  // Initial selection + immutable job + HTTP receipt commit together. The unchanged
  // engine uses the same connection; nested calls join this synchronous transaction.
  // No async work is allowed inside this wrapper and independent processes serialize.
  function atomic(fn) {
    const store=lab.store, original=store.transaction;
    store.db.exec('BEGIN IMMEDIATE');
    store.transaction=function(inner){const s=this.read(),r=inner(s);this.write(s);return r;};
    try {const r=fn();store.db.exec('COMMIT');return r;}
    catch(e){store.db.exec('ROLLBACK');throw e;}
    finally{store.transaction=original;}
  }
  function clock(s) {s.fixture.now=new Date(Math.max(Date.parse(s.fixture.now),s.integration.clockBase+Date.now()-s.integration.started)).toISOString();}
  async function access(token,cap) {
    const p=await principal(env,token,cap);
    // Trusted mapping only. UID and current authority are never accepted from a request body.
    lab.store.transaction(s=>{
      clock(s);const f=s.fixture, prior=f.principals[p.uid];
      if(prior?.revision>p.revision)fail('AUTHORIZATION_REVISION_STALE');
      f.principals[p.uid]={role:p.role,name:p.name,active:p.active,scopes:p.scopes,revision:p.revision,caps:p.caps};
      for(const [short,capability] of [['AUTHORIZE','AUTHORIZE_COPY_DESTRUCTION'],['DETAIL','VIEW_COPY_DESTRUCTION_EVIDENCE']])
        f.delegations[short+'-'+p.uid]={principalId:p.uid,capability,scopes:p.scopes,status:p.caps.includes(short)?'ACTIVE':'REVOKED',
          revision:p.revision,validFrom:new Date(s.integration.clockBase-86400000).toISOString(),
          validUntil:new Date(s.integration.clockBase+p.until-s.integration.started).toISOString()};
    });return p;
  }
  function job(id){return lab.store.read().jobs[id]??fail('NOT_FOUND',404);}
  function detail(id,p) {
    const j=lab.inspect(id,p.uid).job;
    return {...j,manifestHash:j.planHash,version:viewVersion(j)};
  }
  function summary(j) {return {jobId:j.id,state:j.state,label:'SIMULADA',scopes:['ADM'],actor:j.actor.name,pendingEvidence:Object.values(j.steps).some(uncertain),
    progress:Object.values(j.steps).filter(done).length,total:Object.keys(j.steps).length,block:j.lastBlock??null};}
  async function presented(id,p,summaryOnly=false){
    const j=job(id),value=summaryOnly?summary(j):detail(id,p);if(!coordination)return value;
    // SUMMARY never receives private tickets or bindings.
    const control=await coordination.status(p,id);
    const pending=!!j.receipt&&j.plan.targets.every(c=>c.sourceBinding)&&control.state!=='COMPLETED_SIMULATED';
    return {...value,...(!summaryOnly?{coordination:control}:{}),...(pending?{state:'REQUIERE_CONCILIACION',pendingEvidence:true,block:'Falta verificar el cierre coordinado; no repetir ejecución.'}:{})};
  }
  function recordRequest(operationId,signature,jobId=null,metadata={}) {
    return lab.store.transaction(s=>{
      const old=s.integration.requests[operationId];
      if(old){if(old.signature!==signature)fail('OPERATION_ID_REUSED');return clone(old);}
      s.integration.requests[operationId]={signature,jobId,status:'STARTED',at:new Date().toISOString(),...metadata};return null;
    });
  }
  function resultOf(old,operationId) {
    if(old.status==='CONFIRMED')return clone(old.result);
    if(old.status==='ERROR')fail(old.error);
    return {operationId,jobId:old.jobId,operationUnknown:true,state:'RESULTADO_DESCONOCIDO',notice:'Consultar el trabajo. No repetir automáticamente.'};
  }
  function finish(operationId,result) {
    const request=lab.store.read().integration.requests[operationId];
    const receipt={label:'SIMULADA',operationId,jobId:result.id??result.jobId??null,state:result.state??'PREPARADO',at:new Date().toISOString(),actor:request.actor,action:request.action,reason:request.reason??null};
    const v={...result,commandReceipt:receipt};
    lab.store.transaction(s=>{Object.assign(s.integration.requests[operationId],{status:'CONFIRMED',result:v});s.integration.trace.push(receipt);});return v;
  }
  function requireConfirmation(b) {
    if(!opOK(b.operationId)||b.confirmed!==true||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)fail('EXPLICIT_CONFIRMATION_REASON_REQUIRED',400);
  }
  function grant(s,p,id,reason,copyIds) {
    const f=s.fixture;
    f.authorizations[id]={principalId:p.uid,delegationId:'AUTHORIZE-'+p.uid,status:'ACTIVE',validFrom:f.now,
      validUntil:new Date(Date.parse(f.now)+Math.min(86400000,p.until-Date.now())).toISOString(),reason,confirmed:true,
      inventoryRevision:f.inventory.revision,selection:selectionStamp(allCopies(f).filter(c=>copyIds.includes(c.copyId))),earlyMembers:[]};
  }
  async function phase(token,id,p,fn,name) {
    let live;try{live=await access(token,'AUTHORIZE');await principal(env,token,'DETAIL');}catch(e){
      lab.store.transaction(s=>{const j=s.jobs[id];if(j&&!j.receipt){j.state='SUSPENDIDO_AUTORIZACION';j.lastBlock=e.message;}});throw e;
    }
    if(live.uid!==p.uid)fail('ACTOR_CHANGED',403);
    if(coordination)await coordination.before(live,id,name);
    lab.store.transaction(s=>clock(s));
    const value=fn();await checkpoint(name,{id});return value;
  }
  async function call(token,method,path,b={}) {return serial(async()=>{
    let operationId;
    try {
      if(['actorId','adapter','outcome','fault','token','target','workerId','lease'].some(k=>Object.hasOwn(b,k)))fail('CLIENT_CONTROL_DENIED',400);
      if(method==='GET'&&path==='/session'){const p=await access(token,'SUMMARY');return {name:p.name,caps:p.caps};}
      if(method==='GET'&&path==='/jobs') {const p=await access(token,'SUMMARY');return Promise.all(Object.values(lab.store.read().jobs).map(j=>presented(j.id,p,true)));}
      if(method==='GET'&&path==='/plans') {await access(token,'PREPARE');await access(token,'DETAIL');return Object.values(lab.store.read().integration.plans).map(x=>({...x.summary,authorizedOperation:x.authorizedOperation}));}
      if(method==='GET'&&path==='/catalog') {
        const p=await access(token,'PREPARE');await access(token,'DETAIL');
        if(coordination)await coordination.refresh(p);
        const s=lab.store.read(),f=s.fixture;
        return allCopies(f).map(c=>{
          const available=lab.store.object(`${c.namespace}|${c.locationId}|${c.storageGeneration}`)?.present===1;
          const currentJob=Object.values(s.jobs).find(j=>j.plan.copyIds.includes(c.copyId)&&!j.receipt);
          const individual=coordination?!coordination.selectable(c):c.kind!=='CYCLE_PACKAGE';
          return {id:c.copyId,generation:c.contentGeneration,storageGeneration:c.storageGeneration,kind:c.kind,
            label:individual?'Copia conservada / no elegible':c.kind==='CYCLE_PACKAGE'?'Paquete de ciclo ficticio':'Copia derivada · '+c.kind,available,
            sourceGeneration:c.sourceBinding?.generation,sourceStorageGeneration:c.sourceBinding?.storageGeneration,parentCopyId:c.sourceBinding?.parentCopyId,
            selectable:available&&!individual&&!currentJob,
            reason:!available?'Contenido ficticio ya retirado; conserva su constancia.':currentJob?'Incluida en un trabajo existente; continúa ese mismo trabajo.':individual?'Se conserva: recuperación individual, fuera de la selección autorizada.':'Disponible para preparar. El plazo vencido no sustituye la autorización.'};
        });
      }
      const operation=path.match(/^\/operations\/(fixture:[\w-]+)$/);
      if(method==='GET'&&operation) {await access(token,'AUTHORIZE');await access(token,'DETAIL');const r=lab.store.read().integration.requests[operation[1]]??fail('NOT_FOUND',404);return resultOf(r,operation[1]);}
      if(method==='POST'&&path==='/prepare') {
        const p=await access(token,'PREPARE');await access(token,'DETAIL');
        if(!opOK(b.operationId)||!Array.isArray(b.copyIds)||!b.copyIds.length||new Set(b.copyIds).size!==b.copyIds.length)fail('EXPLICIT_SELECTION_REQUIRED',400);
        if(coordination)await coordination.refresh(p);
        return atomic(()=>{
        const signature=digest({path,actor:p.uid,body:b});operationId=b.operationId;
        const old=recordRequest(operationId,signature,null,{actor:p.uid,action:'prepare'});if(old)return resultOf(old,operationId);
        const s=lab.store.read(),f=s.fixture,available=allCopies(f).filter(c=>(coordination?coordination.selectable(c):c.kind==='CYCLE_PACKAGE')
          &&lab.store.object(`${c.namespace}|${c.locationId}|${c.storageGeneration}`)?.present===1
          &&!Object.values(s.jobs).some(j=>j.plan.copyIds.includes(c.copyId)&&!j.receipt)).map(c=>c.copyId);
        if(b.copyIds.some(id=>!available.includes(id)))fail('COPY_NOT_AVAILABLE',400);
        const id='plan-'+digest(operationId).slice(0,16);
        const summary={id,label:'SIMULADA',state:'LISTO_PARA_AUTORIZAR',copies:allCopies(f).filter(c=>b.copyIds.includes(c.copyId)).map(c=>({id:c.copyId,contentGeneration:c.contentGeneration,storageGeneration:c.storageGeneration,
          ...(c.sourceBinding?{sourceGeneration:c.sourceBinding.generation,sourceStorageGeneration:c.sourceBinding.storageGeneration}: {})})),
          preserved:coordination?allCopies(f).filter(c=>!b.copyIds.includes(c.copyId)).map(c=>c.copyId+' · se conserva'):['I: asignación A, plazo original de 90 días'],blockers:[],actor:p.uid,scope:['ADM'],inventoryHash:inventoryHash(f)};
        summary.hash=digest(summary);
        lab.store.transaction(s=>{s.integration.plans[id]={summary,copyIds:[...b.copyIds],authorizedOperation:null};});
        return finish(operationId,summary);
        });
      }
      if(method==='POST'&&path==='/authorize') {
        const p=await access(token,'AUTHORIZE');await access(token,'DETAIL');requireConfirmation(b);
        // Revalidate the complete census before a new authorization, including
        // drafts prepared before a missing or changed copy was discovered.
        // Existing operation receipts remain queryable without redispatch.
        if(coordination&&!lab.store.read().integration.requests[b.operationId])await coordination.refresh(p);
        const response=atomic(()=>{
        const signature=digest({path,actor:p.uid,body:b});operationId=b.operationId;
        const old=recordRequest(operationId,signature,null,{actor:p.uid,action:'authorize',reason:b.reason.trim()});if(old&&old.status!=='STARTED')return resultOf(old,operationId);
        const plan=lab.store.read().integration.plans[b.planId];
        if(!plan||plan.summary.hash!==b.hash||plan.summary.inventoryHash!==inventoryHash(lab.store.read().fixture))fail('PLAN_OR_INVENTORY_CHANGED');
        if(plan.authorizedOperation&&plan.authorizedOperation!==operationId)fail('PLAN_ALREADY_AUTHORIZED');
        // Grant, selected generation, immutable job and receipt share one commit.
        lab.store.transaction(s=>{const draft=s.integration.plans[b.planId];
          if(draft.authorizedOperation&&draft.authorizedOperation!==operationId)fail('PLAN_ALREADY_AUTHORIZED');
          draft.authorizedOperation=operationId;
          if(!s.fixture.authorizations[operationId])grant(s,p,operationId,b.reason.trim(),plan.copyIds);
          s.fixture.sessionPrincipalId=p.uid;s.fixture.selection={copyIds:plan.copyIds,inventoryRevision:s.fixture.inventory.revision,authorizationId:operationId};
        });
        const j=lab.prepare(operationId,p.uid);
        return finish(operationId,detail(j.id,p));
        });
        if(coordination&&response.id){await coordination.bind(p,response.id);return {...response,coordination:await coordination.status(p,response.id)};}
        return response;
      }
      const m=path.match(/^\/jobs\/([\w-]+)\/(detail|query|execute|resume|verify|reauthorize|cancel-reader)$/);
      if(!m)fail('ENDPOINT_NOT_ALLOWED',404);
      const [,id,action]=m;
      const p=await access(token,action==='query'?'QUERY':action==='detail'?'DETAIL':'AUTHORIZE');
      if(action==='detail'&&method==='GET')return presented(id,p);
      if(action==='query'&&method==='GET') {
        if(coordination)fail('USE_AUTHORIZED_PRIVATE_RECOVERY_VIEW');
        const j=job(id),s=lab.store.read(),c=allCopies(s.fixture).find(c=>c.copyId===j.plan.copyIds[0]);
        if(j.reserved)fail('CONSULTA_CERRADA_POR_BARRERA');
        if(!lab.store.object(`${c.namespace}|${c.locationId}|${c.storageGeneration}`)?.present)fail('COPIA_NO_DISPONIBLE');
        const q=c.consultations[0];if(!q||Date.parse(s.fixture.now)>=Date.parse(q.until))fail('PLAZO_VENCIDO');
        return {label:'Consulta privada · Sólo lectura',until:q.until,rows:[{id:'fixture-group',name:'Grupo ficticio',assignment:'Asignación ficticia'}]};
      }
      if(method!=='POST')fail('METHOD_NOT_ALLOWED',405);
      await access(token,'DETAIL');requireConfirmation(b);
      const signature=digest({path,actor:p.uid,body:b});operationId=b.operationId;
      const old=recordRequest(operationId,signature,id,{actor:p.uid,action,reason:b.reason.trim()});if(old)return resultOf(old,operationId);
      let j=job(id);
      if(b.version!==viewVersion(j)||b.hash!==j.planHash)fail('VERSION_OR_MANIFEST_CHANGED');
      if(action==='cancel-reader'){
        if(!coordination)fail('COORDINATION_REQUIRED');
        await coordination.cancelReader(p,id,{ticketId:b.ticketId,reason:b.reason,confirmed:b.confirmed});
        return finish(operationId,await presented(id,p));
      }
      if(action==='reauthorize') {
        if(coordination)await coordination.bind(p,id);
        lab.store.transaction(s=>grant(s,p,operationId,b.reason.trim(),j.plan.copyIds));
        lab.reauthorize(id,p.uid,operationId,operationId,j.planHash);
        return finish(operationId,detail(id,p));
      }
      if(j.receipt){if(coordination)await coordination.settle(p,id);return finish(operationId,await presented(id,p));}
      if(action!=='verify'&&Object.values(j.steps).some(uncertain))fail('VERIFY_ONLY_NO_REDISPATCH');
      await phase(token,id,p,()=>lab.reserve(id,p.uid),'reserved');
      const lease=await phase(token,id,p,()=>lab.claim(id,p.uid,'fixture:worker-http-'+process.pid,coordination?15000:1000),'claimed');
      try {
        for(const copyId of j.plan.copyIds) {
          j=job(id);if(done(j.steps[copyId]))continue;
          if(action==='verify') {
            if(!j.steps[copyId].attemptId)continue;
            await phase(token,id,p,()=>lab.acknowledge(id,lease,copyId),'acknowledged');
            await phase(token,id,p,()=>lab.verify(id,lease,copyId),'verified');
          } else {
            await phase(token,id,p,()=>lab.begin(id,lease,copyId),'intent');
            // The only adapter is the original fictional marker/provider receipt. No client-selectable adapter.
            await phase(token,id,p,()=>lab.dispatch(id,lease,copyId),'effect');
            await phase(token,id,p,()=>lab.acknowledge(id,lease,copyId),'acknowledged');
          }
        }
        if(action==='verify'&&Object.values(job(id).steps).every(done))await phase(token,id,p,()=>lab.closeJob(id,lease),'closed');
      } finally {
        // Voluntary release cannot release another executor's fence or any copy barrier.
        lab.store.transaction(s=>{const x=s.jobs[id];if(x.lease?.token===lease.token&&x.lease.workerId===lease.workerId)x.lease=null;});
      }
      if(coordination&&job(id).receipt)await coordination.settle(p,id);
      return finish(operationId,await presented(id,p));
    } catch(e) {
      let unknown=false;
      if(operationId)lab.store.transaction(s=>{const r=s.integration.requests[operationId];if(r?.status==='STARTED'){
        const j=r.jobId&&s.jobs[r.jobId];
        // An attempted step may already have had an effect even if the call
        // fails later. Never turn a lost response into a definitive failure or
        // allow a retry to redispatch it; the original job must be inspected.
        unknown=!!j&&Object.values(j.steps||{}).some(step=>step.attempts>0);
        Object.assign(r,unknown?{status:'UNKNOWN'}:{status:'ERROR',error:e.message});
      }});
      if(unknown)return {operationId,operationUnknown:true,state:'RESULTADO_DESCONOCIDO',notice:'Consultar el trabajo original; no repetir la ejecución.'};
      throw e;
    } finally {trace.push({method,path,at:new Date().toISOString()});}
  });}
  return {call,profiles,trace,close:()=>lab.close(),lab,coordination};
}
