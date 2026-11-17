// Directed L03 test: the operator really exits and a different Node PID reloads it.
// Only owned disposable Firestore emulators and synthetic fixtures are used.
// IPC forwards stateless gateways to the parent; no service instance survives the child.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {root,withFirestoreLab,C05_FENCE} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal} from '../c05-plan/fixtures.mjs';
import {interpret,fingerprint} from '../c05-plan/wire.mjs';
import {createRetirementOperator} from './service.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';

const self=fileURLToPath(import.meta.url),plain=r=>r?.exists?interpret(r.fields):null;
const encodedError=e=>({message:e.message,code:e.code,stack:e.stack,noEffects:e.noEffects});
const restoredError=e=>Object.assign(Error(e.message),e);
const time=()=>new Date().toISOString();

async function childMain(){
  assert.ok(process.send,'The child must use the owned IPC channel.');
  let service;
  const waiting=new Map();
  const gateway=(method,args=[])=>new Promise((ok,no)=>{
    const id=randomUUID();waiting.set(id,{ok,no});process.send({type:'gateway',id,method,args});
  });
  process.on('message',async m=>{
    if(m.type==='gateway-result'){
      const request=waiting.get(m.id);if(!request)return;
      waiting.delete(m.id);m.error?request.no(restoredError(m.error)):request.ok(m.value);return;
    }
    if(m.type!=='command')return;
    try{
      let value;
      if(m.action==='initialize'){
        assert.equal(service,undefined,'The process may initialize the operator only once.');
        const read={namespace:m.namespace,
          get:(...a)=>gateway('source.get',a),scan:(...a)=>gateway('source.scan',a),
          snapshotTime:(...a)=>gateway('source.snapshotTime',a)};
        const source={read,retirement:{read,commit:(...a)=>gateway('source.commit',a)}};
        const destination=name=>({namespace:'projects/demo-spai-r04-c05-plan-target/databases/'+name,
          get:(...a)=>gateway('target.get',[name,...a]),scan:(...a)=>gateway('target.scan',[name,...a]),
          snapshotTime:(...a)=>gateway('target.snapshotTime',[name,...a]),
          create:(...a)=>gateway('target.create',[name,...a])});
        const hooks={};
        if(['afterReserved','beforeRestore','afterRestore'].includes(m.pauseStage))hooks[m.pauseStage]=async detail=>{
          process.send({type:'preparation-paused',pid:process.pid,stage:m.pauseStage,detail});
          await new Promise(()=>{});
        };
        service=await createRetirementOperator({source,destination,folder:m.folder,version:m.version,hooks});
        value={pid:process.pid,namespace:read.namespace,initializedAt:time()};
      }else{
        assert.ok(service,'Initialize the operator before querying it.');
        assert.equal(m.action,'execute');
        value=await service.execute(m.principal,m.input);
      }
      process.send({type:'command-result',id:m.id,value});
    }catch(e){process.send({type:'command-result',id:m.id,error:encodedError(e)});}
  });
  process.on('disconnect',()=>process.exit(0));
  process.send({type:'ready',pid:process.pid,at:time()});
}

async function filesSnapshot(folder){
  const rows=[];
  async function visit(directory){
    for(const entry of await readdir(directory,{withFileTypes:true})){
      const path=join(directory,entry.name);
      if(entry.isDirectory())await visit(path);
      else{
        assert.ok(entry.isFile(),'The owned artifact folder must not contain links or special files.');
        const bytes=await readFile(path);
        rows.push({path:relative(folder,path).replaceAll('\\','/'),bytes:bytes.length,
          sha256:createHash('sha256').update(bytes).digest('hex')});
      }
    }
  }
  await visit(folder);return rows.sort((a,b)=>a.path.localeCompare(b.path));
}

