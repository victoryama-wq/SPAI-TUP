// Directed service-only checks. Fresh emulators, random ports, synthetic data.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root,withFirestoreLab,C05_FENCE} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal,profile,row} from '../c05-plan/fixtures.mjs';
import {fingerprint,interpret} from '../c05-plan/wire.mjs';
import {createRetirementOperator} from './service.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const require=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app');
const {getFirestore}=installed('firebase-admin/firestore');
const {createSecurityService}=require('./security/service');
const parent=join(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
const output=await mkdtemp(join(parent,'l03-preflight-'));
const before=process.argv.includes('--reproduce-before'),version=sourceVersion(root),results=[];
const paths=['tools/e2-r04/c05-operator/service.mjs','tools/e2-r04/c05-operator/preflight-tests.mjs',
  ...['plan','inventory','retire','firestore-lab','wire','fixtures'].map(x=>'tools/e2-r04/c05-plan/'+x+'.mjs'),
  'functions/security/service.js','functions/cycles/retirement-fence.js'];
const hashes=()=>Promise.all(paths.map(async path=>({path,sha256:createHash('sha256').update(await readFile(resolve(root,path))).digest('hex')})));
const evaluatedTools=await hashes();
const check=async(id,fn)=>{if(before&&!['L03-PREFLIGHT-01','L03-PREFLIGHT-04'].includes(id))return;try{results.push({id,status:'PASS',evidence:await fn(id)});}catch(e){results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));};
const evidence=(id,data)=>writeFile(join(output,id+'.json'),JSON.stringify(data,null,2));
const readRecord=async(x,p,id)=>{try{return JSON.parse(await readFile(join(x.folder,'operator-records',fingerprint([p.uid,id])+'.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
const data=r=>r?.exists?interpret(r.fields):null;
const operation=()=>randomUUID(),other={uid:'preflight-general-b'};
let app,labError,ports;
try{await withFirestoreLab(output,async lab=>{
  ports=lab.ports;process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
  app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'preflight-'+randomUUID());
  let seq=0;
  async function attach(x,hooks={}){return {...x,service:await createRetirementOperator({source:x.source,destination:name=>lab.target(name).destination,folder:x.folder,version,hooks})};}
  async function fresh(){
    const name='c05-retire-preflight-'+(++seq),source=lab.retirementSource(name),folder=join(output,name);await mkdir(folder);
    await source.fixtures.write([...scenario(source.read.namespace).map(r=>r.path==='usuarios/'+principal.uid?row(r.path,{...profile,revision:0}):r),
      row('usuarios/'+other.uid,{...profile,authUid:other.uid,name:'Sistemas alterno preflight',revision:0})]);
    const db=getFirestore(app,name);return attach({source,folder,db,security:createSecurityService(db)});
  }
  const prepare=x=>x.service.execute(principal,{action:'prepare',operationId:operation(),...input});
  const confirm=(x,planId,p=principal,id=operation())=>x.service.execute(p,{action:'confirm',operationId:id,planId,confirmed:true,reason:'Confirmación ficticia preflight'});
  const revoke=x=>x.security.execute(other,{action:'deleteUser',targetId:principal.uid,operationId:operation(),expectedRevision:0,reason:'Revocación ficticia de prueba preflight'});
  const capture=async promise=>{try{return {value:await promise};}catch(e){return {error:{code:e.code,message:e.message,noEffects:e.noEffects??false}};}};
  await check('L03-PREFLIGHT-01',async id=>{
    const x=await fresh(),opId=operation(),reason='x'.repeat(1001),initial=fingerprint((await x.source.read.scan()).rows);
    const response=await capture(x.service.execute(principal,{action:'confirm',operationId:opId,planId:'no-engine-plan',reason,confirmed:true}));
    const saved=await readRecord(x,principal,opId);
    await evidence(id,{response,saved});
    assert.equal(response.error?.code,'invalid-argument');assert.equal(response.error.noEffects,true);
    assert.equal(saved.state,'REJECTED');assert.equal(saved.reason,reason);assert.equal(saved.phase,'PREFLIGHT');
    assert.equal((await x.service.receipt(principal,opId)).state,'REJECTED');
    assert.equal(fingerprint((await x.source.read.scan()).rows),initial);
    assert.equal((await readdir(join(x.folder,'operator-artifacts'))).length,0);
    return {opId,rejectedReceiptPersisted:true,originalReasonPreserved:true,noEngineInvocation:true,originUnchanged:true};
  });
  await check('L03-PREFLIGHT-02',async id=>{
    const x=await fresh(),aux={uid:'auxiliar-ficticio'},opId=operation(),initial=fingerprint((await x.source.read.scan()).rows);
    const response=await capture(x.service.execute(aux,{action:'confirm',operationId:opId,planId:'no-engine-plan',reason:'Motivo sin autoridad suficiente',confirmed:true}));
    const saved=await readRecord(x,aux,opId);await evidence(id,{response,saved});
    assert.equal(response.error?.code,'permission-denied');assert.equal(response.error.noEffects,true);
    assert.equal(saved.state,'REJECTED');assert.equal(saved.actor.uid,aux.uid);assert.equal(saved.actor.name,undefined);
    await assert.rejects(x.service.receipt(aux,opId),{code:'permission-denied'});
    assert.equal(fingerprint((await x.source.read.scan()).rows),initial);
    return {newDeniedOperationReserved:true,receiptNotExposedToUnauthorizedActor:true,actorIdentityNotInvented:true};
  });
  await check('L03-PREFLIGHT-03',async id=>{
    const x=await fresh(),opId=operation(),interrupted=await attach(x,{afterReserved:()=>{throw Object.assign(Error('Interrupción después de reserva durable'),{code:'unavailable'});}});
    await assert.rejects(interrupted.service.execute(principal,{action:'prepare',operationId:opId,...input}),{code:'unavailable'});
    const original=await readRecord(x,principal,opId);assert.equal(original.state,'UNKNOWN');
    const invalid=await capture(x.service.execute(principal,{action:'confirm',operationId:opId,planId:original.planId,reason:'x'.repeat(1001),confirmed:true}));
    assert.equal(invalid.error.noEffects,false);assert.deepEqual(await readRecord(x,principal,opId),original);
    await revoke(x);
    const denied=await capture(x.service.execute(principal,{action:'prepare',operationId:opId,...input}));
    assert.equal(denied.error.code,'permission-denied');assert.equal(denied.error.noEffects,false);
    assert.deepEqual(await readRecord(x,principal,opId),original);
    await evidence(id,{original,invalid,denied,final:await readRecord(x,principal,opId)});
    return {existingUnknownUnchanged:true,invalidInputDoesNotProveNoEffects:true,revokedActorDoesNotOverwriteReceipt:true};
  });
  await check('L03-PREFLIGHT-04',async id=>{
    const x=await fresh(),plan=(await prepare(x)).plan,opId=operation(),confirmed=await confirm(x,plan.planId,principal,opId);
    await evidence(id,{confirmed});
    assert.equal(confirmed.job.slotReleased,false);assert.equal(confirmed.job.actor.uid,principal.uid);assert.equal(confirmed.job.operationId,opId);
    const replay=await confirm(x,plan.planId,other);assert.equal(replay.replayed,true);assert.equal(replay.originalOperationId,opId);
    assert.equal(replay.job.actor.uid,principal.uid);assert.equal(replay.job.operationId,opId);assert.equal(replay.job.slotReleased,false);
    const original=await readRecord(x,principal,opId);
    const invalid=await capture(x.service.execute(principal,{action:'confirm',operationId:opId,planId:plan.planId,reason:'x'.repeat(1001),confirmed:true}));
    assert.equal(invalid.error.noEffects,false);assert.deepEqual(await readRecord(x,principal,opId),original);
    await revoke(x);
    const denied=await capture(confirm(x,plan.planId,principal,opId));assert.equal(denied.error.noEffects,false);
    assert.deepEqual(await readRecord(x,principal,opId),original);
    await evidence(id,{confirmed,replay,invalid,denied,receipt:original});
    return {slotReleased:false,originalActorAndOperationPreserved:true,confirmedReceiptNotReplaced:true};
  });
  await check('L03-PREFLIGHT-05',async id=>{
    const x=await fresh(),opId=operation();let unblock,reserved;
    const gate=new Promise(r=>{unblock=r;}),atReservation=new Promise(r=>{reserved=r;});
    const held=await attach(x,{afterReserved:async()=>{reserved();await gate;}});
    const legitimate=held.service.execute(principal,{action:'prepare',operationId:opId,...input});
    await atReservation;
    let invalid,original;
    try{original=await readRecord(x,principal,opId);invalid=await capture(x.service.execute(principal,{action:'confirm',operationId:opId,planId:original.planId,reason:'x'.repeat(1001),confirmed:true}));
      assert.equal(invalid.error.noEffects,false);assert.deepEqual(await readRecord(x,principal,opId),original);
    }finally{unblock();}
    assert.equal((await legitimate).state,'CONFIRMED');
    const claimed=await fresh(),claimedId=operation();
    const rejection=await capture(claimed.service.execute(principal,{action:'confirm',operationId:claimedId,planId:'no-engine',reason:'x'.repeat(1001),confirmed:true}));
    assert.equal(rejection.error.noEffects,true);
    await assert.rejects(claimed.service.execute(principal,{action:'prepare',operationId:claimedId,...input}),{code:'already-exists'});
    assert.equal((await readdir(join(claimed.folder,'operator-artifacts'))).length,0);
    await evidence(id,{original,invalid,final:await readRecord(x,principal,opId),rejection,reservation:await readRecord(claimed,principal,claimedId)});
    return {inflightOperationUnchanged:true,rejectionExclusiveReservationBlocksCompetingExecution:true,noLoadThenWriteRace:true};
  });
  await check('L03-PREFLIGHT-06',async id=>{
    const x=await fresh(),plan=(await prepare(x)).plan,confirmed=await confirm(x,plan.planId),opId=operation();
    const racing=await attach(x,{advance:{afterCommit:()=>revoke(x)}});
    const response=await capture(racing.service.execute(principal,{action:'advance',operationId:opId,planId:plan.planId,expectedCursor:0,confirmed:true,reason:'Revocación después del lote confirmado'}));
    const saved=await readRecord(x,principal,opId),engine=data(await x.source.read.get('r04_control/c05-laboratory-job-'+confirmed.job.jobId));
    assert.ok(['PERMISO_PLAN','permission-denied'].includes(response.error.code));assert.equal(response.error.noEffects,false);
    assert.equal(saved.state,'UNKNOWN');assert.equal(engine.cursor,1);
    assert.equal(data(await x.source.read.get(C05_FENCE)).state,'LOCKED');
    await assert.rejects(x.service.receipt(principal,opId),{code:'permission-denied'});
    await evidence(id,{response,saved,engine});
    return {postcommitRevocationRemainsUnknown:true,cursor:1,notDeclaredWithoutEffects:true};
  });
});}catch(e){labError=e.stack;console.error(e);}finally{
  if(app)await deleteApp(app);
  const endTools=await hashes(),toolsUnchanged=JSON.stringify(evaluatedTools)===JSON.stringify(endTools);
  const report={version,evaluatedTools,endTools,toolsUnchanged,toolsFingerprint:fingerprint(evaluatedTools),ports,
    command:'node tools/e2-r04/c05-operator/preflight-tests.mjs'+(before?' --reproduce-before':''),beforeCorrection:before,results,labError,
    scope:'Trusted fixture principals; real R01 service and owned random-port Firestore emulators; no HTTP/Auth/UI claim, no accepted demo touched'};
  await writeFile(join(output,'results.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({output,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length,labError,toolsUnchanged}));
  process.exitCode=labError||!toolsUnchanged||results.length!==(before?2:6)||results.some(r=>r.status!=='PASS')?1:0;
}
