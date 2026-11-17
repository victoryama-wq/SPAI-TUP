// Owned emulator + newly generated custody files only. Synthetic verified
// metadata exercises endpoint guards; this is not a new restoration acceptance.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,lstat,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {row,profile} from '../c05-plan/fixtures.mjs';
import {fixtureCycleDeletion} from './retired-fixture-delete.mjs';
const req=createRequire(join(root,'functions/package.json')),admin=req('firebase-admin'),{getFirestore}=req('firebase-admin/firestore');
const C=req('./r04/copy-coordination'),{selectionBinding}=req('./r04/retired-cycle-artifact');
const hash=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const fp=v=>hash(canonical(v)),schema='spai-r04-c05-retirement-plan/v1';
const parent=join(root,'verification/rectificacion-20261113');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'cycle-copy-')),custody=join(folder,'custody');
const results=[];let app,n=0;const test=async(id,f)=>{try{await f();results.push({id,status:'PASS'});}catch(e){results.push({id,status:'FAIL',error:e.stack});process.exitCode=1;}};
try{await withFirestoreLab(folder,async lab=>{
 assert.notEqual(lab.ports.origin,60080);Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:1',SPAI_LOCAL_MODE:'true'});
 app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'cycle-copy-'+randomUUID());const db=getFirestore(app,'cycle-copy-'+randomUUID());
 const uid='copy-systems',token='own-fixture-token',auth={async verifyIdToken(t){assert.equal(t,token);return{uid};}};
 await db.doc('usuarios/'+uid).set({...profile,authUid:uid,name:'Sistemas fixture'});
 async function fixture({member=false,independent=true,missingDate=false}={}){
  n++;const cycle={id:'selected-'+n,code:'80-'+(n%10)},planId='fixture-plan-'+n,jobId='fixture-job-'+n,stamp=new Date().toISOString();
  const archive={schemaVersion:1,assignmentId:'member-'+n,originalPath:'asignaciones/member-'+n,generation:'generation-'+n,revision:1,state:'RECOVERABLE',deletedAt:missingDate?'':stamp,
   snapshot:{cycle:cycle.code,program:'ADM',group:cycle.code+' ADM 11 01',moodleId:'fixture-'+n,subjectId:'DEMO101',status:'EN_REVISION',revision:1}};
  const archiveId='archive-'+n,records=[row('ciclos/'+cycle.id,{...cycle,status:'Cerrado'})];if(member)records.push(row('recuperacion_asignaciones/'+archiveId,archive));
  const entries=records.map(r=>({path:r.path,copy:true,fieldsSha256:fp(r.fields)})),inventorySha256=fp(entries),source={namespace:'projects/demo-spai-r04-c05-plan-source/databases/fixture',readTime:stamp};
  const copy={schema,custody:'SIMULADA_LOCAL',planId,cycle,source:source.namespace,cut:stamp,inventorySha256,records},bytes=Buffer.from(JSON.stringify(copy)),copySha=hash(bytes);
  const m={schema,custody:'SIMULADA_LOCAL',state:'VERIFICADO_ENSAYO_LOCAL',planId,cycle,source,scanComplete:true,blockers:[],entries,inventorySha256,
   artifact:{file:'copia.json',sha256:copySha,bytes:bytes.length},counts:{documentosEnCopia:records.length},
   verification:{sourceSha256:'a'.repeat(64),restoredSha256:'a'.repeat(64),documents:records.length,destination:'projects/demo-spai-r04-c05-plan-target/databases/fixture'}};
  const planSha=fp(m),dir=join(custody,planSha);await mkdir(dir,{recursive:true});await writeFile(join(dir,'copia.json'),bytes);await writeFile(join(dir,'manifiesto.json'),JSON.stringify(m));
  const marker={...cycle,planSha,copySha,jobId,retiredAt:stamp},job={jobId,planId,cycle,status:'COMPLETADO',total:records.length,cursor:records.length+1,planSha,copySha,finishedAt:stamp};
  await db.doc('ciclos_retirados/id_'+cycle.id).set(marker);await db.doc('ciclos_retirados/code_'+cycle.code).set(marker);await db.doc('r04_control/c05-laboratory-job-'+jobId).set(job);
  if(member&&independent)await db.doc('recuperacion_asignaciones/'+archiveId).set(archive);
  const input={cycleId:cycle.id,operationId:'fixture-r04-delete-'+randomUUID(),selectionBinding:selectionBinding(marker),reason:'Eliminar exactamente la copia ficticia',confirmed:true};
  return {marker,archive,archiveId,input,file:join(dir,'copia.json'),copyId:C.copyIdForCycle(marker)};
 }
 const run=fixtureCycleDeletion({db,auth,custodyRoot:custody});
 const intact=async f=>{assert((await db.doc('ciclos_retirados/id_'+f.marker.id).get()).exists);assert.equal(hash(await readFile(f.file)),f.marker.copySha);};
 await test('RECT-COPY-UNKNOWN-DATE-PROTECTED',async()=>{const f=await fixture({member:true,missingDate:true});await assert.rejects(run(token,f.input),/COPIAS_INDIVIDUALES/);await intact(f);assert.equal((await db.doc('recuperacion_asignaciones/'+f.archiveId).get()).data().deletedAt,'');});
 await test('RECT-COPY-MISSING-INDEPENDENT-BLOCKED',async()=>{const f=await fixture({member:true,independent:false});await assert.rejects(run(token,f.input),/COPIAS_INDIVIDUALES/);await intact(f);});
 await test('RECT-COPY-PRESERVE-90D-RESUME-CONCURRENT',async()=>{const f=await fixture({member:true});let effects=0;const pause=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{afterReserve(){throw Error('FIXTURE_INTERRUPTED');}}});
  await assert.rejects(pause(token,f.input),/FIXTURE_INTERRUPTED/);await intact(f);
  await assert.rejects(db.runTransaction(tx=>C.archiveMutation(tx,db,f.archiveId,f.archive)),/PRESERVATION/);
  const statusInput={action:'status',cycleId:f.marker.id,operationId:f.input.operationId};assert.equal((await run(token,statusInput)).canResume,true);
  await db.doc('usuarios/'+uid).update({status:'Inactivo'});await assert.rejects(run(token,{...statusInput,action:'resume'}),/SISTEMAS/);await intact(f);await db.doc('usuarios/'+uid).update({status:'Activo'});
  const resumed=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{afterUnlink(){effects++;}}});
  const outcome=await Promise.allSettled([resumed(token,{...statusInput,action:'resume'}),resumed(token,{...statusInput,action:'resume'})]);
  assert(outcome.some(r=>r.status==='fulfilled'&&r.value.status==='VERIFICADO'));assert.equal(effects,1);assert.equal((await run(token,statusInput)).status,'VERIFICADO');
  assert.deepEqual((await db.doc('recuperacion_asignaciones/'+f.archiveId).get()).data(),f.archive);
  assert.equal((await db.doc(C.COL.gates+'/'+C.copyIdForArchive(f.archiveId)).get()).data().preservationOwner,null);
  assert.equal((await db.doc('bitacora/'+f.input.operationId).get()).data().metadata.preservedCopyIds[0],C.copyIdForArchive(f.archiveId));
 });
 await test('RECT-COPY-RESTORED-MEMBER-BLOCKED',async()=>{const f=await fixture({member:true});await db.doc(f.archive.originalPath).set({generation:f.archive.generation});await assert.rejects(run(token,f.input),/RESTAURADA/);await intact(f);});
 await test('RECT-COPY-READER-AND-UNKNOWN-SCHEMA',async()=>{const f=await fixture();let ticket;await db.runTransaction(async tx=>{ticket=await C.beginRead(tx,db,f.copyId,uid);});await assert.rejects(run(token,f.input),/LECTURAS/);await intact(f);await C.releaseRead(db,ticket);
  const r=db.doc(C.COL.readers+'/unknown-'+n);await r.set({copyId:f.copyId,state:'CLOSED',unknown:true});await assert.rejects(run(token,f.input),/LECTURAS/);await intact(f);});
 await test('RECT-COPY-GENERATION-CHANGED-DURING-PAUSE',async()=>{const f=await fixture(),pause=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{afterReserve(){throw Error('PAUSE');}}});await assert.rejects(pause(token,f.input),/PAUSE/);
  await db.doc('ciclos_retirados/id_'+f.marker.id).update({jobId:'changed-generation'});await assert.rejects(run(token,{...f.input,action:'resume'}),/COPIA_SELECCIONADA_CAMBIO/);assert.equal(hash(await readFile(f.file)),f.marker.copySha);});
 await test('RECT-COPY-POST-EFFECT-VERIFY-DOES-NOT-UNLINK',async()=>{const f=await fixture();let effects=0;const fail=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{afterUnlink(){effects++;throw Error('LOST_RESPONSE');}}});await assert.rejects(fail(token,f.input),/LOST_RESPONSE/);
  const probe={cycleId:f.marker.id,operationId:f.input.operationId};assert.equal((await run(token,{...probe,action:'status'})).canVerify,true);await assert.rejects(run(token,{...probe,action:'resume'}),/NO_REEJECUCION/);
  await db.doc('usuarios/'+uid).update({status:'Inactivo'});await assert.rejects(run(token,{...probe,action:'verify'}),/SISTEMAS/);assert((await db.doc('ciclos_retirados/id_'+f.marker.id).get()).exists);await db.doc('usuarios/'+uid).update({status:'Activo'});
  const out=await Promise.all([run(token,{...probe,action:'verify'}),run(token,{...probe,action:'verify'})]);assert(out.every(x=>x.status==='VERIFICADO'));assert.equal(effects,1);assert.equal((await db.collection('bitacora').where('entityId','==',f.marker.id).get()).size,1);
 });
 await test('RECT-COPY-PRIOR-EFFECT-FILE-PRESENT-UNKNOWN',async()=>{const f=await fixture();await db.doc('r04_control/cycle-delete-'+f.input.operationId).set({cycleId:f.marker.id,operationId:f.input.operationId,actor:{uid,name:'Sistemas fixture'},marker:f.marker,status:'EFECTO_INICIADO'});
  await assert.rejects(run(token,{...f.input,action:'verify'}),/RESULTADO_SIN_VERIFICAR/);await intact(f);await assert.rejects(run(token,{...f.input,action:'resume'}),/NO_REEJECUCION/);assert.equal((await run(token,{...f.input,action:'status'})).status,'RESULTADO_DESCONOCIDO');
 });
 await test('RECT-COPY-NO-EFFECT-PROOF-EXPLICIT-SAME-WORK-RESUME',async()=>{const f=await fixture();let effects=0;
  const stopped=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{beforeDispatch(){throw Error('PROCESS_INTERRUPTED_BEFORE_UNLINK');}}});
  await assert.rejects(stopped(token,f.input),/PROCESS_INTERRUPTED/);await intact(f);
  const probe={...f.input,action:'status'};assert.equal((await run(token,probe)).canResume,false);
  await assert.rejects(run(token,{...probe,action:'resume'}),/NO_REEJECUCION/);await intact(f);
  const proof=await run(token,{...probe,action:'verify'});assert.equal(proof.canResume,true);assert.match(proof.notice,/no eliminó/);await intact(f);
  const record=(await db.doc('r04_control/cycle-delete-'+f.input.operationId).get()).data();assert.equal(record.effectReceipt.result,'NO_EFFECT_PROVEN');assert.equal(record.status,'FALLO_SIN_EFECTO');
  await db.doc('usuarios/'+uid).update({status:'Inactivo'});await assert.rejects(run(token,{...probe,action:'resume'}),/SISTEMAS/);await intact(f);await db.doc('usuarios/'+uid).update({status:'Activo'});
  const freshHandler=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{afterUnlink(){effects++;}}});
  const out=await Promise.allSettled([freshHandler(token,{...probe,action:'resume'}),freshHandler(token,{...probe,action:'resume'})]);
  assert(out.some(r=>r.status==='fulfilled'&&r.value.status==='VERIFICADO'));assert.equal(effects,1);
  assert.equal((await run(token,probe)).status,'VERIFICADO');assert.equal((await db.collection('bitacora').where('entityId','==',f.marker.id).get()).size,1);
 });
 await test('RECT-COPY-VERIFY-FENCES-LATE-ORIGINAL-REQUEST',async()=>{const f=await fixture();let release,entered;const wait=new Promise(r=>release=r),start=new Promise(r=>entered=r);
  const delayed=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{async beforeDispatch(){entered();await wait;}}});
  const request=delayed(token,f.input).then(r=>({r}),e=>({e}));await start;await intact(f);
  const p=await run(token,{...f.input,action:'verify'});assert.equal(p.canResume,true);release();const old=await request;assert(old.e);await intact(f);
  assert.equal((await run(token,{...f.input,action:'resume'})).status,'VERIFICADO');
 });
 await test('RECT-COPY-PRESENT-BUT-REPLACED-NOT-NO-EFFECT',async()=>{const f=await fixture(),stopped=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{beforeDispatch(){throw Error('PAUSED');}}});
  await assert.rejects(stopped(token,f.input),/PAUSED/);const bytes=await readFile(f.file);await rename(f.file,f.file+'.original');await writeFile(f.file,bytes);
  await assert.rejects(run(token,{...f.input,action:'verify'}),/IDENTIDAD_FISICA_CAMBIO/);await intact(f);assert.equal((await run(token,{...f.input,action:'status'})).canResume,false);
 });
 const markerFor=(parentCopyId,kind='TEMPORARY')=>({schema:1,kind,generation:'derived-g1',storageGeneration:'physical-g1',contentHash:'1'.repeat(64),locationId:'2'.repeat(64),mode:'SIMULATED_MARKER',available:true,verified:true,parentCopyId,parentBindingHash:'3'.repeat(64),observationHash:'4'.repeat(64)});
 await test('RECT-COPY-DERIVATIVES-EXPLICIT-MISSING-EVIDENCE-NO-CASCADE',async()=>{const f=await fixture(),one=db.doc(C.COL.derived+'/temporary-fixture'),two=db.doc(C.COL.derived+'/replica-fixture');
  await one.set(markerFor(f.copyId));await two.set(markerFor(one.id,'REPLICA'));
  await assert.rejects(run(token,f.input),e=>/DERIVADOS_REQUIEREN_EVIDENCIA_FISICA/.test(e.message)&&/temporary-fixture/.test(e.message)&&/replica-fixture/.test(e.message)&&/generación derived-g1/.test(e.message));
  await intact(f);assert((await one.get()).exists&&(await two.get()).exists);
  // Separate fixture with no relation remains eligible: no blanket ban on cycles.
  const unrelated=await fixture();assert.equal((await run(token,unrelated.input)).status,'VERIFICADO');
 });
 await test('RECT-COPY-DERIVATIVE-APPEARS-AFTER-RESERVE',async()=>{const f=await fixture(),pause=fixtureCycleDeletion({db,auth,custodyRoot:custody,hooks:{afterReserve(){throw Error('PAUSED');}}});await assert.rejects(pause(token,f.input),/PAUSED/);
  const derived=db.doc(C.COL.derived+'/late-checkpoint');await derived.set(markerFor(f.copyId,'PROTECTED_CHECKPOINT'));
  await assert.rejects(run(token,{...f.input,action:'resume'}),/Evidencia protegida/);await intact(f);assert((await derived.get()).exists);
 });
 await test('RECT-COPY-DERIVATIVE-UNKNOWN-SCHEMA-NOT-EMPTY',async()=>{const f=await fixture(),unknown=db.doc(C.COL.derived+'/unknown-physical');await unknown.set({parentCopyId:f.copyId,mode:'FILE_PATH',locationId:'do-not-infer'});
  await assert.rejects(run(token,f.input),/INVENTARIO_DERIVADO_INCOMPLETO/);await intact(f);assert((await unknown.get()).exists);
 });
 },{realRules:true});}catch(e){results.push({id:'HARNESS',status:'FAIL',error:e.stack});process.exitCode=1;}finally{await app?.delete();}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',results,scope:'Owned emulator, real endpoint/transactions and new physical fixture files. Controlled token verifier. Synthetic verified artifact metadata; not a new restoration acceptance. No institutional connection.',demo4225Accessed:false},null,2));console.log(JSON.stringify({folder,results},null,2));
