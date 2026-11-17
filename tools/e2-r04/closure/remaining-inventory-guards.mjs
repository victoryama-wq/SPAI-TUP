// Only the missing inventory/substitute variants. No deletion/executor adapters.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,profile,row} from '../c05-plan/fixtures.mjs';
import {interpret} from '../c05-plan/wire.mjs';
import {inventory as classifyCycle} from '../c05-plan/inventory.mjs';
const req=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const C=req('./r04/copy-coordination'),{scanTransaction,MAX_DOCUMENTS}=req('./shared/transaction-scan');
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const custody=resolve(root,'.local/copy-closure/run-fAAreB/simulated-custody'),[planSha]=await readdir(custody);
const m=JSON.parse(await readFile(join(custody,planSha,'manifiesto.json'),'utf8'));
const bytes=await readFile(join(custody,planSha,'copia.json')),copy=JSON.parse(bytes),digest=b=>createHash('sha256').update(b).digest('hex');
await mkdir(join(root,'.local/inventory-guards'),{recursive:true});const folder=await mkdtemp(join(root,'.local/inventory-guards/run-'));
const results=[],traces=[];let fatal,app;
const selected=process.env.R04_CLOSURE_CASES?new Set(process.env.R04_CLOSURE_CASES.split(',')):null;
const actor={uid:'systems-inventory-fixture'};
async function test(id,fn){if(selected&&!selected.has(id))return;try{results.push({id,status:'PASS_LOCAL',observed:await fn()});}catch(e){results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));}
// Fault injection wraps only this owned database's transaction reads; production
// code, Rules and artifacts are not patched and no failed census is reused.
function readFault(db,intercept){return new Proxy(db,{get(target,key){if(key==='runTransaction')return callback=>target.runTransaction(tx=>callback(new Proxy(tx,{get(t,k){if(k==='get')return async ref=>intercept(ref,await t.get(ref));const v=t[k];return typeof v==='function'?v.bind(t):v;}})));const v=target[key];return typeof v==='function'?v.bind(target):v;}});}
function archive(i){const id='page-'+String(i).padStart(3,'0');return{id,data:{assignmentId:'assignment-'+id,originalPath:'asignaciones/assignment-'+id,generation:'generation-'+id,schemaVersion:1,revision:1,state:'RECOVERABLE',deletedAt:new Date(Date.now()-86400000).toISOString(),snapshot:{cycle:'27-1',program:'ADM',group:'27-1 ADM 11 01',subjectId:'fixture',moodleId:id,revision:1,status:'EN_REVISION'}}};}
try{await withFirestoreLab(folder,async lab=>{
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'missing-inventory-variants');
 await test('CLOSE-02-GRAPH',async()=>{
  const source=lab.source('c05-inventory-graph',{pageSize:32});
  const extra=Array.from({length:205},(_,i)=>row('notificaciones/page-'+String(i).padStart(3,'0'),{entity:'asignaciones',entityId:'ultimo'}));
  const inverse='notificaciones/zzzzz-last-inverse',child='asignaciones/base/unsupported/fragment';
  await source.fixtures.create([...scenario(source.read.namespace),...extra,row(inverse,{entity:'solicitudes_sistemas',entityId:'id-anterior',emailStatus:'ENTREGADO_SIMULADO'}),row(child,{cycle:'26-3',payload:'Contenido ficticio no soportado'})]);
  const cut=await source.read.scan(),graph=classifyCycle(cut,input),entry=p=>graph.entries.find(e=>e.path===p);
  assert.ok(cut.rows.some(r=>r.path===child));assert.equal(entry(inverse).classification,'ARCHIVAR');
  assert.equal(entry('asignaturas/DEMO101').classification,'CONSERVAR');assert.equal(entry('asignaciones/ultimo').classification,'CONSERVAR');
  assert.equal(entry(child).classification,'BLOQUEAR');assert.ok(graph.blockers.length);
  await writeFile(join(folder,'graph.json'),JSON.stringify({pages:cut.pages,entries:graph.entries,blockers:graph.blockers},null,2));
  return{records:cut.rows.length,pages:cut.pages,lastPageInverse:inverse,inverse:entry(inverse),unsupportedSubcollection:entry(child),globalsNotTargets:true,planNotAuthorized:true,scope:'C05 typed source graph; not a claim of arbitrary storage replica coverage'};
 });
 await test('CLOSE-03-PAGE-FAILURE',async()=>{
  const db=getFirestore(app,'c05-page-failure');await db.doc('usuarios/'+actor.uid).set({...profile,authUid:actor.uid});
  for(let i=0;i<205;i+=100){const batch=db.batch();for(let j=i;j<Math.min(205,i+100);j++){const a=archive(j);batch.create(db.doc('recuperacion_asignaciones/'+a.id),a.data);}await batch.commit();}
  let failedPage=false;const failing=readFault(db,(_q,snap)=>{if(snap.docs?.[0]?.ref.parent.path==='recuperacion_asignaciones'){traces.push({first:snap.docs[0].id,last:snap.docs.at(-1).id,size:snap.size});if(snap.docs[0].id==='page-200'){failedPage=true;throw Error('INVENTARIO_INCOMPLETO: fallo simulado de segunda página');}}return snap;});
  await assert.rejects(C.createCopyCoordinator(failing,{custodyRoot:custody}).inventory(actor),/INVENTARIO_INCOMPLETO/);assert.ok(failedPage);
  assert.equal((await db.collection('r04_copy_catalog').get()).size,0);assert.equal((await db.collection('r04_copy_jobs').get()).size,0);
  const positive=await C.createCopyCoordinator(db,{custodyRoot:custody}).inventory(actor);assert.equal(positive.count,205);assert.ok(positive.copies.some(c=>c.sourcePath.endsWith('page-204')));
  return{fault:'second real emulator page rejected by harness',noPartialCatalogOrJob:true,positiveCopies:205,lastPagePresent:true};
 });
 await test('CLOSE-03-CAPACITY',async()=>{
  // Exact production scanner, synthetic query adapter; no 10,001-row write or
  // false claim of a Firestore load/performance test.
  const docs=Array.from({length:MAX_DOCUMENTS+1},(_,i)=>({ref:{path:'fixture/'+String(i).padStart(5,'0')},data:()=>({i})}));
  const queries=[];const q=(offset=0,n=200)=>({orderBy:()=>q(offset,n),startAfter:d=>q(docs.indexOf(d)+1,n),limit:x=>({offset,n:x})});
  const tx={get:async({offset,n})=>{const page=docs.slice(offset,offset+n);queries.push({offset,size:page.length});return{docs:page,size:page.length};}};
  await assert.rejects(scanTransaction(tx,q()),e=>e.code==='resource-exhausted'&&/INVENTARIO_EXCEDE_PRESUPUESTO/.test(e.message));assert.equal(queries.at(-1).offset,10000);
  const control={get:async({offset,n})=>{const page=docs.slice(0,MAX_DOCUMENTS).slice(offset,offset+n);return{docs:page,size:page.length};}};
  assert.equal((await scanTransaction(control,q())).size,MAX_DOCUMENTS);
  return{limit:MAX_DOCUMENTS,rejected:MAX_DOCUMENTS+1,positive:MAX_DOCUMENTS,pages:queries.length,scope:'unit fault/capacity model using the production scanner, not infrastructure capacity'};
 });
 for(const variant of ['incomplete','inaccessible','incompatible','valid'])await test('CLOSE-14-'+variant.toUpperCase(),async()=>{
  const db=getFirestore(app,'c05-substitute-'+variant);await db.doc('usuarios/'+actor.uid).set({...profile,authUid:actor.uid});
  const meta={id:m.cycle.id,code:m.cycle.code,jobId:'fixture-completed-'+variant,planSha,copySha:m.artifact.sha256,retiredAt:new Date(Date.now()-86400000).toISOString()};
  const originals=copy.records.filter(r=>r.path.startsWith('recuperacion_asignaciones/'));
  await Promise.all([db.doc('ciclos_retirados/id_'+meta.id).set(meta),db.doc('ciclos_retirados/code_'+meta.code).set(meta),db.doc('r04_control/c05-laboratory-job-'+meta.jobId).set({jobId:meta.jobId,status:'COMPLETADO',cycle:m.cycle,planId:m.planId,planSha,copySha:m.artifact.sha256,total:2,cursor:3,finishedAt:meta.retiredAt}),...originals.map(r=>db.doc(r.path).set(interpret(r.fields)))]);
  let service=C.createCopyCoordinator(db,{custodyRoot:custody});const list=await service.inventory(actor),p=list.copies.find(c=>c.kind==='CYCLE_PACKAGE'),individual=list.copies.find(c=>c.kind==='INDIVIDUAL');assert.ok(p&&individual);
  const job={jobId:'fixture-substitute-'+variant,manifestHash:C.hash(variant),copyIds:[p.copyId]};await service.prepare(actor,job);
  if(variant==='incomplete'){const d=(await db.doc(individual.sourcePath).get()).data();delete d.snapshot.group;await db.doc(individual.sourcePath).set(d);await db.doc('r04_copy_catalog/'+individual.copyId).set(C.archiveDescriptor(individual.sourcePath.split('/')[1],d));}
  if(variant==='incompatible')await db.doc('r04_copy_catalog/'+individual.copyId).update({restoreRoute:'unsupported-fixture'});
  if(variant==='inaccessible')service=C.createCopyCoordinator(readFault(db,(ref,snap)=>{if(ref.path===individual.sourcePath)throw Error('SIMULATED_PRIVATE_SOURCE_UNAVAILABLE');return snap;}),{custodyRoot:custody});
  const command={...job,reason:'Prueba aislada de preservación individual',confirmed:true};let rejection;
  if(variant==='valid'){const r=await service.reserve(actor,command);assert.equal(r.state,'RESERVED');await service.cancelBeforeDispatch(actor,job.jobId);}
  else{await assert.rejects(service.reserve(actor,command),e=>{rejection=e.message;return /COPY_INDIVIDUAL_PROTECTED|SIMULATED_PRIVATE_SOURCE_UNAVAILABLE/.test(e.message);});assert.equal((await db.doc('r04_copy_jobs/'+job.jobId).get()).data().state,'PREPARED');assert.equal((await db.doc('r04_copy_gates/'+p.copyId).get()).exists,false);}
  const kept=(await db.doc(individual.sourcePath).get()).data();assert.equal(kept.deletedAt,interpret(originals.find(r=>r.path===individual.sourcePath).fields).deletedAt);
  assert.equal(digest(await readFile(join(custody,planSha,'copia.json'))),digest(bytes));
  return{variant,rejection:rejection??null,originalDeadlineSourceUnchanged:true,packageUnchanged:true,execution:false,positiveExplicitCancellation:variant==='valid'};
 });
 },{realRules:true});}catch(e){fatal=e.stack;}finally{if(app)await deleteApp(app);}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),baseSha:'347097660b6d31d71a7c18807930e679a23751ad',testSha256:digest(await readFile(new URL(import.meta.url))),results,traces,fatal:fatal??null,live4225Contacted:false,realDestruction:false,limits:['Fixtures only; injected read faults explicitly identified','No executor or deletion dispatch','Graph tests do not certify arbitrary institutional media or all schemas','No human acceptance or R04 closure']},null,2));
console.log(JSON.stringify({folder,pass:results.filter(r=>r.status==='PASS_LOCAL').length,fail:results.filter(r=>r.status==='FAIL').length,fatal:fatal??null}));if(fatal||results.length!==(selected?.size??7)||results.some(r=>r.status==='FAIL'))process.exitCode=1;