export function operatorChild({source,lab,folder,version,events,gatewayCalls,pauseStage}){
  // No credentials, Firebase project settings or remote transports are inherited.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
    !/^(GOOGLE_|FIREBASE_|FIRESTORE_|GCLOUD_|CLOUDSDK_|SPAI_|NODE_OPTIONS$)/i.test(k)));
  const child=fork(self,['--operator-child'],{execPath:process.execPath,cwd:root,env,
    windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  const pending=new Map();let log='',readyResolve,readyReject,stopped;
  const ready=new Promise((ok,no)=>{readyResolve=ok;readyReject=no;});
  let pauseResolve;const paused=new Promise(ok=>{pauseResolve=ok;});
  const exited=new Promise(ok=>child.once('close',(code,signal)=>{
    stopped={pid:child.pid,code,signal,at:time()};events.push({event:'process-closed',...stopped});
    readyReject(Error('Operator exited before announcing readiness.'));
    for(const p of pending.values()){clearTimeout(p.timer);p.no(Error('Operator process exited.'));}
    pending.clear();ok(stopped);
  }));
  child.once('error',readyReject);
  for(const stream of [child.stdout,child.stderr]){stream.setEncoding('utf8');stream.on('data',s=>{log+=s;});}
  events.push({event:'process-spawned',pid:child.pid,at:time()});
  child.on('message',async m=>{
    if(m.type==='preparation-paused'){events.push(m);pauseResolve(m);return;}
    if(m.type==='ready'){events.push({event:'process-ready',pid:m.pid,at:m.at});readyResolve(m);return;}
    if(m.type==='command-result'){
      const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);
      m.error?p.no(restoredError(m.error)):p.ok(m.value);return;
    }
    if(m.type!=='gateway')return;
    try{
      const [side,method]=m.method.split('.');
      assert.ok(['source','target'].includes(side));
      assert.ok(['get','scan','snapshotTime','commit','create'].includes(method));
      gatewayCalls.push({pid:child.pid,method:m.method,at:time()});
      let value;
      if(side==='source'){
        assert.notEqual(method,'create');
        value=await (method==='commit'?source.retirement.commit:source.read[method])(...m.args);
      }else{
        assert.notEqual(method,'commit');
        const [name,...args]=m.args;
        assert.match(name,/^c05-operator-[a-f0-9]{24}$/);
        value=await lab.target(name).destination[method](...args);
      }
      if(child.connected)child.send({type:'gateway-result',id:m.id,value});
    }catch(e){if(child.connected)child.send({type:'gateway-result',id:m.id,error:encodedError(e)});}
  });
  const command=async payload=>{
    await ready;
    return new Promise((ok,no)=>{
      const id=randomUUID(),timer=setTimeout(()=>{pending.delete(id);no(Error('Operator command timed out.'));},120000);
      pending.set(id,{ok,no,timer});child.send({type:'command',id,...payload});
    });
  };
  return {
    pid:child.pid,log:()=>log,paused,
    initialize:()=>command({action:'initialize',folder,version,namespace:source.read.namespace,pauseStage}),
    execute:input=>command({action:'execute',principal,input}),
    async terminate(){
      if(!stopped){events.push({event:'termination-requested',pid:child.pid,signal:'SIGKILL',at:time()});child.kill('SIGKILL');}
      let timer;try{return await Promise.race([exited,new Promise((_,no)=>{timer=setTimeout(()=>no(Error('Operator did not exit.')),10000);})]);}
      finally{clearTimeout(timer);}
    },
  };
}

