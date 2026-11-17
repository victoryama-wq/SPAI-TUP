// Fresh owned emulator only. No accepted demo, institutional connection or files.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {profile} from '../c05-plan/fixtures.mjs';
const req=createRequire(join(root,'functions/package.json'));
const admin=req('firebase-admin'),{getFirestore}=req('firebase-admin/firestore');
const {createR04Service}=req('./r04/service'),C=req('./r04/copy-coordination'),Records=req('./r04/copy-records');
const parent=join(root,'verification/rectificacion-20261113');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'individual-'));
const results=[];let app;const test=async(id,f)=>{try{await f();results.push({id,status:'PASS'});}catch(e){results.push({id,status:'FAIL',error:e.stack});process.exitCode=1;}};
try{await withFirestoreLab(folder,async lab=>{
 assert.notEqual(lab.ports.origin,60080);Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,SPAI_LOCAL_MODE:'true'});
 app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'individual-'+randomUUID());const db=getFirestore(app,'individual-'+randomUUID());
 const uid='rect-systems',actor={uid};await db.doc('usuarios/'+uid).set({...profile,authUid:uid,name:'Sistemas ficticio'});
 const service=createR04Service(db);const stamp=new Date().toISOString();let n=0;
 async function fixture(extra={}){const id='copy-'+(++n),archive={schemaVersion:1,assignmentId:'a-'+n,originalPath:'asignaciones/a-'+n,generation:'g-'+n,revision:1,state:'RECOVERABLE',deletedAt:stamp,
   deletedByUid:uid,deletedByName:'Sistemas ficticio',deletedReason:'Fixture propio',snapshot:{cycle:'27-1',program:'ADM',moodleId:'fixture-'+n,status:'EN_REVISION',revision:1},...extra};
   await db.doc('recuperacion_asignaciones/'+id).set(archive);const detail=await service.recoveryDetail(actor,{targetId:id});
   return {id,archive,command:{action:'r04.copy.destroyLocal',operationId:randomUUID(),targetId:id,expectedRevision:1,reason:'Destrucción expresa de fixture',payload:{generation:archive.generation,archiveHash:detail.archiveHash,confirmed:true}}};}
 async function intact(f){assert((await db.doc('recuperacion_asignaciones/'+f.id).get()).exists);assert(!(await db.doc('operaciones_r04/'+uid+'_'+f.command.operationId).get()).exists);}
 await test('RECT-INDIVIDUAL-POSITIVE-RECEIPT-AUDIT',async()=>{const f=await fixture();assert.equal((await service.execute(actor,f.command)).state,'CONFIRMED');assert(!(await db.doc('recuperacion_asignaciones/'+f.id).get()).exists);
   assert.equal((await service.execute(actor,f.command)).state,'CONFIRMED');assert.equal((await service.result(actor,{operationId:f.command.operationId})).state,'CONFIRMED');
   const audit=(await db.doc('bitacora/r04_'+uid+'_'+f.command.operationId).get()).data();assert.equal(audit.reason,f.command.reason);assert.equal(audit.snapshot,undefined);assert.equal(audit.simulation,true);
   const subject=(await db.doc(C.COL.subjects+'/'+C.hash(f.archive.assignmentId)).get()).data();assert.equal(subject.state,'DESTROYED');assert(Records.supported(C.COL.subjects,C.hash(f.archive.assignmentId),subject));
   await assert.rejects(service.execute(actor,{...f.command,reason:'Otro motivo'}),/operationId/);});
 await test('RECT-INDIVIDUAL-MOTIVE-CONFIRMATION',async()=>{const f=await fixture();await assert.rejects(service.execute(actor,{...f.command,reason:''}));await assert.rejects(service.execute(actor,{...f.command,payload:{...f.command.payload,confirmed:false}}));await intact(f);});
 await test('RECT-INDIVIDUAL-REVOCATION',async()=>{const f=await fixture();await db.doc('usuarios/'+uid).update({status:'Inactivo'});await assert.rejects(service.execute(actor,f.command));await intact(f);await db.doc('usuarios/'+uid).update({status:'Activo'});});
 await test('RECT-INDIVIDUAL-COORDINATION-DENIED',async()=>{const f=await fixture();await db.doc('usuarios/rect-coord').set({...profile,authUid:'rect-coord',name:'Coordinación ficticia',baseRole:'COORDINACION_ACADEMICA'});await assert.rejects(service.execute({uid:'rect-coord'},f.command));await intact(f);});
 await test('RECT-INDIVIDUAL-VERSION-GENERATION',async()=>{const f=await fixture();await assert.rejects(service.execute(actor,{...f.command,expectedRevision:0}),/VERSION/);await assert.rejects(service.execute(actor,{...f.command,payload:{...f.command.payload,generation:'different'}}),/CAMBIO/);await intact(f);});
 await test('RECT-INDIVIDUAL-NO-DATE-NO-DESTRUCTION',async()=>{const f=await fixture({deletedAt:''});await assert.rejects(service.execute(actor,f.command),/COPY_DATE_REQUIRED/);await intact(f);});
 await test('RECT-INDIVIDUAL-RESTORED-PROTECTED',async()=>{const f=await fixture();await db.doc(f.archive.originalPath).set({revision:2,recoveryGeneration:f.archive.generation});await assert.rejects(service.execute(actor,f.command),/RESTAURADA/);await intact(f);assert((await db.doc(f.archive.originalPath).get()).exists);});
 await test('RECT-INDIVIDUAL-READER-RESERVATION',async()=>{const f=await fixture(),copyId=C.copyIdForArchive(f.id);let ticket;await db.runTransaction(async tx=>{ticket=await C.beginRead(tx,db,copyId,uid);});await assert.rejects(service.execute(actor,f.command),/READ_IN_PROGRESS/);await intact(f);await C.releaseRead(db,ticket);
   await db.doc(C.COL.gates+'/'+copyId).update({admission:'CLOSED',owner:'fixture-reservation'});await assert.rejects(service.execute(actor,f.command),/ACCESS_CLOSED/);await intact(f);});
 await test('RECT-INDIVIDUAL-ATOMIC-FAILURE',async()=>{const f=await fixture();const fail=createR04Service(db,{beforeCommit:()=>{throw Error('FIXTURE_COMMIT_FAILURE');}});await assert.rejects(fail.execute(actor,f.command),/COMMIT_FAILURE/);await intact(f);assert(!(await db.doc('bitacora/r04_'+uid+'_'+f.command.operationId).get()).exists);});
 await test('RECT-INDIVIDUAL-SIMULTANEOUS-ONE-RECEIPT',async()=>{const f=await fixture();const result=await Promise.all([service.execute(actor,f.command),service.execute(actor,f.command)]);assert(result.every(x=>x.state==='CONFIRMED'));assert.equal((await db.collection('bitacora').where('entityId','==',f.id).get()).size,1);});
 await test('RECT-INDIVIDUAL-NO-INSTITUTIONAL-ADAPTER',async()=>{const f=await fixture();process.env.SPAI_LOCAL_MODE='false';try{await assert.rejects(service.execute(actor,f.command),/INSTITUCIONAL_DESHABILITADA/);await intact(f);}finally{process.env.SPAI_LOCAL_MODE='true';}});
 await test('RECT-INDIVIDUAL-DERIVATIVE-NOT-A-PHYSICAL-FILE',async()=>{const f=await fixture(),ref=db.doc(C.COL.derived+'/individual-derived'),data={schema:1,kind:'RESTORE_DERIVATIVE',generation:'derived-1',storageGeneration:'version-1',contentHash:'1'.repeat(64),locationId:'2'.repeat(64),mode:'SIMULATED_MARKER',available:true,verified:true,parentCopyId:C.copyIdForArchive(f.id),parentBindingHash:'3'.repeat(64),observationHash:'4'.repeat(64)};
   await ref.create(data);await assert.rejects(service.execute(actor,f.command),e=>e.code==='failed-precondition'&&/individual-derived/.test(e.message)&&/falta correspondencia verificable/.test(e.message));await intact(f);assert.deepEqual((await ref.get()).data(),data);
   const separate=await fixture();assert.equal((await service.execute(actor,separate.command)).state,'CONFIRMED');});
 await test('RECT-INDIVIDUAL-DERIVATIVE-UNKNOWN-INVENTORY-BLOCKED',async()=>{const f=await fixture(),ref=db.doc(C.COL.derived+'/unknown-individual');await ref.create({parentCopyId:C.copyIdForArchive(f.id),physicalPath:'not-a-verified-custody-location'});
   await assert.rejects(service.execute(actor,f.command),e=>e.code==='failed-precondition'&&/INVENTARIO_DERIVADO_INCOMPLETO/.test(e.message));await intact(f);assert((await ref.get()).exists);});
 },{realRules:true});}catch(e){results.push({id:'HARNESS',status:'FAIL',error:e.stack});process.exitCode=1;}finally{await app?.delete();}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',results,scope:'Real R04 service and real transactions on fresh owned emulator; no demo data or external provider. Not human acceptance.',demo4225Accessed:false},null,2));console.log(JSON.stringify({folder,results},null,2));
