import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {withFirestoreLab} from '../c05-plan/firestore-lab.mjs';
const req=createRequire(new URL('../../../functions/package.json',import.meta.url));
const {Firestore}=req('@google-cloud/firestore');
const {createAuditRetention,CONTROL,PROGRESS}=req('./r04/audit-retention-batches');
const {minimalAudit}=req('./shared/minimal-audit');
const folder=resolve(process.argv[2]);await mkdir(folder,{recursive:true});const results=[];
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
let sequence=0;
await withFirestoreLab(folder,async lab=>{
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
 async function test(id,fn){const db=new Firestore({projectId:'demo-spai-r04-c05-plan-source',databaseId:'audit-batches-'+(++sequence)});
  let clock=Date.parse('2026-11-14T17:00:00Z');
  const options={allowEmulator:true,nowMillis:()=>clock,batchSize:2,maxBatches:1};
  const control=db.doc(CONTROL),progress=db.doc(PROGRESS);
  await control.set({schemaVersion:1,state:'READY',protectedCatalogs:true,retirementState:'OPEN',effectReconciliation:false,r04:{schemaVersion:1,auditRetention:true,auditRetentionEpoch:'epoch-1'}});
  const seed=async(n=5)=>{for(let i=0;i<n;i++)await db.doc('bitacora/e'+i).set({createdAt:'2026-07-01T00:00:00Z',actorId:'fictional-author',action:'fixture',entityId:'fictional-'+i,snapshot:{content:'FICTITIOUS_PAYLOAD'}});};
  const versions=async()=>Object.fromEntries((await db.collection('bitacora').get()).docs.map(d=>[d.id,d.updateTime.toDate().toISOString()]));
  let tick=0;
  const finish=async(worker)=>{let r;for(let i=0;i<20;i++){r=await worker.run({eventId:id+'-continuation-'+tick++});if(['COMPLETE','COMPLETE_WITH_BLOCKERS'].includes(r.state))return r;assert.equal(r.state,'CONTINUE',JSON.stringify(r));}throw Error('No completion');};
  try{await fn({db,control,progress,options,seed,versions,finish,advance:n=>clock+=n});results.push({id,state:'PASS'});}
  catch(e){results.push({id,state:'FAIL',error:e.stack});process.exitCode=1;}
  finally{await db.terminate();}
  await writeFile(join(folder,'results.json'),JSON.stringify({scope:'Only affected audit batch worker; fictitious isolated Firestore',results},null,2));
 }
 await test('MULTIPLE_BATCHES_CANONICAL_NO_REWRITE_RETRY_AND_DAILY_GATE',async x=>{
  await x.seed(7);const ref=x.db.doc('bitacora/e0');await ref.set(minimalAudit((await ref.get()).data(),'e0'));const before=await x.versions();
  const worker=createAuditRetention(x.db,x.options),r=await x.finish(worker);assert.equal(r.counts.scanned,7);assert.equal(r.counts.minimized,6);assert.equal(r.counts.unchanged,1);
  assert.equal((await x.versions()).e0,before.e0);const checkpoint=await x.progress.get(),v=await x.versions();
  const receipts=await x.db.collection('operaciones_r04').where('kind','==','R04_AUDIT_BATCH').get();assert.equal(receipts.size,4);assert(receipts.docs.every(s=>s.data().state==='VERIFIED'));assert(!JSON.stringify(receipts.docs.map(s=>s.data())).includes('FICTITIOUS_PAYLOAD'));
  assert.equal((await worker.run({eventId:'MULTIPLE_BATCHES_CANONICAL_NO_REWRITE_RETRY_AND_DAILY_GATE-continuation-3'})).state,'REPLAY');
  assert.equal((await worker.run({eventId:'future-tick'})).state,'NOT_DUE');assert.deepEqual(await x.versions(),v);assert((await x.progress.get()).updateTime.isEqual(checkpoint.updateTime));
  x.advance(86400000);const again=await x.finish(worker);assert.equal(again.counts.minimized,0);assert.equal(again.counts.unchanged,7);assert.deepEqual(await x.versions(),v);
 });
 await test('LOST_COMMIT_ACK_PERSISTENT_CONTINUATION_NO_DUPLICATE_EFFECT',async x=>{
  await x.seed();const crashing=createAuditRetention(x.db,{...x.options,afterCommit:async()=>{throw Error('FICTIONAL_INTERRUPTION');}});
  await assert.rejects(crashing.run({eventId:'lost-ack'}),/FICTIONAL_INTERRUPTION/);const p=(await x.progress.get()).data(),v=await x.versions();assert.equal(p.counts.minimized,2);assert.equal((await x.db.doc(p.pendingReceipt).get()).data().state,'COMMITTED');
  const worker=createAuditRetention(x.db,x.options);assert.equal((await worker.run({eventId:'lost-ack'})).state,'BUSY');x.advance(91000);
  const resumed=await worker.run({eventId:'lost-ack'});assert.equal(resumed.state,'CONTINUE');assert.equal((await x.versions()).e0,v.e0);const done=await x.finish(worker);assert.equal(done.counts.minimized,5);assert.equal(done.counts.scanned,5);
 });
 await test('CONCURRENCY_ONE_LEASE_ONE_PROGRESS',async x=>{
  await x.seed();const arrived=gate(),release=gate();const first=createAuditRetention(x.db,{...x.options,beforeBatch:async()=>{arrived.resolve();await release.promise;}}).run({eventId:'owner'});
  await arrived.promise;assert.equal((await createAuditRetention(x.db,x.options).run({eventId:'competitor'})).state,'BUSY');release.resolve();assert.equal((await first).counts.minimized,2);
  assert.equal((await x.progress.get()).data().batch,1);
 });
 await test('DISABLE_DURING_EXECUTION_NO_NEW_EFFECT_OR_RECEIPT_WRITE',async x=>{
  await x.seed();let checkpointVersion,receiptVersion;
  const worker=createAuditRetention(x.db,{...x.options,afterCommit:async committed=>{
   await x.control.update({'r04.auditRetention':false,'r04.auditRetentionEpoch':'revoked'});
   checkpointVersion=(await x.progress.get()).updateTime;receiptVersion=(await x.db.doc(committed.receipt).get()).updateTime;
  }});const result=await worker.run({eventId:'disable-after-commit'});assert.equal(result.state,'DISABLED');const p=(await x.progress.get()).data();assert.equal(p.counts.minimized,2);assert(p.pendingReceipt);
  assert((await x.progress.get()).updateTime.isEqual(checkpointVersion));assert((await x.db.doc(p.pendingReceipt).get()).updateTime.isEqual(receiptVersion));
  const before=await x.versions();assert.equal((await createAuditRetention(x.db,x.options).run({eventId:'disabled-entry'})).state,'DISABLED');assert.deepEqual(await x.versions(),before);
  await x.control.update({'r04.auditRetention':true,'r04.auditRetentionEpoch':'epoch-2'});const done=await x.finish(createAuditRetention(x.db,x.options));assert.equal(done.counts.minimized,5);
 });
 await test('AUTHORIZATION_EPOCH_FENCES_OLD_EXECUTOR_BEFORE_TRANSACTION_EFFECTS',async x=>{
  await x.seed();const arrived=gate(),release=gate();const old=createAuditRetention(x.db,{...x.options,beforeBatch:async()=>{arrived.resolve();await release.promise;}}).run({eventId:'old-authorization'});await arrived.promise;
  await x.control.update({'r04.auditRetention':false,'r04.auditRetentionEpoch':'revoked'});
  await x.control.update({'r04.auditRetention':true,'r04.auditRetentionEpoch':'epoch-2'});
  const done=await x.finish(createAuditRetention(x.db,x.options)),v=await x.versions(),p=await x.progress.get();release.resolve();assert.equal((await old).state,'AUTHORIZATION_CHANGED');assert.equal(done.counts.minimized,5);assert.deepEqual(await x.versions(),v);assert((await x.progress.get()).updateTime.isEqual(p.updateTime));
 });
 await test('LEASE_TAKEOVER_FENCES_LATE_EXECUTOR',async x=>{
  await x.seed();const arrived=gate(),release=gate();const old=createAuditRetention(x.db,{...x.options,beforeBatch:async()=>{arrived.resolve();await release.promise;}}).run({eventId:'old-lease'});await arrived.promise;x.advance(91000);
  await x.finish(createAuditRetention(x.db,x.options));const v=await x.versions();release.resolve();assert.equal((await old).state,'STALE_EXECUTOR');assert.deepEqual(await x.versions(),v);
 });
 await test('EXPIRED_DELETE_COMMIT_AND_LOST_ACK_VERIFY_ABSENCE',async x=>{
  await x.db.doc('bitacora/expired').set({createdAt:'2026-01-14T17:00:00Z',actorId:'fictional',action:'event'});
  const first=createAuditRetention(x.db,{...x.options,afterCommit:async()=>{throw Error('LOST_ACK');}});await assert.rejects(first.run({eventId:'expire'}),/LOST_ACK/);
  assert(!(await x.db.doc('bitacora/expired').get()).exists);const p=(await x.progress.get()).data();assert.equal(p.counts.deleteCommitted,1);assert.equal(p.counts.deleteVerified,0);x.advance(91000);
  const done=await x.finish(createAuditRetention(x.db,x.options));assert.equal(done.counts.deleteCommitted,1);assert.equal(done.counts.deleteVerified,1);
 });
 await test('POSTCOMMIT_DISCREPANCY_STOPS_ADVANCE',async x=>{
  await x.seed();const result=await createAuditRetention(x.db,{...x.options,afterCommit:async()=>{await x.db.doc('bitacora/e0').update({description:'FICTITIOUS_CONCURRENT_CHANGE'});}}).run({eventId:'discrepancy'});
  assert.equal(result.state,'DISCREPANCY');assert.equal((await x.progress.get()).data().state,'DISCREPANCY');const v=await x.versions();assert.equal((await createAuditRetention(x.db,x.options).run({eventId:'blocked'})).state,'DISCREPANCY');assert.deepEqual(await x.versions(),v);
 });
 await test('BUDGET_EXHAUSTED_NO_BATCH_WRITES',async x=>{
  await x.seed();const v=await x.versions();const r=await createAuditRetention(x.db,{...x.options,beforeBatch:async()=>x.advance(31000)}).run({eventId:'budget'});assert.equal(r.state,'TIME_BUDGET');assert.deepEqual(await x.versions(),v);assert.equal((await x.progress.get()).data().batch,0);
 });
 await test('PRODUCTION_BATCH_LIMIT_MULTIPLE_ATOMIC_COMMITS',async x=>{
  const seed=x.db.batch();for(let i=0;i<201;i++)seed.set(x.db.doc('bitacora/p'+String(i).padStart(3,'0')),{createdAt:'2026-07-01T00:00:00Z',actorId:'fictional',action:'fixture',snapshot:{payload:'FICTITIOUS_PAYLOAD'}});await seed.commit();
  const result=await createAuditRetention(x.db,{...x.options,batchSize:100,maxBatches:5}).run({eventId:'production-batch-size'});assert.equal(result.state,'COMPLETE');assert.equal(result.counts.minimized,201);assert.equal(result.batch,3);
  const receipts=await x.db.collection('operaciones_r04').where('kind','==','R04_AUDIT_BATCH').get();assert(receipts.docs.every(s=>s.data().state==='VERIFIED'&&s.data().items.length<=100));
  assert(receipts.docs.every(s=>s.data().items.every(i=>Number.isInteger(i.beforeVersion.nanoseconds))));
 });
 await test('TEN_MONTHS_MINIMAL_FIELDS_AND_SPECIFIC_BLOCKS',async x=>{
  await x.db.doc('bitacora/no-date').set({actorId:'fictional',action:'event',snapshot:{secret:'FICTITIOUS_PAYLOAD'}});
  await x.db.doc('bitacora/authority').set({module:'usuarios',action:'deleteUser',createdAt:'2026-07-01T00:00:00Z',entityId:'fictional',changes:[{before:{name:'FICTITIOUS_PAYLOAD'}}]});
  await x.db.doc('bitacora/children').set({createdAt:'2025-01-01T00:00:00Z',actorId:'fictional',action:'event'});await x.db.doc('bitacora/children/child/x').set({fixture:true});
  const r=await x.finish(createAuditRetention(x.db,x.options));assert.equal(r.counts.blocked,3);assert.equal(r.counts.deleteCommitted,0);assert.equal((await x.db.doc('bitacora/no-date').get()).data().createdAt,undefined);
  assert.equal((await x.db.doc('bitacora/no-date').get()).data().snapshot,undefined);assert((await x.db.doc('bitacora/authority').get()).data().changes[0].before);
 });
});
console.log(JSON.stringify({passed:results.filter(r=>r.state==='PASS').length,failed:results.filter(r=>r.state==='FAIL').length,results},null,2));