async function main(){
  const parent=join(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
  const output=await mkdtemp(join(parent,'l03-process-restart-'));
  const version=sourceVersion(root),events=[],gatewayCalls=[],results=[],children=[];
  const paths=['tools/e2-r04/c05-operator/service.mjs','tools/e2-r04/c05-operator/process-restart-tests.mjs',
    ...['plan','inventory','retire','firestore-lab','wire','fixtures'].map(x=>'tools/e2-r04/c05-plan/'+x+'.mjs'),
    'functions/security/policy.js'];
  const tools=async()=>Promise.all(paths.map(async path=>({path,
    sha256:createHash('sha256').update(await readFile(resolve(root,path))).digest('hex')})));
  const evaluatedTools=await tools();let labError,ports;
  await writeFile(join(output,'source-version.json'),JSON.stringify(version,null,2));
  try{
    await withFirestoreLab(output,async lab=>{
      ports=lab.ports;
      const source=lab.retirementSource('c05-retire-process-'+randomUUID().slice(0,8));
      const folder=join(output,'operator');await mkdir(folder);
      await source.fixtures.write(scenario(source.read.namespace));
      const startChild=()=>{
        const child=operatorChild({source,lab,folder,version,events,gatewayCalls});children.push(child);return child;
      };
      const first=startChild();await first.initialize();
      const prepareId=randomUUID(),startId=randomUUID(),firstStepId=randomUUID();
      const prepared=await first.execute({action:'prepare',operationId:prepareId,...input});
      const plan=prepared.plan;assert.equal(plan.state,'VERIFICADO_ENSAYO_LOCAL');
      const started=await first.execute({action:'confirm',operationId:startId,planId:plan.planId,
        reason:'Inicio ficticio para comprobar reinicio efectivo L03',confirmed:true});
      const jobId=started.job.jobId;
      const firstStep=await first.execute({action:'advance',operationId:firstStepId,planId:plan.planId,expectedCursor:0,
        reason:'Primer lote ficticio antes de terminar el proceso',confirmed:true});
      assert.equal(firstStep.job.cursor,1);assert.equal(firstStep.job.status,'EN_RETIRO');
      assert.ok(firstStep.job.total>1,'The fixture must leave a later batch for explicit resumption.');
      const beforeRows=(await source.read.scan()).rows,beforeFiles=await filesSnapshot(folder);
      const oldReceiptPath='r04_control/c05-laboratory-receipt-'+jobId+'-0';
      const beforeReceipt=await source.read.get(oldReceiptPath);
      await writeFile(join(output,'before-restart.json'),JSON.stringify({plan,job:firstStep.job,
        firstStepId,originSha:fingerprint(beforeRows),files:beforeFiles,receipt:beforeReceipt},null,2));

      const terminated=await first.terminate();
      assert.ok(terminated.at,'Wait for the old process to close before starting a replacement.');
      let oldPidPresent=false;
      try{process.kill(first.pid,0);oldPidPresent=true;}catch(e){assert.equal(e.code,'ESRCH');}
      assert.equal(oldPidPresent,false,'The old operator process must actually be absent.');
      const second=startChild();assert.notEqual(second.pid,first.pid,'A different Node process must load the work.');
      const callsBeforeRead=gatewayCalls.length;
      const init=await second.initialize();assert.equal(init.pid,second.pid);
      const listed=await second.execute({action:'list'});
      const status=await second.execute({action:'status',planId:plan.planId});
      const recoveredReceipt=await second.execute({action:'receipt',operationId:firstStepId});
      assert.equal(listed.plans.length,1);assert.equal(listed.plans[0].planId,plan.planId);
      assert.equal(status.job.jobId,jobId);assert.equal(status.job.cursor,1);assert.equal(status.job.slotReleased,false);
      assert.equal(status.plan.manifestSha,plan.manifestSha);assert.equal(status.plan.copySha,plan.copySha);
      assert.equal(recoveredReceipt.state,'CONFIRMED');assert.equal(recoveredReceipt.result.receipt.operationId,firstStepId);
      const readCalls=gatewayCalls.slice(callsBeforeRead);
      assert.equal(readCalls.some(c=>['source.commit','target.create'].includes(c.method)),false);
      const afterReadRows=(await source.read.scan()).rows,afterReadFiles=await filesSnapshot(folder);
      assert.equal(fingerprint(afterReadRows),fingerprint(beforeRows),'Restart/list/status/receipt must not write Firestore.');
      assert.deepEqual(afterReadFiles,beforeFiles,'Read-only recovery must not create another artifact or alter saved receipts.');
      await writeFile(join(output,'after-restart-read.json'),JSON.stringify({listed,status,recoveredReceipt,
        originSha:fingerprint(afterReadRows),files:afterReadFiles,readCalls},null,2));

      const nextOperationId=randomUUID();
      const advanced=await second.execute({action:'advance',operationId:nextOperationId,planId:plan.planId,expectedCursor:1,
        reason:'Reanudación explícita ficticia en el proceso nuevo',confirmed:true});
      assert.equal(advanced.job.jobId,jobId);assert.equal(advanced.job.cursor,2);
      assert.equal(advanced.receipt.step,1);assert.equal(advanced.receipt.operationId,nextOperationId);
      assert.equal(advanced.receipt.replay,false);
      assert.equal(advanced.plan.manifestSha,plan.manifestSha);assert.equal(advanced.plan.copySha,plan.copySha);
      assert.deepEqual(await source.read.get(oldReceiptPath),beforeReceipt,'The original step receipt remains unchanged.');
      const afterAdvance=(await source.read.scan()).rows;
      const receipts=afterAdvance.filter(r=>r.exists&&r.path.startsWith('r04_control/c05-laboratory-receipt-'+jobId+'-'));
      assert.equal(receipts.length,2,'Only one additional explicit step is confirmed.');
      assert.equal(plain(await source.read.get(C05_FENCE)).state,'LOCKED');
      assert.ok((await source.read.get('ciclos/z-anterior')).exists,'The partial retirement does not free the cycle slot.');
      assert.deepEqual(await readdir(join(folder,'operator-artifacts')),[plan.planId]);
      const immutableBefore=beforeFiles.filter(x=>x.path.startsWith('operator-artifacts/'));
      const immutableAfter=(await filesSnapshot(folder)).filter(x=>x.path.startsWith('operator-artifacts/'));
      assert.deepEqual(immutableAfter,immutableBefore,'The same artifact and manifest survive the entire restart.');
      await writeFile(join(output,'after-explicit-resumption.json'),JSON.stringify({advanced,receipts,
        originSha:fingerprint(afterAdvance),immutableFiles:immutableAfter},null,2));
      results.push({id:'L03-PROCESS-01-EFFECTIVE-RESTART',status:'PASS',evidence:{
        oldPid:first.pid,newPid:second.pid,oldProcessClosed:terminated,oldPidAbsent:true,processRestart:true,
        emulatorProcessesRestarted:false,namespace:source.read.namespace,sameFolder:folder,planId:plan.planId,jobId,
        manifestSha:plan.manifestSha,copySha:plan.copySha,cursorBefore:1,cursorAfterRead:1,cursorAfterExplicitStep:2,
        readOnlyFirestoreUnchanged:true,readOnlyArtifactFilesUnchanged:true,stepReceipts:2,slotReleased:false,
        prepareId,startId,firstStepId,nextOperationId}});
      await second.terminate();
    });
  }catch(e){labError=e.stack;results.push({id:'L03-PROCESS-01-EFFECTIVE-RESTART',status:'FAIL',error:e.stack});console.error(e);}
  finally{
    for(const child of children){await child.terminate().catch(e=>{events.push({event:'cleanup-error',pid:child.pid,error:e.message});});
      await writeFile(join(output,'operator-'+child.pid+'.log'),child.log());}
    const endVersion=sourceVersion(root),endTools=await tools();
    const codeChangedDuringRun=version.applicationFingerprint!==endVersion.applicationFingerprint||JSON.stringify(evaluatedTools)!==JSON.stringify(endTools);
    await writeFile(join(output,'process-events.json'),JSON.stringify(events,null,2));
    await writeFile(join(output,'gateway-calls.json'),JSON.stringify(gatewayCalls,null,2));
    const report={version,endVersion,evaluatedTools,endTools,evaluatedToolsFingerprint:fingerprint(evaluatedTools),
      codeChangedDuringRun,ports,results,labError,scope:'Actual Node operator child termination/restart; same files and owned Firestore emulator processes; trusted synthetic principal via IPC, not HTTP/Auth/UI, production leases or Firestore process persistence. No accepted demo touched.'};
    await writeFile(join(output,'results.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({output,passed:results.filter(r=>r.status==='PASS').length,
      failed:results.filter(r=>r.status==='FAIL').length,labError,codeChangedDuringRun}));
    process.exitCode=labError||codeChangedDuringRun||results.length!==1||results.some(r=>r.status!=='PASS')?1:0;
  }
}

if(process.argv.includes('--operator-child'))await childMain();
else if(resolve(process.argv[1]??'')===self)await main();
