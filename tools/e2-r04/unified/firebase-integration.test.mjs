import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createRequire} from 'node:module';
import {withFirestoreLab} from '../c05-plan/firestore-lab.mjs';
import {scenario,principal,input,row} from '../c05-plan/fixtures.mjs';
import {verifyPackage,runOnce} from './firebase-restoration-verifier.mjs';
import {fingerprint} from '../../../functions/r04/cycle-core/wire.mjs';
const require=createRequire(import.meta.url);
const {createFirebaseCustody}=require('../../../functions/r04/firebase-custody');
const {createFirestoreSource}=require('../../../functions/r04/firestore-source');
const {createFirebaseCyclePackages}=require('../../../functions/r04/firebase-cycle-packages');
const {createFirebaseCycleDeletion}=require('../../../functions/r04/firebase-cycle-deletion');
const {operationalPolicy,workerEnabled}=require('../../../functions/r04/operational-policy');
const {selectionBinding}=require('../../../functions/r04/retired-cycle-artifact');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const output=resolve(process.argv[2]||'.local/r04-firebase-validation');
await mkdir(output,{recursive:true});
const run=await mkdtemp(join(output,'affected-'));
const cases=[],check=(name,details={})=>{cases.push({name,state:'PASS',...details});console.log('PASS '+name);};
class MemoryBucket {
 name='spai-6ef68-academic-r04';objects=new Map();serial=100;lostAck=false;failDelete=false;extraVersion=false;failCreateOnce=false;calls=[];
 metadata={name:this.name,projectNumber:'498841496215',metageneration:'1',versioning:{enabled:false},softDeletePolicy:{retentionDurationSeconds:'0'},iamConfiguration:{uniformBucketLevelAccess:{enabled:true},publicAccessPrevention:'enforced'}};
 async getMetadata(){return [this.metadata];}
 file(name,{generation}={}){
  const self=this,found=()=>{const r=self.objects.get(name);if(!r||generation&&r.metadata.generation!==generation)throw Object.assign(Error('Not found'),{code:404});return r;};
  return {name,getMetadata:async()=>[found().metadata],download:async()=>[found().bytes],
   save:async(bytes,options)=>{
    assert.equal(options.preconditionOpts.ifGenerationMatch,0);self.calls.push('create');
    if(self.failCreateOnce){self.failCreateOnce=false;throw Object.assign(Error('Storage unavailable before write'),{code:503});}
    if(self.objects.has(name))throw Object.assign(Error('exists'),{code:412});
    self.objects.set(name,{bytes:Buffer.from(bytes),metadata:{...options.metadata,generation:String(++self.serial),size:String(bytes.length)}});
    if(self.lostAck){self.lostAck=false;throw Object.assign(Error('lost ack'),{code:503});}
   },
   delete:async options=>{
    self.calls.push('delete');assert.equal(options.ifGenerationMatch,generation);const r=found();
    assert.equal(r.metadata.generation,generation);
    if(self.failDelete)throw Object.assign(Error('Unavailable'),{code:503});
    self.objects.delete(name);
   }};
 }
 async getFiles(options){
  this.calls.push(options.softDeleted?'listSoft':'listVersions');
  if(options.softDeleted)throw Object.assign(Error('disabled'),{code:400,errors:[{reason:'invalidArgument'}]});
  const rows=[...this.objects].filter(([name])=>name.startsWith(options.prefix)).map(([name,r])=>({name,metadata:r.metadata}));
  if(this.extraVersion&&rows.length)rows.push({...rows[0],metadata:{...rows[0].metadata,generation:'99999'}});
  return [rows,null];
 }
}
const bucket=new MemoryBucket(),custody=createFirebaseCustody(bucket);
try{
 bucket.lostAck=true;const x=await custody.write({cycleId:'protocol-only',planId:'protocol-only',kind:'archive',value:{fictitious:true}});
 assert.equal((await custody.write({cycleId:'protocol-only',planId:'protocol-only',kind:'archive',value:{fictitious:true}})).generation,x.generation);
 check('Storage protocol: create-only and lost acknowledgement retain one exact generation');
 bucket.extraVersion=true;await assert.rejects(()=>custody.remove(x),/R04_UNSELECTED_VERSION_PRESENT/);bucket.extraVersion=false;
 bucket.metadata.versioning.enabled=true;await assert.rejects(()=>custody.read(x),/R04_CUSTODY_RETENTION_NOT_COMPATIBLE/);bucket.metadata.versioning.enabled=false;
 check('Storage protocol: unknown version and incompatible retention block effects');
 bucket.metadata.metageneration='2';await assert.rejects(()=>custody.verifyDeleted(x));bucket.metadata.metageneration='1';
 await custody.remove(x);assert.equal((await custody.verifyDeleted(x)).state,'VERIFIED_STORAGE');
 check('Storage protocol: unreadable old soft-delete history remains uncertain');
 const journalRoot=await mkdtemp(join(output,'verifier-journal-'));let restoreCalls=0,completeCalls=0;
 const journalTask={claimId:'journal-claim',planId:'journal-plan'},journalCall=async body=>{
  if(body.action==='claim')return {...journalTask,claimId:body.claimId};
  completeCalls++;if(completeCalls===1)throw Error('UPLOAD_ACK_LOST');return {state:'CONFIRMED'};
 };
 const journalVerify=async()=>{restoreCalls++;return {cleanupVerified:true};};
 await assert.rejects(()=>runOnce({call:journalCall,workRoot:journalRoot,verify:journalVerify}),/UPLOAD_ACK_LOST/);
 assert.equal((await runOnce({call:journalCall,workRoot:journalRoot,verify:journalVerify})).state,'CONFIRMED');
 assert.equal(restoreCalls,1);assert.equal(completeCalls,2);
 check('Verifier receipt: lost upload acknowledgement replays the same receipt without another restore');
 await withFirestoreLab(run,async lab=>{
  const dbName='c05-firebase-integration',localNS='projects/demo-spai-r04-c05-plan-source/databases/'+dbName;
  const namespace='projects/spai-6ef68/databases/(default)',base='http://127.0.0.1:'+lab.ports.origin+'/v1/'+localNS+'/documents';
  const fixture=lab.source(dbName);
  const records=scenario(namespace);
  // New fictional data only. The original undated fixtures are not repaired.
  for(const r of records.filter(r=>r.path.startsWith('recuperacion_asignaciones/')))r.fields.deletedAt={stringValue:'2026-10-01T00:00:00.000Z'};
  await fixture.fixtures.create([...records,row('r04_control/release-policy',{schemaVersion:1,state:'READY',protectedCatalogs:true,retirementState:'OPEN',
   r04:{schemaVersion:1,cycles:true,verifier:true,copyDeletion:true,assignments:true,bucket:bucket.name,assignmentExpiration:false,auditRetention:false}})]);
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
  const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'r04-firebase-affected');
  const db=getFirestore(app,dbName);
  const mapResource=(value,from,to)=>typeof value==='string'&&value.startsWith(from+'/documents/')?to+value.slice(from.length):value;
  const transport=async(path,method='GET',body)=>{
   if(path.includes('?')){
    const [p,q]=path.split('?'),params=new URLSearchParams(q),time=params.get('readTime');
    if(time){params.delete('readTime');params.set('readTime.seconds',String(Math.floor(Date.parse(time)/1000)));
     params.set('readTime.nanos',String(Number((time.split('.')[1]||'').replace('Z','').padEnd(9,'0'))));}
    path=p+'?'+params;
   }
   if(body?.writes)body={...body,writes:body.writes.map(w=>({...w,
    ...(w.update?{update:{...w.update,name:mapResource(w.update.name,namespace,localNS)}}:{}),
    ...(w.verify?{verify:mapResource(w.verify,namespace,localNS)}:{}),...(w.delete?{delete:mapResource(w.delete,namespace,localNS)}:{})}))};
   const response=await fetch(base+path,{method,headers:{authorization:'Bearer owner','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   const result=await response.json();if(!response.ok)throw Object.assign(Error(result.error?.message),{code:response.status,response:{status:response.status,data:result}});
   const map=d=>d?.name?{...d,name:mapResource(d.name,localNS,namespace)}:d;
   return result.documents?{...result,documents:result.documents.map(map)}:map(result);
  };
  const source=createFirestoreSource({transport});
  const policy=async(db,cap,tx)=>{const p=(await (tx?tx.get(db.doc('r04_control/release-policy')):db.doc('r04_control/release-policy').get())).data();assert.equal(p.r04[cap],true);return p;};
  const packages=createFirebaseCyclePackages(db,{custody,source,policy});
  try{
   assert.equal(await workerEnabled(db,'assignmentExpiration'),false);
   await assert.rejects(()=>operationalPolicy(db,'cycles'),/R04_INSTITUTIONAL_CONTEXT_REQUIRED/);
   check('Release control: default workers skip and production policy rejects emulators');
   const request={action:'prepare',...input,operationId:'new-fictitious-cycle-preparation',reason:'Validación local con datos ficticios',confirmed:true};
   bucket.failCreateOnce=true;
   let prepared=await packages.execute(principal,request),plan=prepared.plan;
   assert.equal(plan.phase,'COPY_UNCERTAIN');assert.equal(bucket.objects.size,0);
   const reservedPlanId=plan.planId;
   prepared=await packages.execute(principal,{action:'recoverPreparation',planId:plan.planId,operationId:'fictitious-recover-same-copy',confirmed:true,reason:request.reason});
   plan=prepared.plan;assert.equal(plan.planId,reservedPlanId);
   assert.equal(plan.phase,'WAITING_VERIFIER',JSON.stringify(plan));
   assert.equal((await packages.execute(principal,request)).plan.planId,plan.planId);
   assert.equal(bucket.objects.size,1);
   const prepareReceipt=await packages.execute(principal,{action:'receipt',operationId:request.operationId});
   assert.equal(prepareReceipt.state,'CONFIRMED');assert.equal(prepareReceipt.result.plan.planId,plan.planId);
   assert.equal((await db.doc('r04_control/release-policy').get()).data().retirementState,'LOCKED');
   check('Cycle writer: uncertain create recovered from the original sealed cut, one archive, idempotent preparation and fenced origin');
   const dbContext=new Proxy(db,{get(target,key){if(key==='projectId')return 'spai-6ef68';const value=target[key];return typeof value==='function'?value.bind(target):value;}});
   const {assertNoPackageCopies}=require('../../../functions/r04/firebase-package-dependencies');
   await assert.rejects(()=>db.runTransaction(tx=>assertNoPackageCopies(tx,dbContext,'baja-cargada')),/CYCLE_PACKAGE_CONTAINS_ASSIGNMENT/);
   await db.runTransaction(tx=>assertNoPackageCopies(tx,dbContext,'independent-fictional-assignment'));
   const C=require('../../../functions/r04/copy-coordination'),Records=require('../../../functions/r04/copy-records');
   const a=(await db.doc('recuperacion_asignaciones/archivo-cargada').get()).data(),descriptor=C.archiveDescriptor('archivo-cargada',{...a,custody:'FIRESTORE'});
   assert.equal(descriptor.custody,'FIRESTORE');assert.equal(Records.supported(C.COL.catalog,descriptor.copyId,descriptor),true);
   check('Affected retention boundary: pending package protects its exact assignments and leaves independent identities free');
   const claim=await packages.claim('local-test-verifier');assert.equal(claim.planId,plan.planId);
   assert.equal(await packages.claim('other-worker'),null);
   await assert.rejects(()=>packages.complete('local-test-verifier',{planId:claim.planId,claimId:'stale-worker',verification:{cleanupVerified:true}}),/R04_STALE_VERIFIER/);
   const verification=await verifyPackage(claim,{workRoot:output});
   assert.equal(verification.cleanupVerified,true);assert.equal(verification.sourceSha256,verification.restoredSha256);
   await packages.complete('local-test-verifier',{planId:claim.planId,claimId:claim.claimId,verification});
   plan=(await packages.execute(principal,{action:'status',planId:plan.planId})).plan;
   assert.equal(plan.state,'VERIFICADO_FIREBASE');assert.equal(bucket.objects.size,2);
   check('Local verifier: exact package restored, types/references compared, cleanup receipt and stale worker rejection',{documents:verification.documents,storage:'SDK protocol double; not Firebase verification'});
   const started=await packages.execute(principal,{action:'confirm',planId:plan.planId,operationId:'new-fictitious-confirm',confirmed:true,reason:'Validación local con datos ficticios'});
   let job=started.job;assert.equal(job.status,'EN_RETIRO');
   while(job.status==='EN_RETIRO')job=(await packages.execute(principal,{action:'advance',planId:plan.planId,operationId:'new-fictitious-step-'+job.cursor,
    expectedCursor:job.cursor,confirmed:true,reason:'Validación local con datos ficticios'})).job;
   assert.equal(job.status,'COMPLETADO');assert.equal((await db.doc('ciclos/a-ultimo').get()).exists,true);
   const marker=(await db.doc('ciclos_retirados/id_'+input.cycleId).get()).data();
   assert.equal(marker.archive.generation,claim.archive.generation);
   const projection=await packages.load(null,marker,job);assert.ok(projection.assignments.length);
   const catalogs=await db.collection('r04_copy_catalog').get();assert.equal(catalogs.size,1);
   assert.equal(catalogs.docs[0].data().custody,'FIREBASE_STORAGE');
   check('Original cycle route: bounded retirement, last historical preserved, actual locator/catalog and private projection');
   const destroy=createFirebaseCycleDeletion(db,{custody,packages,policy});
   const deletion={cycleId:input.cycleId,operationId:'r04-delete-fictitious',confirmed:true,reason:'Validación de adaptador con datos ficticios',selectionBinding:selectionBinding(marker)};
   bucket.failDelete=true;let outcome=await destroy(principal,deletion);assert.equal(outcome.status,'RESULTADO_DESCONOCIDO');
   assert.equal((await db.doc('ciclos_retirados/id_'+input.cycleId).get()).exists,true);
   const deletes=bucket.calls.filter(x=>x==='delete').length;
   outcome=await destroy(principal,{...deletion,action:'verify'});assert.equal(outcome.status,'RESULTADO_DESCONOCIDO');
   assert.equal(bucket.calls.filter(x=>x==='delete').length,deletes);
   bucket.failDelete=false;
   outcome=await destroy(principal,{...deletion,action:'resume'});assert.equal(outcome.status,'VERIFICADO');
   assert.equal(bucket.objects.size,0);assert.equal((await db.doc('recuperacion_asignaciones/archivo-cargada').get()).exists,true);
   assert.equal((await db.doc('ciclos_retirados/id_'+input.cycleId).get()).exists,false);
   check('Cycle deletion adapter: failure stays uncertain, verify is read-only, explicit generation-bound resume, independent copies preserved');
   const audits=(await db.collection('bitacora').get()).docs.filter(s=>s.id.startsWith('c05_')||s.id===deletion.operationId).map(s=>s.data());
   assert.equal(audits.length,2);assert.ok(audits.every(x=>x.auditPolicy==='R04-30D-10M-60D'&&!x.snapshot&&!x.entries&&!x.records&&x.retainUntil));
   check('New operational audits: actor, event, identity/result and ten-month minimum without academic snapshots');
  }finally{await db.terminate();await deleteApp(app);delete process.env.FIRESTORE_EMULATOR_HOST;}
 });
 await writeFile(join(run,'validation.json'),JSON.stringify({state:'PASS',cases,realFirebaseTouched:false,providerCapabilitiesVerified:false,baselineTestsRepeated:false},null,2));
 console.log('REPORT '+join(run,'validation.json'));
}catch(error){
 await writeFile(join(run,'failure.json'),JSON.stringify({state:'FAIL',cases,error:{message:error.message,stack:error.stack},realFirebaseTouched:false},null,2));
 console.error(error);process.exitCode=1;
}
