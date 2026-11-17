// Focused service checks, fictional documents in one owned temporary emulator.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const root=fileURLToPath(new URL('../../../',import.meta.url)),req=createRequire(join(root,'functions/package.json'));
const folder=resolve(process.argv[2]);await mkdir(folder,{recursive:true});
const results=[];let java,app,log='';
async function port(){const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const p=s.address().port;await new Promise(ok=>s.close(ok));assert(![4225,60080,57001].includes(p));return p;}
async function test(id,fn){if(process.argv.includes('--spai-only')&&!id.startsWith('SPAI-'))return;try{const detail=await fn();results.push({id,status:'PASS',...detail});}catch(e){results.push({id,status:'FAIL',error:e.stack});process.exitCode=1;}}
try{
 const p=await port(),ws=await port();assert.notEqual(p,ws);
 java=spawn(process.env.SPAI_C05_JAVA,['-jar',process.env.SPAI_C05_FIRESTORE_JAR,'--host','127.0.0.1','--port',String(p),'--websocket_port',String(ws),'--project_id','demo-spai-tup','--single_project_mode','true','--single_project_mode_error','true','--rules',join(root,'tools/e2-r04/c05-plan/deny-client.rules')],
 {cwd:folder,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(GOOGLE_|FIREBASE_|GCLOUD_|CLOUDSDK_)/i.test(k)))}});
 for(const stream of [java.stdout,java.stderr])stream.on('data',b=>{log+=b.toString();});
 let startError;java.on('error',e=>{startError=e;});
 for(let i=0;i<200&&!log.includes('Dev App Server is now running');i++){if(startError)throw startError;if(java.exitCode!==null)throw Error(log);await delay(100);}
 assert(log.includes('Dev App Server is now running'),log);
 Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+p,SPAI_LOCAL_MODE:'true'});
 const {initializeApp,deleteApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore');
 app=initializeApp({projectId:'demo-spai-tup'},'course-reference-'+randomUUID());const db=getFirestore(app);
 let clock=Date.parse('2026-11-14T19:00:00Z');
 const {createR04Service,loadedRecoveryId}=req('./r04/service'),service=createR04Service(db,{nowMillis:()=>clock});
 const systems={uid:'fixture-systems'},coord={uid:'fixture-coord'};
 await db.doc('usuarios/'+systems.uid).set({status:'Activo',name:'Sistemas ficticio',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2});
 await db.doc('usuarios/'+coord.uid).set({status:'Activo',name:'Coordinación ficticia',baseRole:'COORDINACION_ACADEMICA',permissionSchemaVersion:2,permissions:{solicitudes:'EDIT',asignaciones:'EDIT'},scope:{programs:['FIC'],cycles:['*'],teachers:['*']}});
 await db.doc('ciclos/fictional-current').set({code:'29-2',status:'Captura',revision:1});
 await db.doc('ciclos/fictional-history').set({code:'29-1',status:'Cerrado',revision:1});
 await db.doc('grupos/fictional').set({fullGroup:'29-2 FIC 11 01',cycleCode:'29-2',programAbbreviation:'FIC',status:'Activo',modality:'Escolarizado'});
 await db.doc('asignaturas/FICTIONAL').set({status:'Activo'});
 let count=0;
 async function fixture({referenceCycle='29-1',deleted=false,reference=true,status='EN_REVISION'}={}){
  const id='fixture-'+(++count),moodleId='FIXTURE-COURSE-'+count,ref=db.doc('asignaciones/'+id);
  await ref.set({cycle:'29-2',program:'FIC',group:'29-2 FIC 11 01',subjectId:'FICTIONAL',teacherMoodleUser:'temporalmente_sin_docente',moodleId,status,revision:1,sourceAssignmentId:''});
  const other=db.doc('asignaciones/'+id+'-reference');
  if(reference)await other.set({cycle:referenceCycle,program:'FIC',group:referenceCycle+' FIC 12 01',moodleId:' '+moodleId.toLowerCase()+' ',status:'CARGADO_MOODLE',revision:1,deletedAt:deleted?'2026-11-01T00:00:00Z':null});
  let request;
  if(status==='EN_REVISION')request=await service.execute(coord,{action:'r04.delete.request',operationId:randomUUID(),targetId:id,expectedRevision:1,reason:'Solicitud exclusivamente ficticia',payload:{}});
  return {id,ref,other,request,moodleId};
 }
 const approve=(f,result='NO_EXISTE_MOODLE')=>service.execute(systems,{action:'r04.delete.resolve',operationId:randomUUID(),targetId:f.request.requestId,expectedRevision:1,expectedAssignmentRevision:2,reason:'Declaración ficticia controlada',payload:{decision:'APPROVE',result,confirmed:true,simulated:true}});
 async function stable(refs){return Promise.all(refs.map(async r=>{const s=await r.get();return {path:r.path,exists:s.exists,time:s.updateTime?.toDate().toISOString(),data:s.data()};}));}
 for(const referenceCycle of ['29-1','29-2'])await test('REFERENCE-'+referenceCycle,async()=>{
  const f=await fixture({referenceCycle}),refs=[f.ref,f.other,db.doc('solicitudes_baja_r04/'+f.request.requestId)],before=await stable(refs);
  let message='';await assert.rejects(approve(f),e=>{message=e.message;return e.code==='failed-precondition'&&message.includes(f.other.id)&&message.includes(referenceCycle)&&message.includes(referenceCycle==='29-1'?'Cerrado':'Captura')&&message.includes('Cargado en Moodle')&&message.includes('registra Pendiente')&&message.includes('no comprueba por sí solo');});
  assert.deepEqual(await stable(refs),before);assert.equal((await db.collection('recuperacion_asignaciones').where('assignmentId','==',f.id).get()).size,0);
  return {message,assignmentRequestAndReferenceUnchanged:true};
 });
 await test('SELF-AND-ALREADY-DELETED-REFERENCE-EXCLUDED',async()=>{
  const f=await fixture({deleted:true}),before=await stable([f.other]);await approve(f);
  assert.equal((await f.ref.get()).exists,false);assert.deepEqual(await stable([f.other]),before);
  const copies=await db.collection('recuperacion_asignaciones').where('assignmentId','==',f.id).get();assert.equal(copies.size,1);assert.equal(copies.docs[0].data().retentionDays,30);
  return {recoverableDeletionConfirmedOnlyInEmulator:true};
 });
 await test('PENDING-VERIFICATION-CANNOT-APPROVE',async()=>{
  const f=await fixture({reference:false}),before=await stable([f.ref]);await assert.rejects(approve(f,'PENDIENTE_VERIFICACION_RETIRO'),/Verificación o confirmación/);assert.deepEqual(await stable([f.ref]),before);
 });
 await test('FOLLOW-UP-AND-REJECTION-AVAILABLE-WITH-REFERENCE',async()=>{
  const f=await fixture(),before=await stable([f.other]);
  const follow=await service.execute(systems,{action:'r04.delete.resolve',operationId:randomUUID(),targetId:f.request.requestId,expectedRevision:1,expectedAssignmentRevision:2,reason:'Referencia histórica por aclarar en prueba',payload:{decision:'FOLLOW_UP',result:'PENDIENTE_VERIFICACION_RETIRO',confirmed:false,simulated:true}});
  assert.equal((await f.ref.get()).data().pendingDeletionRequestId,f.request.requestId);
  await service.execute(systems,{action:'r04.delete.resolve',operationId:randomUUID(),targetId:f.request.requestId,expectedRevision:follow.revision,expectedAssignmentRevision:2,reason:'Rechazo expreso exclusivamente ficticio',payload:{decision:'REJECT'}});
  assert.equal((await f.ref.get()).data().pendingDeletionRequestId,null);assert.equal((await f.ref.get()).data().status,'EN_REVISION');assert.deepEqual(await stable([f.other]),before);
 });
 await test('LOADED-SPAI-DELETION-SEPARATE-FROM-MOODLE',async()=>{
  const f=await fixture({status:'CARGADO_MOODLE'}),before=await stable([f.other]);
  await service.execute(systems,{action:'r04.delete.loaded',operationId:randomUUID(),targetId:f.id,expectedRevision:1,reason:'Baja cargada exclusivamente ficticia',payload:{confirmed:true,expectedCycleRevision:1}});
  assert.equal((await f.ref.get()).exists,false);assert.deepEqual(await stable([f.other]),before);
  const recoveryId=loadedRecoveryId(f.id,1);assert.equal((await db.doc('retiros_moodle_r04/'+recoveryId).get()).data().status,'PENDING');
  await assert.rejects(service.execute(systems,{action:'r04.moodleRetirement.confirm',operationId:randomUUID(),targetId:recoveryId,expectedRevision:1,reason:'Confirmación ficticia que debe rechazarse',payload:{confirmed:true,simulated:true}}),/CURSO_EN_USO/);
  assert.deepEqual(await stable([f.other]),before);
 });
 const ONLY='BAJA_SPAI_CONSERVAR_HISTORICO';
 const {DAY,recoveryDeadline}=req('./r04/retention-policy');
 const {createAssignmentExpiration,jobId}=req('./r04/assignment-expiration'),worker=createAssignmentExpiration(db,{nowMillis:()=>clock});
 const command=f=>({action:'r04.delete.resolve',operationId:randomUUID(),targetId:f.request.requestId,expectedRevision:1,expectedAssignmentRevision:2,reason:'Baja SPAI ficticia sin retiro externo',payload:{decision:'APPROVE',result:ONLY,confirmed:true,simulated:true}});
 const archiveFor=async f=>{const s=await db.collection('recuperacion_asignaciones').where('assignmentId','==',f.id).get();assert.equal(s.size,1);return s.docs[0];};
 await test('SPAI-ONLY-PENDING-REQUEST-30D-RECEIPT-RESTORE',async()=>{
  const f=await fixture(),before=await stable([f.other]),cmd=command(f),approved=await service.execute(systems,cmd);
  assert.equal((await f.ref.get()).exists,false);assert.deepEqual(await stable([f.other]),before);
  const archive=await archiveFor(f),a=archive.data();assert.equal(a.generation,f.request.requestId);assert.equal(a.retentionDays,30);
  assert.equal(Date.parse(recoveryDeadline(a)),clock+30*DAY);assert.equal(a.moodleRetirementId,undefined);
  const request=(await db.doc('solicitudes_baja_r04/'+f.request.requestId).get()).data();assert.equal(request.status,'APROBADA');
  assert.equal(request.verification.result,ONLY);assert.equal(request.verification.moodleAction,'NONE');assert.equal(request.verification.externalVerification,false);
  assert.deepEqual(request.verification.preservedReferences,[{assignmentId:f.other.id,cycle:'29-1',moodleId:' '+f.moodleId.toLowerCase()+' ',status:'CARGADO_MOODLE'}]);
  assert.equal((await db.collection('retiros_moodle_r04').where('assignmentId','==',f.id).get()).size,0);
  const audit=(await db.doc('bitacora/r04_'+systems.uid+'_'+cmd.operationId).get()).data();assert.equal(audit.verificationResult,ONLY);assert.equal(audit.snapshot,undefined);assert.equal(audit.verification.preservedReferences,undefined);
  assert.deepEqual(await service.execute(systems,cmd),approved);
  const old=await worker.prepare(archive.id);clock+=5*DAY;
  const detail=await service.recoveryDetail(systems,{targetId:archive.id});
  await service.execute(systems,{action:'r04.assignment.restore',operationId:randomUUID(),targetId:archive.id,expectedRevision:1,expectedAssignmentRevision:2,reason:'Restauración ficticia del nuevo resultado',payload:{confirmed:true,generation:a.generation,archiveHash:detail.archiveHash,expectedCycleRevision:1}});
  assert.equal((await f.ref.get()).data().status,'EN_REVISION');assert.equal((await f.ref.get()).data().pendingDeletionRequestId,null);
  assert.equal((await db.doc('operaciones_r04/'+jobId(archive.id,a.generation)).get()).data().state,'CANCELLED');
  clock+=31*DAY;assert.equal((await worker.execute(old)).state,'STALE_EXECUTOR');assert((await f.ref.get()).exists);assert.deepEqual(await stable([f.other]),before);
  return {samePendingRequest:true,historyUnchanged:true,moodleFollowUpCreated:false,deadlineDays:30,restorationCancelsExpiry:true};
 });
 await test('SPAI-ONLY-EXPIRATION-PRESERVES-HISTORY',async()=>{
  const f=await fixture(),before=await stable([f.other]);await service.execute(systems,command(f));const a=await archiveFor(f),token=await worker.prepare(a.id);
  clock=Date.parse(recoveryDeadline(a.data()))-1;assert.equal((await worker.execute(token)).state,'NOT_DUE');
  clock++;assert.equal((await worker.execute(token)).state,'VERIFIED_FIRESTORE');assert.equal((await a.ref.get()).exists,false);
  assert.deepEqual(await stable([f.other]),before);assert.equal((await db.collection('retiros_moodle_r04').where('assignmentId','==',f.id).get()).size,0);
 });
 await test('SPAI-ONLY-REJECTS-CURRENT-UNKNOWN-OR-ABSENT-REFERENCE',async()=>{
  for(const options of [{referenceCycle:'29-2'},{referenceCycle:'28-3'},{reference:false},{deleted:true}]){
   const f=await fixture(options),before=await stable([f.ref,f.other,db.doc('solicitudes_baja_r04/'+f.request.requestId)]);
   await assert.rejects(service.execute(systems,command(f)),/BAJA_SPAI_NO_INDEPENDIENTE/);assert.deepEqual(await stable([f.ref,f.other,db.doc('solicitudes_baja_r04/'+f.request.requestId)]),before);
  }
 });
 await test('SPAI-ONLY-REJECTS-REAL-LINK-AND-GROUP-OVERLAP',async()=>{
  for(const mutation of [f=>({sourceAssignmentId:f.id}),()=>({group:'29-2 FIC 11 01'}),()=>({sourceAssignmentId:'another-canonical-record'})]){
   const f=await fixture();await f.other.update(mutation(f));const before=await stable([f.ref,f.other]);
   await assert.rejects(service.execute(systems,command(f)),/Familia legada|BAJA_SPAI_NO_INDEPENDIENTE/);assert.deepEqual(await stable([f.ref,f.other]),before);
  }
 });
 await test('SPAI-ONLY-AUTHORITY-CONFIRMATION-REVISION-AND-OLD-RESULTS',async()=>{
  const f=await fixture(),before=await stable([f.ref,f.other,db.doc('solicitudes_baja_r04/'+f.request.requestId)]);
  const noConfirm=command(f);noConfirm.payload.confirmed=false;await assert.rejects(service.execute(systems,noConfirm),/confirmación/);
  const stale=command(f);stale.expectedAssignmentRevision=1;await assert.rejects(service.execute(systems,stale),/CONFLICTO_VERSION/);
  await assert.rejects(service.execute(coord,command(f)),/Requiere Sistemas/);
  for(const result of ['NO_EXISTE_MOODLE','ELIMINACION_CONFIRMADA'])await assert.rejects(approve(f,result),/CURSO_EN_USO/);
  assert.deepEqual(await stable([f.ref,f.other,db.doc('solicitudes_baja_r04/'+f.request.requestId)]),before);
 });
 await test('SPAI-ONLY-REVALIDATES-CONCURRENT-REFERENCE-CHANGE',async()=>{
  const f=await fixture(),before=await stable([f.ref,db.doc('solicitudes_baja_r04/'+f.request.requestId)]);let injected=false;
  const racing=createR04Service(db,{nowMillis:()=>clock,beforeCommit:async()=>{if(!injected){injected=true;await f.other.update({cycle:'29-2',revision:2});}}});
  await assert.rejects(racing.execute(systems,command(f)),/BAJA_SPAI_NO_INDEPENDIENTE/);assert(injected);
  assert.deepEqual(await stable([f.ref,db.doc('solicitudes_baja_r04/'+f.request.requestId)]),before);assert.equal((await db.collection('recuperacion_asignaciones').where('assignmentId','==',f.id).get()).size,0);
 });
 await writeFile(join(folder,'environment.json'),JSON.stringify({project:'demo-spai-tup',port:p,ownedTemporaryEmulator:true,institutionalConnections:0,moodleConnections:0,port4225Accessed:false},null,2));
 await deleteApp(app);app=null;
}catch(e){results.push({id:'HARNESS',status:'FAIL',error:e.stack});process.exitCode=1;}
finally{if(app)await req('firebase-admin/app').deleteApp(app);if(java&&java.exitCode===null){java.kill();await new Promise(ok=>java.once('close',ok));}await writeFile(join(folder,'firestore.log'),log);}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',humanAcceptance:false,serviceSha256:createHash('sha256').update(readFileSync(join(root,'functions/r04/service.js'))).digest('hex'),results},null,2)+'\n');
console.log(JSON.stringify(results,null,2));
