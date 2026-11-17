// Four directed L03 service boundaries. Owned disposable emulators/fixtures only.
// No HTTP server, demo import, real credentials, worker or operational adapter.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root,withFirestoreLab,C05_FENCE} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal,profile,row} from '../c05-plan/fixtures.mjs';
import {interpret,fingerprint} from '../c05-plan/wire.mjs';
import {createRetirementOperator} from './service.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';

const fr=createRequire(resolve(root,'functions/package.json'));
// Reuse the already-installed private workspace dependency; no install/download.
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const admin=installed('firebase-admin'),{getFirestore}=installed('firebase-admin/firestore');
const {createSecurityService}=fr('./security/service');
const parent=join(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
const output=await mkdtemp(join(parent,'l03-edges-'));
const version=sourceVersion(root),results=[],project='demo-spai-r04-c05-plan-source';
const alternate={uid:'general-edge-b'};
const evaluatedPaths=['tools/e2-r04/c05-operator/service.mjs','tools/e2-r04/c05-operator/edge-tests.mjs',
  ...['plan','inventory','retire','firestore-lab','wire','fixtures'].map(x=>'tools/e2-r04/c05-plan/'+x+'.mjs'),
  'functions/security/service.js','functions/security/policy.js'];
const toolHashes=async()=>Promise.all(evaluatedPaths.map(async path=>({path,
  sha256:createHash('sha256').update(await readFile(resolve(root,path))).digest('hex')})));
const evaluatedTools=await toolHashes();
const data=r=>r?.exists?interpret(r.fields):null;
const op=()=>randomUUID();
const recordFile=(x,actor,id)=>join(x.folder,'operator-records',fingerprint([actor.uid,id])+'.json');
const record=(x,actor,id)=>readFile(recordFile(x,actor,id),'utf8').then(JSON.parse);
const artifactNames=x=>readdir(join(x.folder,'operator-artifacts'));
const evidence=async(id,label,value)=>writeFile(join(output,id+'-'+label+'.json'),JSON.stringify(value,null,2));
const check=async(id,fn)=>{
  try{results.push({id,status:'PASS',evidence:await fn(id)});}
  catch(e){results.push({id,status:'FAIL',error:e.stack});}
  console.log(JSON.stringify(results.at(-1)));
};
let app,labError,ports;
await writeFile(join(output,'source-version.json'),JSON.stringify(version,null,2));
try{
  // No fixed port is requested: this helper reserves and owns four free ports.
  await withFirestoreLab(output,async lab=>{
    ports=lab.ports;
    process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
    process.env.SPAI_LOCAL_MODE='true';
    app=admin.initializeApp({projectId:project},'l03-directed-edges-'+randomUUID());
    let count=0;
    async function attach(source,folder,db,hooks={}){
      const service=await createRetirementOperator({source,destination:name=>lab.target(name).destination,folder,version,hooks});
      return {source,folder,db,service,security:createSecurityService(db)};
    }
    async function fresh(){
      const name='c05-retire-edge-'+(++count),source=lab.retirementSource(name),folder=join(output,name);
      await mkdir(folder);
      await source.fixtures.write([...scenario(source.read.namespace).map(r=>r.path==='usuarios/'+principal.uid
        ?row(r.path,{...profile,revision:0}):r),
        row('usuarios/'+alternate.uid,{...profile,authUid:alternate.uid,name:'Sistemas alterno de borde',revision:0})]);
      return attach(source,folder,getFirestore(app,name));
    }
    const prepare=x=>x.service.execute(principal,{action:'prepare',operationId:op(),...input});
    const confirm=(x,planId,actor=principal,id=op(),reason='Confirmación ficticia L03')=>
      x.service.execute(actor,{action:'confirm',planId,operationId:id,reason,confirmed:true});
    const advance=(x,planId,actor=principal,id=op(),reason='Lote ficticio explícito L03')=>
      x.service.execute(actor,{action:'advance',planId,expectedCursor:0,operationId:id,reason,confirmed:true});
    const committed=(x,jobId)=>x.source.read.get('r04_control/c05-laboratory-job-'+jobId).then(data);
    const engineReceipt=(x,jobId)=>x.source.read.get('r04_control/c05-laboratory-receipt-'+jobId+'-0').then(data);

    await check('L03-EDGE-01-REVOCATION-AFTER-COMMIT',async id=>{
      const x=await fresh(),plan=(await prepare(x)).plan;
      assert.equal(plan.state,'VERIFICADO_ENSAYO_LOCAL');
      const job=(await confirm(x,plan.planId)).job,operationId=op();
      let revokedAfterCommit=false;
      const interrupted=await attach(x.source,x.folder,x.db,{advance:{afterCommit:async()=>{
        assert.equal((await committed(x,job.jobId)).cursor,1);
        assert.equal((await record(x,principal,operationId)).state,'UNKNOWN');
        await evidence(id,'committed-before-revocation',{job:await committed(x,job.jobId),receipt:await engineReceipt(x,job.jobId),adapter:await record(x,principal,operationId)});
        await x.security.execute(alternate,{action:'deleteUser',targetId:principal.uid,operationId:'edge-revoke-after-commit',
          expectedRevision:0,reason:'Revocación ficticia después del commit, antes de la respuesta'});
        revokedAfterCommit=true;
      }}});
      await assert.rejects(advance(interrupted,plan.planId,principal,operationId),
        error=>['PERMISO_PLAN','permission-denied'].includes(error.code));
      assert.equal(revokedAfterCommit,true);
      const saved=await record(x,principal,operationId),actual=await committed(x,job.jobId),receipt=await engineReceipt(x,job.jobId);
      assert.equal(saved.state,'UNKNOWN','Revocation after commit cannot prove rejection without effects');
      assert.equal(actual.cursor,1);assert.equal(receipt.operationId,operationId);assert.equal(receipt.actor.uid,principal.uid);
      assert.equal(data(await x.source.read.get('usuarios/'+principal.uid)).status,'Inactivo');
      assert.ok(data(await x.source.read.get(C05_FENCE)).securityReductions.length);
      await assert.rejects(x.service.receipt(principal,operationId),{code:'permission-denied'});
      const other=await x.service.receipt(alternate,operationId);
      assert.equal(other.state,'UNKNOWN');assert.equal(other.result,undefined,'Other actor cannot recover this owner receipt');
      const list=await x.service.execute(alternate,{action:'list'});
      assert.equal(list.pendingOperations.some(r=>r.operationId===operationId),false);
      await evidence(id,'after',{saved,actual,receipt,alternateReceipt:other});
      return {operationId,jobId:job.jobId,cursor:actual.cursor,adapterState:saved.state,realR01Revocation:true,
        revokedActorDenied:true,ownerReceiptNotLeaked:true,noSecondExecution:true};
    });

    await check('L03-EDGE-02-PREPARATION-RESERVATION',async id=>{
      const x=await fresh(),operationId=op(),payload={action:'prepare',operationId,...input};
      const originBefore=fingerprint((await x.source.read.scan()).rows);
      let reservation;
      const interrupted=await attach(x.source,x.folder,x.db,{afterReserved:async value=>{
        reservation=value;
        const state=JSON.parse(await readFile(join(value.folder,'operator-reservation.json'),'utf8'));
        assert.equal(state.state,'PREPARANDO');assert.equal((await record(x,principal,operationId)).planId,value.planId);
        await evidence(id,'reserved-before-interruption',{reservation:state,operation:await record(x,principal,operationId)});
        throw Object.assign(Error('Interrupción inyectada después de persistir la reserva'),{code:'unavailable'});
      }});
      await assert.rejects(interrupted.service.execute(principal,payload),{code:'unavailable'});
      assert.ok(reservation,'The real reservation hook must run; do not fabricate a pending record');
      const beforeRetry=await artifactNames(x),files=await readdir(reservation.folder);
      assert.deepEqual(beforeRetry,[reservation.planId]);
      assert.deepEqual(files,['operator-reservation.json']);
      const recovered=await attach(x.source,x.folder,x.db);
      const pending=await recovered.service.receipt(principal,operationId);
      assert.equal(pending.state,'UNKNOWN');assert.equal(pending.planId,reservation.planId);
      const list=await recovered.service.execute(principal,{action:'list'});
      assert.equal(list.plans.find(p=>p.planId===reservation.planId).state,'PREPARANDO');
      assert.ok(list.pendingOperations.some(p=>p.operationId===operationId&&p.planId===reservation.planId));
      const retry=await recovered.service.execute(principal,payload);
      assert.equal(retry.state,'UNKNOWN');assert.equal(retry.planId,reservation.planId);
      assert.deepEqual(await artifactNames(x),beforeRetry);assert.deepEqual(await readdir(reservation.folder),files);
      assert.equal(fingerprint((await x.source.read.scan()).rows),originBefore);
      await evidence(id,'after',{pending,retry,plans:list.plans,pendingOperations:list.pendingOperations,files});
      return {operationId,planId:reservation.planId,state:'PREPARANDO',newArtifactOnRetry:false,originUnchanged:true,
        adapterRecreated:true,processRestart:false,interruption:'injected after durable reservation, before inventory'};
    });

    await check('L03-EDGE-03-ENGINE-RECEIPT-LOST-RESPONSE',async id=>{
      const x=await fresh(),plan=(await prepare(x)).plan;
      assert.equal(plan.state,'VERIFICADO_ENSAYO_LOCAL');
      const job=(await confirm(x,plan.planId)).job,operationId=op();
      const payload={action:'advance',planId:plan.planId,expectedCursor:0,operationId,
        reason:'Pérdida de respuesta antes del recibo del adaptador',confirmed:true};
      let observedUnknownBeforeFailure=false;
      const lossy=await attach(x.source,x.folder,x.db,{advance:{afterCommit:async()=>{
        const saved=await record(x,principal,operationId),receipt=await engineReceipt(x,job.jobId);
        assert.equal(saved.state,'UNKNOWN');assert.equal(receipt.operationId,operationId);assert.equal(receipt.actor.uid,principal.uid);
        observedUnknownBeforeFailure=true;
        await evidence(id,'engine-only-before-loss',{saved,receipt});
        throw Object.assign(Error('Respuesta del motor perdida antes de confirmar el adaptador'),{code:'unavailable'});
      }}});
      await assert.rejects(lossy.service.execute(principal,payload),{code:'unavailable'});
      assert.equal(observedUnknownBeforeFailure,true);
      const recovered=await attach(x.source,x.folder,x.db),receipt=await recovered.service.receipt(principal,operationId);
      assert.equal(receipt.state,'CONFIRMED');assert.equal(receipt.result.receipt.operationId,operationId);
      assert.equal(receipt.result.receipt.actor.uid,principal.uid);assert.equal(receipt.result.job.cursor,1);
      assert.equal(receipt.result.plan.manifestSha,plan.manifestSha);assert.equal(receipt.result.plan.copySha,plan.copySha);
      const engineBefore=fingerprint(await engineReceipt(x,job.jobId));
      const retry=await recovered.service.execute(principal,payload);
      assert.equal(retry.state,'CONFIRMED');assert.equal((await committed(x,job.jobId)).cursor,1);
      assert.equal(fingerprint(await engineReceipt(x,job.jobId)),engineBefore);
      const receipts=(await x.source.read.scan()).rows.filter(r=>r.exists&&r.path.startsWith('r04_control/c05-laboratory-receipt-'+job.jobId+'-'));
      assert.equal(receipts.length,1);assert.deepEqual(await artifactNames(x),[plan.planId]);
      await evidence(id,'after',{receipt,retry,engineReceipt:await engineReceipt(x,job.jobId)});
      return {operationId,jobId:job.jobId,engineReceiptRecovered:true,originalManifest:true,originalCopy:true,
        cursor:1,stepReceipts:1,adapterRecreated:true,processRestart:false};
    });

    await check('L03-EDGE-04-OTHER-ACTOR-REPLAY',async id=>{
      const x=await fresh(),plan=(await prepare(x)).plan;
      assert.equal(plan.state,'VERIFICADO_ENSAYO_LOCAL');
      const originalStartId=op(),otherStartId=op(),originalReason='Motivo original de Sistemas ficticio';
      const original=await confirm(x,plan.planId,principal,originalStartId,originalReason);
      const replayStart=await confirm(x,plan.planId,alternate,otherStartId,'No debe reemplazar el motivo del iniciador');
      assert.equal(replayStart.replayed,true);assert.equal(replayStart.originalOperationId,originalStartId);
      assert.equal(replayStart.job.actor.uid,principal.uid);assert.equal(replayStart.job.operationId,originalStartId);
      assert.equal(replayStart.job.reason,originalReason);assert.equal(replayStart.job.jobId,original.job.jobId);
      const originalStepId=op(),otherStepId=op(),stepReason='Motivo original del primer lote';
      const first=await advance(x,plan.planId,principal,originalStepId,stepReason);
      const firstReceipt=await engineReceipt(x,original.job.jobId),engineHash=fingerprint(firstReceipt);
      const second=await advance(x,plan.planId,alternate,otherStepId,'No atribuir este motivo al lote previo');
      assert.equal(second.replayed,true);assert.equal(second.originalOperationId,originalStepId);
      assert.equal(second.receipt.replay,true);assert.equal(second.receipt.operationId,originalStepId);
      assert.equal(second.receipt.actor.uid,principal.uid);assert.equal(second.receipt.reason,stepReason);
      assert.equal(second.job.cursor,first.job.cursor);assert.equal(second.job.cursor,1);
      assert.equal(fingerprint(await engineReceipt(x,original.job.jobId)),engineHash);
      const saved=await record(x,alternate,otherStepId);
      assert.equal(saved.actor.uid,alternate.uid);assert.equal(saved.result.replayed,true);
      assert.equal(saved.result.receipt.actor.uid,principal.uid);assert.equal(saved.result.originalOperationId,originalStepId);
      const ownReceipt=await x.service.receipt(alternate,otherStepId);
      assert.equal(ownReceipt.state,'CONFIRMED');assert.equal(ownReceipt.result.replayed,true);
      const originalReceipt=await x.service.receipt(principal,originalStepId);
      assert.equal(originalReceipt.result.receipt.reason,stepReason);
      await evidence(id,'original',{start:original,first,engineReceipt:firstReceipt});
      await evidence(id,'replay',{start:replayStart,second,saved,ownReceipt,originalReceipt});
      return {jobId:original.job.jobId,originalStartId,otherStartId,originalStepId,otherStepId,
        originalActor:principal.uid,replayRequester:alternate.uid,effects:1,cursor:1,originalReceiptUnchanged:true};
    });
  });
}catch(e){labError=e.stack;console.error(e);}
finally{
  if(app)await app.delete();
  const end=sourceVersion(root),endTools=await toolHashes();
  const codeChangedDuringRun=version.applicationFingerprint!==end.applicationFingerprint||JSON.stringify(evaluatedTools)!==JSON.stringify(endTools);
  const report={version,endVersion:end,evaluatedTools,endTools,evaluatedToolsFingerprint:fingerprint(evaluatedTools),
    codeChangedDuringRun,ports,results,labError,scope:'Four L03 service boundaries; real owned Firestore emulators and R01 command; trusted fixture principal, no HTTP/Auth/UI coverage claimed; no accepted demo touched'};
  await writeFile(join(output,'results.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({output,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length,labError,codeChangedDuringRun}));
  process.exitCode=labError||codeChangedDuringRun||results.length!==4||results.some(r=>r.status!=='PASS')?1:0;
}
