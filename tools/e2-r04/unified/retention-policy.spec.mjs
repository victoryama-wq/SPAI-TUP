// Same candidate, isolated single emulator, existing demo project ID. No imports,
// storage copies, institutional SDK connection, or access to port 60080/4225.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const root=fileURLToPath(new URL('../../../',import.meta.url)),req=createRequire(join(root,'functions/package.json'));
const folder=resolve(process.argv[2]);await mkdir(folder,{recursive:true});
const results=[];let java,app,log='';
const test=async(id,fn)=>{if(process.env.SPAI_RETENTION_CASE&&!new RegExp(process.env.SPAI_RETENTION_CASE).test(id))return;
 try{await fn();results.push({id,status:'PASS'});}catch(e){results.push({id,status:'FAIL',error:e.stack});process.exitCode=1;}};
async function port(){const s=createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',ok);});const p=s.address().port;await new Promise(ok=>s.close(ok));assert(![4225,60080,57001].includes(p));return p;}
try{
 const p=await port(),ws=await port();assert.notEqual(p,ws);
 java=spawn(process.env.SPAI_C05_JAVA,['-jar',process.env.SPAI_C05_FIRESTORE_JAR,'--host','127.0.0.1','--port',String(p),'--websocket_port',String(ws),
   '--project_id','demo-spai-tup','--single_project_mode','true','--single_project_mode_error','true','--rules',join(root,'tools/e2-r04/c05-plan/deny-client.rules')],
   {cwd:folder,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>! /^(GOOGLE_|FIREBASE_|GCLOUD_|CLOUDSDK_)/i.test(k)))}});
 for(const s of [java.stdout,java.stderr])s.on('data',b=>{log+=b.toString();});
 let startupError;java.on('error',e=>{startupError=e;});
 for(let i=0;i<200&&!log.includes('Dev App Server is now running');i++){if(startupError)throw startupError;if(java.exitCode!==null)throw Error(log);await delay(100);}
 assert(log.includes('Dev App Server is now running'),log);
 Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+p,SPAI_LOCAL_MODE:'true'});
 const {initializeApp,deleteApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore');
 app=initializeApp({projectId:'demo-spai-tup'},'retention-'+randomUUID());const db=getFirestore(app);
 assert.equal(db.databaseId,'(default)');
 const {createR04Service,loadedRecoveryId}=req('./r04/service'),{createAssignmentExpiration,jobId}=req('./r04/assignment-expiration');
 const {DAY,recoveryDeadline,auditDeadline}=req('./r04/retention-policy'),{minimalAudit}=req('./shared/minimal-audit');
 const {createAuditRetention}=req('./r04/audit-retention'),C=req('./r04/copy-coordination');
 let clock=Date.parse('2026-01-01T15:04:05.000Z'),sequence=0;
 const uid='systems-fictional',actor={uid},service=createR04Service(db,{nowMillis:()=>clock}),worker=createAssignmentExpiration(db,{nowMillis:()=>clock});
 await db.doc('usuarios/'+uid).set({authUid:uid,status:'Activo',name:'Sistemas ficticio',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2});
 await db.doc('ciclos/current').set({code:'27-1',status:'Captura',revision:1});
 await db.doc('grupos/fictional').set({fullGroup:'27-1 ADM 11 01',cycleCode:'27-1',programAbbreviation:'ADM',status:'Activo',modality:'Escolarizado'});
 await db.doc('asignaturas/FICTIONAL').set({status:'Activo'});
 async function assignment(status='CARGADO_MOODLE'){
   const id='fictional-'+(++sequence);await db.doc('asignaciones/'+id).set({cycle:'27-1',program:'ADM',group:'27-1 ADM 11 01',subjectId:'FICTIONAL',
     subjectName:'Asignatura ficticia',teacherMoodleUser:'temporalmente_sin_docente',moodleId:'FICTIONAL-'+sequence,status,revision:1,studentEnrollments:'CONTENIDO_QUE_NO_DEBE_QUEDAR_EN_BITACORA'});
   return id;
 }
 async function remove(id,revision=1){await service.execute(actor,{action:'r04.delete.loaded',operationId:randomUUID(),targetId:id,expectedRevision:revision,
   reason:'Baja ficticia confirmada',payload:{confirmed:true,expectedCycleRevision:1}});return loadedRecoveryId(id,revision);}
 async function restore(id){const d=await service.recoveryDetail(actor,{targetId:id});
   return service.execute(actor,{action:'r04.assignment.restore',operationId:randomUUID(),targetId:id,expectedRevision:d.record.revision,
     expectedAssignmentRevision:d.record.snapshot.revision,reason:'Rectificación ficticia',payload:{confirmed:true,generation:d.record.generation,archiveHash:d.archiveHash,expectedCycleRevision:1}});}
 await test('30D-CONSULT-RESTORE-REDELETE-OLD-WORKER-EXPIRY',async()=>{
   const id=await assignment(),first=await remove(id),old=await worker.prepare(first),initial=(await db.doc('recuperacion_asignaciones/'+first).get()).data();
   assert.equal(initial.retentionDays,30);assert.equal(initial.automaticDestructionEnabled,true);
   clock+=10*DAY;const d=await service.recoveryDetail(actor,{targetId:first});assert.equal(d.record.restoreBefore,recoveryDeadline(initial));
   assert.equal((await db.doc('recuperacion_asignaciones/'+first).get()).data().deletedAt,initial.deletedAt);
   await restore(first);assert.equal((await db.doc('operaciones_r04/'+old.jobId).get()).data().state,'CANCELLED');
   clock+=DAY;const second=await remove(id,2);assert.notEqual(first,second);
   const a=(await db.doc('recuperacion_asignaciones/'+second).get()).data(),token=await worker.prepare(second);
   assert.equal(Date.parse(recoveryDeadline(a)),clock+30*DAY);
   assert.equal((await worker.execute(old)).state,'STALE_EXECUTOR');assert((await db.doc('recuperacion_asignaciones/'+second).get()).exists);
   clock=Date.parse(recoveryDeadline(a))-1;assert.equal((await worker.execute(token)).state,'NOT_DUE');
   clock++;await assert.rejects(restore(second),/30 días/);
   const result=await worker.execute(token);assert.equal(result.state,'VERIFIED_FIRESTORE',JSON.stringify(result));
   assert(result.deletedVersion);assert(result.resource.endsWith('/recuperacion_asignaciones/'+second));
   assert(!(await db.doc('recuperacion_asignaciones/'+second).get()).exists);
   assert((await db.doc('recuperacion_asignaciones/'+first).get()).exists);
   assert.equal((await worker.execute(old)).state,'STALE_EXECUTOR');
   assert.equal((await worker.execute(token)).receiptId,result.receiptId);
   const follow=(await db.doc('retiros_moodle_r04/'+second).get()).data();assert.equal(follow.status,'PENDING');assert.equal(follow.snapshot,undefined);
   const expired=await service.recoveryDetail(actor,{targetId:second});assert.equal(expired.record.state,'EXPIRED');
   assert.equal(expired.record.snapshot.studentEnrollments,undefined);
   await service.execute(actor,{action:'r04.moodleRetirement.confirm',operationId:randomUUID(),targetId:second,expectedRevision:1,
     reason:'Declaración ficticia separada',payload:{confirmed:true,simulated:true}});
   assert.equal((await db.doc('retiros_moodle_r04/'+second).get()).data().status,'CONFIRMED');
 });
 await test('RESTORED-ASSIGNMENT-PROTECTED-AFTER-OLD-DEADLINE',async()=>{
   const id=await assignment(),archive=await remove(id),token=await worker.prepare(archive);await restore(archive);clock+=31*DAY;
   assert.equal((await worker.execute(token)).state,'STALE_EXECUTOR');assert((await db.doc('asignaciones/'+id).get()).exists);
 });
 await test('EN-REVISION-APPROVAL-STARTS-30D-NOT-REQUEST-DATE',async()=>{
   const id=await assignment('EN_REVISION'),coord='coord-fictional';
   await db.doc('usuarios/'+coord).set({authUid:coord,status:'Activo',name:'Coordinación ficticia',baseRole:'COORDINACION_ACADEMICA',permissionSchemaVersion:2,permissions:{solicitudes:'EDIT',asignaciones:'EDIT'},scope:{programs:['ADM'],cycles:['27-1'],teachers:['*']}});
   const request=await service.execute({uid:coord},{action:'r04.delete.request',operationId:randomUUID(),targetId:id,expectedRevision:1,reason:'Solicitud ficticia',payload:{}});
   clock+=5*DAY;
   await service.execute(actor,{action:'r04.delete.resolve',operationId:randomUUID(),targetId:request.requestId,expectedRevision:1,
     expectedAssignmentRevision:2,reason:'Verificación ficticia de ausencia',payload:{decision:'APPROVE',result:'NO_EXISTE_MOODLE',confirmed:true,simulated:true}});
   const archives=await db.collection('recuperacion_asignaciones').where('assignmentId','==',id).get();assert.equal(archives.size,1);
   const archive=archives.docs[0];assert.equal(Date.parse(archive.data().deletedAt),clock);assert.equal(Date.parse(recoveryDeadline(archive.data())),clock+30*DAY);
   assert.equal((await db.doc('operaciones_r04/'+jobId(archive.id,archive.data().generation)).get()).data().state,'WAITING');
   await restore(archive.id);assert((await db.doc('asignaciones/'+id).get()).exists);
 });
 await test('CONCURRENT-EXECUTORS-ONE-COMMIT',async()=>{
   const id=await assignment(),archive=await remove(id),token=await worker.prepare(archive);clock+=30*DAY;
   const results=await Promise.all([worker.execute(token),worker.execute(token)]);
   assert(results.some(r=>r.state==='VERIFIED_FIRESTORE'));assert(results.every(r=>['VERIFIED_FIRESTORE','STALE_EXECUTOR'].includes(r.state)),JSON.stringify(results));
   const audits=await db.collection('bitacora').where('operationId','==',token.jobId).get();assert.equal(audits.docs.filter(d=>d.data().action==='r04.expiration.verify').length,1);
 });
 await test('STALE-PREPARED-VERSION-AND-GENERATION',async()=>{
   const id=await assignment(),archive=await remove(id),old=await worker.prepare(archive),fresh=await worker.prepare(archive);clock+=30*DAY;
   assert.equal((await worker.execute(old)).state,'STALE_EXECUTOR');
   await db.doc('recuperacion_asignaciones/'+archive).update({revision:2});
   assert.equal((await worker.execute(fresh)).code,'STALE_ARCHIVE');assert((await db.doc('recuperacion_asignaciones/'+archive).get()).exists);
   assert.equal((await worker.execute(await worker.prepare(archive))).state,'VERIFIED_FIRESTORE');
 });
 await test('LEGACY-90D-NOT-GRANDFATHERED',async()=>{
   const id=await assignment(),archive=await remove(id);await db.doc('recuperacion_asignaciones/'+archive).update({retentionDays:90,automaticDestructionEnabled:false});
   clock+=30*DAY;assert.equal((await worker.execute(await worker.prepare(archive))).state,'VERIFIED_FIRESTORE');
 });
 await test('FAILED-TRANSACTION-AND-LOST-ACK-VERIFICATION',async()=>{
   const id=await assignment(),archive=await remove(id),token=await worker.prepare(archive);clock+=30*DAY;
   const fail=createAssignmentExpiration(db,{nowMillis:()=>clock,beforeDelete:()=>{throw Error('FICTIONAL_PRECOMMIT_FAILURE');}});
   assert.equal((await fail.execute(token)).state,'FAILED');assert((await db.doc('recuperacion_asignaciones/'+archive).get()).exists);
   const lost=createAssignmentExpiration(db,{nowMillis:()=>clock,afterCommit:()=>{throw Error('FICTIONAL_LOST_ACK');}});
   assert.equal((await lost.execute(token)).state,'UNCERTAIN');assert(!(await db.doc('recuperacion_asignaciones/'+archive).get()).exists);
   const unavailable=createAssignmentExpiration(db,{nowMillis:()=>clock,beforeVerify:()=>{throw Error('FICTIONAL_READ_FAILURE');}});
   assert.equal((await unavailable.execute(token)).state,'UNCERTAIN');
   const result=await worker.sweep();assert(result.some(r=>r.id===archive&&r.state==='VERIFIED_FIRESTORE'));
 });
 await test('DERIVATIVES-AND-CYCLE-DEPENDENCIES-NOT-SIMULATED-AWAY',async()=>{
   const id=await assignment(),archive=await remove(id),copyId=C.copyIdForArchive(archive);clock+=30*DAY;
   const derived=db.doc(C.COL.derived+'/fictional-marker');await derived.set({schema:1,kind:'REPLICA',generation:'fixture',storageGeneration:'fixture',
     contentHash:'1'.repeat(64),locationId:'2'.repeat(64),mode:'SIMULATED_MARKER',available:true,verified:true,parentCopyId:copyId,parentBindingHash:'3'.repeat(64),observationHash:'4'.repeat(64)});
   assert.equal((await worker.execute(await worker.prepare(archive))).code,'DERIVADOS_REQUIEREN_EVIDENCIA_FISICA');assert((await derived.get()).exists);
   await derived.delete();const marker=db.doc('ciclos_retirados/id_fictional');await marker.set({code:'26-3'});
   assert.equal((await worker.execute(await worker.prepare(archive))).code,'RETIRED_PACKAGE_INVENTORY_UNVERIFIED');
   await marker.delete();assert.equal((await worker.execute(await worker.prepare(archive))).state,'VERIFIED_FIRESTORE');
 });
 await test('MISSING-DATE-BLOCKED-WITHOUT-INVENTING-PROVENANCE',async()=>{
   const id=await assignment(),archive=await remove(id);await db.doc('recuperacion_asignaciones/'+archive).update({deletedAt:''});
   await assert.rejects(worker.prepare(archive),/COPY_DATE_REQUIRED/);assert((await db.doc('recuperacion_asignaciones/'+archive).get()).exists);
 });
 await test('LEGACY-NOTIFICATION-CONTENT-IS-A-REAL-DEPENDENCY',async()=>{
   const id=await assignment(),snapshot=(await db.doc('asignaciones/'+id).get()).data(),archive=await remove(id);
   const event=db.doc('eventos_r03/legacy-payload'),audit=db.doc('bitacora/legacy-payload');
   const value={actorId:uid,actorName:'Sistemas ficticio',action:'assignment.edit',entity:'asignaciones',entityId:id,
     cycle:'27-1',createdAt:new Date(clock).toISOString(),state:'PENDING',deliveries:{fictional:{state:'PENDING'}},changes:[{collection:'asignaciones',id,before:snapshot,after:{...snapshot,revision:99}}]};
   await event.set(value);await audit.set(value);clock+=30*DAY;
   assert.equal((await worker.execute(await worker.prepare(archive))).code,'EVENT_COPY_VERSION_UNVERIFIED');
   assert((await db.doc('recuperacion_asignaciones/'+archive).get()).exists);
   await event.update({changes:[{collection:'asignaciones',id,before:snapshot,after:snapshot}]});
   assert.equal((await worker.execute(await worker.prepare(archive))).state,'VERIFIED_FIRESTORE');
   const kept=(await event.get()).data();assert.equal(kept.actorId,uid);assert.deepEqual(kept.deliveries,value.deliveries);
   assert.equal(kept.changes[0].before,undefined);assert.equal(kept.changes[0].afterRevision,1);
   assert(!JSON.stringify((await audit.get()).data()).includes('CONTENIDO_QUE_NO'));
 });
 await test('BITACORA-MINIMAL-AUTHOR-10-CALENDAR-MONTHS',async()=>{
   assert.equal(auditDeadline('2026-04-30T15:04:05Z'),'2027-02-28T15:04:05.000Z');
   const sample={createdAt:'2026-01-31T00:00:00Z',actor:{id:'actual-user',name:'Autor real'},action:'change',entityId:'id',
     changes:[{collection:'asignaciones',id:'id',before:{secret:'OLD_PAYLOAD'},after:{revision:3,secret:'NEW_PAYLOAD'}}],snapshot:{secret:'SNAPSHOT'}};
   const minimal=minimalAudit(sample,'minimal-test');assert.equal(minimal.actorId,'actual-user');assert.equal(minimal.changes[0].afterRevision,3);
   assert(!JSON.stringify(minimal).includes('PAYLOAD'));assert.equal(minimal.snapshot,undefined);
   const h01=minimalAudit({...sample,action:'C05_CONCILIACION_EXTERNA',operationId:'operation',after:{outcome:'CONFIRMED',attemptId:'attempt'}},'h01');
   assert.equal(h01.after.outcome,'CONFIRMED');assert.equal(h01.after.attemptId,'attempt');
   const copyAudit=minimalAudit({...sample,copyId:'copy-id',generation:'generation-id',contentHash:'a'.repeat(64),verification:{result:'NO_EXISTE_MOODLE',verifiedMoodleId:'course-id',snapshot:{secret:'PAYLOAD'}}},'copy-audit');
   assert.equal(copyAudit.generation,'generation-id');assert.equal(copyAudit.copyId,'copy-id');assert.equal(copyAudit.verification.result,'NO_EXISTE_MOODLE');
   assert.equal(copyAudit.verification.snapshot,undefined);
   const ref=db.doc('bitacora/minimal-test');await ref.set(sample);
   clock=Date.parse(auditDeadline(sample.createdAt))-1;const audit=createAuditRetention(db,{nowMillis:()=>clock});
   assert.equal((await audit.process(ref)).state,'MINIMAL_RETAINED');assert.equal((await ref.get()).data().retainUntil,'2026-11-30T00:00:00.000Z');
   assert.equal((await ref.get()).data().snapshot,undefined);clock++;
   assert((await audit.sweep()).some(r=>r.id==='minimal-test'&&r.state==='VERIFIED_ABSENT'));
   const logs=await db.collection('bitacora').get();assert(!logs.docs.some(d=>JSON.stringify(d.data()).includes('CONTENIDO_QUE_NO')));
 });
 await test('MINIMAL-AUDIT-PRESERVES-AUTHORITY-PROOF-AND-CYCLE-REFERENCES',async()=>{
   const {createSecurityService}=req('./security/service');
   const {securityReductionPaths}=await import('../c05-plan/retire.mjs');
   const {fields}=await import('../c05-plan/fixtures.mjs');
   const target='authority-fictional',operationId='authority-proof',fencePath='r04_control/c05-laboratory-fence';
   await db.doc('usuarios/'+target).set({authUid:target,status:'Activo',name:'Persona ficticia',baseRole:'PENDING',permissionSchemaVersion:2,revision:1});
   await db.doc(fencePath).set({state:'LOCKED',token:'fixture',securityReductions:[]});
   try{
     await createSecurityService(db,{nowMillis:()=>clock}).execute(actor,{action:'deleteUser',operationId,targetId:target,expectedRevision:1,reason:'Reducción ficticia de acceso'});
     const audit=(await db.doc('bitacora/'+uid+'_'+operationId).get()).data();
     assert.equal(audit.changes[0].before,undefined);assert.equal(audit.changes[0].after,undefined);assert(audit.changeDigest);
     const fence=(await db.doc(fencePath).get()).data(),seen=new Map();
     for(const path of [fencePath,...fence.securityReductions[0].paths]){const s=await db.doc(path).get();seen.set(path,{path,exists:s.exists,fields:fields(s.data())});}
     assert(securityReductionPaths(seen.get(fencePath),{entries:[]},seen).has('usuarios/'+target));
     const receipt=seen.get('operaciones_seguridad/'+uid+'_'+operationId);
     const bad=structuredClone(receipt);bad.fields.authorityChanges.arrayValue.values[0].mapValue.fields.after.mapValue.fields.status={stringValue:'Activo'};
     seen.set(receipt.path,bad);assert.throws(()=>securityReductionPaths(seen.get(fencePath),{entries:[]},seen),/comprobante operativo/);
     const query=minimalAudit({actorId:uid,action:'CONSULTA_PRIVADA_CICLO_RETIRADO',createdAt:new Date(clock).toISOString(),metadata:{cycle:'26-3',copySha:'a'.repeat(64),expiresAt:'2027-01-01T00:00:00Z'}},'query');
     assert.equal(query.metadata.copySha,'a'.repeat(64));assert.equal(query.metadata.cycle,'26-3');
   }finally{await db.doc(fencePath).delete();}
 });
 await deleteApp(app);app=null;
 await writeFile(join(folder,'environment.json'),JSON.stringify({project:'demo-spai-tup',database:'(default)',port:p,ownedTemporaryEmulator:true,clockControlled:true,institutionalConnections:0,liveDemoWrites:0},null,2));
}catch(e){results.push({id:'HARNESS',status:'FAIL',error:e.stack});process.exitCode=1;}
finally{if(app){const {deleteApp}=req('firebase-admin/app');await deleteApp(app);}if(java&&java.exitCode===null){java.kill();await new Promise(ok=>java.once('close',ok));}await writeFile(join(folder,'firestore.log'),log);}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',humanAcceptance:false,results},null,2));
console.log(JSON.stringify({folder,results},null,2));
