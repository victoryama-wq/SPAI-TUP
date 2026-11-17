// Remaining exact DCOPY-02/09 variants; local owned emulator and existing
// synthetic verified artifact. No executor, filesystem deletion or demo access.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {profile} from '../c05-plan/fixtures.mjs';
const req=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const C=req('./r04/copy-coordination'),{createRetiredCycleQuery}=req('./r04/retired-cycle-query');
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const custody=resolve(root,'.local/copy-closure/run-fAAreB/simulated-custody'),[planSha]=await readdir(custody);
const m=JSON.parse(await readFile(join(custody,planSha,'manifiesto.json'),'utf8'));
const copyBytes=await readFile(join(custody,planSha,'copia.json')),digest=b=>createHash('sha256').update(b).digest('hex');
await mkdir(join(root,'.local/census-window'),{recursive:true});const folder=await mkdtemp(join(root,'.local/census-window/run-'));
const results=[],actor={uid:'systems-last-fixture'};let fatal,app;
async function test(id,fn){try{results.push({id,status:'PASS_LOCAL',observed:await fn()});}catch(e){results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));}
try{await withFirestoreLab(folder,async lab=>{
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'last-census-window');
 await test('CLOSE-02-LAST-DERIVED',async()=>{
  const db=getFirestore(app,'c05-last-derived'),observed={},pages=[];
  await db.doc('usuarios/'+actor.uid).set({...profile,authUid:actor.uid});
  const archive={schemaVersion:1,assignmentId:'last-parent',originalPath:'asignaciones/last-parent',generation:'g1',revision:1,state:'RECOVERABLE',deletedAt:new Date(Date.now()-86400000).toISOString(),snapshot:{cycle:'27-1',program:'ADM',status:'EN_REVISION',group:'27-1 ADM 11 01',revision:1,moodleId:'LAST-PARENT'}};
  await db.doc('recuperacion_asignaciones/last-parent').set(archive);
  const parent=(await C.createCopyCoordinator(db,{custodyRoot:custody}).inventory(actor)).copies[0];
  for(let offset=0;offset<205;offset+=100){const b=db.batch();for(let i=offset;i<Math.min(205,offset+100);i++){
   const id='temporary-'+String(i).padStart(3,'0'),o={schema:1,kind:'TEMPORARY',generation:'g1',storageGeneration:'v1',contentHash:C.hash('fixture-'+i),locationId:C.hash('location-'+i),mode:'SIMULATED_MARKER',available:true,verified:true,parentCopyId:parent.copyId,parentBindingHash:parent.bindingHash};
   observed[id]=o;b.create(db.doc('r04_copy_derivatives/'+id),{...o,observationHash:C.hash(o)});
  }await b.commit();}
  const monitored=new Proxy(db,{get(t,k){if(k==='runTransaction')return fn=>t.runTransaction(tx=>fn(new Proxy(tx,{get(x,n){if(n==='get')return async q=>{const s=await x.get(q);if(s.docs?.[0]?.ref.parent.path==='r04_copy_derivatives')pages.push({first:s.docs[0].id,last:s.docs.at(-1).id,size:s.size});return s;};const v=x[n];return typeof v==='function'?v.bind(x):v;}})));const v=t[k];return typeof v==='function'?v.bind(t):v;}});
  const census=await C.createCopyCoordinator(monitored,{custodyRoot:custody,readDerived:async id=>observed[id]}).inventory(actor);
  assert.equal(census.count,206);const last=census.copies.find(x=>x.copyId==='temporary-204');assert.equal(last.kind,'TEMPORARY');assert.equal(last.parentCopyId,parent.copyId);assert.equal(last.retainUntil,parent.retainUntil);
  assert.ok(pages.some(p=>p.first==='temporary-200'&&p.last==='temporary-204'&&p.size===5));
  assert.equal((await db.collection('r04_copy_jobs').get()).size,0);
  await writeFile(join(folder,'derived-pages.json'),JSON.stringify({pages,copies:census.copies},null,2));
  return{count:census.count,lastCopy:last.copyId,parent:last.parentCopyId,pages,originalRetentionPreserved:true,scope:'205 typed simulated temporal copies; not physical provider replicas'};
 });
 await test('CLOSE-09-RETENTION-WINDOW',async()=>{
  const db=getFirestore(app,'c05-retention-window'),day=86400000,retired=Date.now()-59*day,retiredAt=new Date(retired).toISOString();let clock=retired+59*day;
  const meta={id:m.cycle.id,code:m.cycle.code,jobId:'retired-clock-fixture',planSha,copySha:m.artifact.sha256,retiredAt};
  const job={jobId:meta.jobId,status:'COMPLETADO',cycle:m.cycle,planId:m.planId,planSha,copySha:m.artifact.sha256,total:2,cursor:3,finishedAt:retiredAt};
  const marker='ciclos_retirados/id_'+meta.id,alias='ciclos_retirados/code_'+meta.code,win='consultas_ciclos_retirados/'+meta.id;
  await Promise.all([db.doc('usuarios/'+actor.uid).set({...profile,authUid:actor.uid}),db.doc(marker).set(meta),db.doc(alias).set(meta),db.doc('r04_control/c05-laboratory-job-'+meta.jobId).set(job)]);
  const control=C.createCopyCoordinator(db,{custodyRoot:custody,nowMillis:()=>clock}),query=createRetiredCycleQuery(db,{custodyRoot:custody,nowMillis:()=>clock});
  const census=await control.inventory(actor);assert.equal(census.copies.length,1);assert.equal(Date.parse(census.copies[0].retainUntil),retired+60*day);
  const call=action=>query(actor,{action,cycleId:meta.id});const opened=await call('open');assert.equal(Date.parse(opened.expiresAt),retired+60*day);
  const saved=(await db.doc(win).get()).data();clock+=1000;assert.equal((await call('open')).expiresAt,opened.expiresAt);await call('page');
  clock=retired+60*day-1;await call('check');const boundaries=[];
  for(const at of [retired+60*day,retired+61*day]){clock=at;for(const action of ['open','page','check']){await assert.rejects(call(action),/PLAZO_VENCIDO/);boundaries.push({at:new Date(clock).toISOString(),action,denied:true});}const c=await control.inventory(actor);assert.equal(c.copies[0].retainUntil,census.copies[0].retainUntil);}
  assert.deepEqual((await db.doc(win).get()).data(),saved);assert.equal((await db.collection('r04_copy_jobs').get()).size,0);
  const missing={...meta};delete missing.retiredAt;const bad=[];
  for(const [variant,value]of [['missing',missing],['contradictory',{...meta,retiredAt:new Date(retired+1).toISOString()}]]){
   await db.doc(marker).set(value);await assert.rejects(call('open'),/FECHA_RETIRO_INVALIDA/);await assert.rejects(control.inventory(actor),/COPY_RETIREMENT_IDENTITY_INVALID/);bad.push(variant);
  }
  await db.doc(marker).set(meta);assert.equal(digest(await readFile(join(custody,planSha,'copia.json'))),digest(copyBytes));assert.deepEqual((await db.doc(win).get()).data(),saved);
  return{retiredAt,openedAt:opened.openedAt,expiresAt:opened.expiresAt,boundaries,invalidDatesBlocked:bad,windowUnchanged:true,artifactUnchanged:true,createdDestructionJobs:0,controlClock:true};
 });
 },{realRules:true});}catch(e){fatal=e.stack;}finally{if(app)await deleteApp(app);}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),baseSha:'347097660b6d31d71a7c18807930e679a23751ad',testSha256:digest(await readFile(new URL(import.meta.url))),results,fatal:fatal??null,live4225Contacted:false,realDestruction:false},null,2));
console.log(JSON.stringify({folder,pass:results.filter(r=>r.status==='PASS_LOCAL').length,fatal:fatal??null}));if(fatal||results.length!==2||results.some(r=>r.status==='FAIL'))process.exitCode=1;
