// Affected compatibility only. Synthetic data in owned ephemeral emulators.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {profile,fields} from '../c05-plan/fixtures.mjs';
const req=createRequire(join(root,'package.json')),fr=createRequire(join(root,'functions/package.json'));
const {AuthEmulator}=req('firebase-tools/lib/emulator/auth'),admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore');
const {createClientAudit}=fr('./cycles/client-audit'),{createR03Service}=fr('./r03/service');
const {patchFor,applyReviewed}=fr('../deployment/r04/profile-migration.cjs'),P=fr('./security/policy');
const output=resolve(process.argv[2]);await mkdir(output,{recursive:true});const folder=await mkdtemp(join(output,'coordinated-'));
const cases=[];let auth,app;
try{await withFirestoreLab(folder,async lab=>{
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const project='demo-spai-r04-c05-plan-source',uid='coordinated-fixture';
 Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:'+port});
 auth=new AuthEmulator({host:'127.0.0.1',port,projectId:project,singleProjectMode:'Error'});await auth.start();
 app=admin.initializeApp({projectId:project},'coordinated-'+randomUUID());const db=getFirestore(app);
 await app.auth().createUser({uid,email:'coordinated@fixture.invalid',password:'Fixture-only-2026!'});
 const general={...profile,authUid:uid};
 await db.doc('usuarios/'+uid).set(general);
 const policy=db.doc('r04_control/release-policy');await policy.set({schemaVersion:1,state:'READY',protectedCatalogs:true,retirementState:'OPEN'});
 const signed=await fetch('http://127.0.0.1:'+port+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'coordinated@fixture.invalid',password:'Fixture-only-2026!',returnSecureToken:true})});
 assert.equal(signed.status,200);const token=(await signed.json()).idToken;
 const request=async(path,method='GET',body)=>{
  const result=await fetch('http://127.0.0.1:'+lab.ports.origin+'/v1/projects/'+project+'/databases/(default)/documents/'+path,{method,headers:{Authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify({fields:fields(body)})}:{})});
  return {status:result.status,body:await result.json()};
 };
 const catalogs={
  'programas/FICTITIOUS':{code:'FICTITIOUS',name:'Programa ficticio',status:'Activo'},
  'nomenclaturas_programas/fixture':{abbreviation:'FICTITIOUS',programCode:'FICTITIOUS',status:'Activo'},
  'moodle_categorias/fixture':{categoryNumber:'999999',programCode:'FICTITIOUS',programName:'Ficticio',status:'Activo'},
  'moodle_plantillas/fixture':{templateCourse:'999999',name:'Ficticia',modality:'Escolarizado',programCode:'FICTITIOUS',status:'Activo'}
 };
 for(const [path,value] of Object.entries(catalogs)){
  let r=await request(path,'PATCH',value);assert.equal(r.status,200,JSON.stringify(r.body));
  r=await request(path,'PATCH',{...value,status:'Inactivo'});assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal((await request(path,'DELETE')).status,403);
 }
 cases.push({name:'Original four catalogues create/edit; protective deletes remain denied',state:'PASS'});
 assert.equal((await request('moodle_catalogos_plantillas/fixture')).status,403);
 assert.equal((await request('moodle_plantillas/fixture','PATCH',{...catalogs['moodle_plantillas/fixture'],version:1})).status,403);
 cases.push({name:'R05 versioned catalogue and extra fields unavailable',state:'PASS'});
 await db.doc('usuarios/'+uid).set({authUid:uid,status:'Activo',role:'Auxiliar de Sistemas',access:{moodle:true}});
 assert.equal((await request('moodle_categorias/fixture')).status,403);
 assert.equal((await request('usuarios/'+uid)).status,200);
 cases.push({name:'Real legacy profile shape cannot silently acquire v2 permission',state:'PASS'});
 await db.doc('usuarios/'+uid).set({...general,baseRole:'ALTA_DOCENTES',permissions:{docentes:'EDIT'},scope:{programs:[],cycles:[],teachers:[],fields:[]}});
 assert.equal((await request('moodle_categorias/fixture')).status,403);
 cases.push({name:'Profile with few accesses cannot reach Moodle catalogue',state:'PASS'});
 await db.doc('usuarios/'+uid).set(general);
 const audit=createClientAudit(db,{nowMillis:()=>Date.parse('2026-11-13T12:00:00Z')});
 const input={action:'audit.client',operationId:'catalogue-fixture',payload:{module:'Asignaturas',action:'ASIGNATURA_CREADA',entity:'asignaturas',entityId:'FICTITIOUS'}};
 const first=await audit({uid},input),again=await audit({uid},input);assert.deepEqual(again,first);
 const recorded=(await db.doc('bitacora/'+first.id).get()).data();
 assert.equal(recorded.actorId,uid);assert.equal(recorded.createdAt,'2026-11-13T12:00:00.000Z');
 assert.equal(recorded.result.state,'RECORDED_CLIENT_DECLARATION');assert.equal(recorded.integrity,'NO_VERIFICADO');
 assert(recorded.retainUntil);assert(!recorded.snapshot&&!recorded.metadata);
 cases.push({name:'Minimal catalogue declaration is idempotent with server actor/date and ten-month expiry',state:'PASS'});
 await assert.rejects(audit({uid},{...input,payload:{...input.payload,snapshot:{secret:'FICTITIOUS'}}}),e=>e.code==='invalid-argument');
 await assert.rejects(audit({uid},{...input,payload:{...input.payload,actorId:'other'}}),e=>e.code==='invalid-argument');
 await assert.rejects(audit({uid},{...input,payload:{...input.payload,entityId:'different'}}),e=>e.code==='already-exists');
 await assert.rejects(audit(null,input),e=>e.code==='unauthenticated');
 cases.push({name:'Catalogue audit rejects snapshot, forged author, reused key and missing authentication',state:'PASS'});
 assert.equal((await request('bitacora/client-forged','PATCH',{source:'CLIENTE',integrity:'NO_VERIFICADO',createdAt:'2026-11-13T12:00:00Z'})).status,403);
 await policy.update({retirementState:'LOCKED'});
 assert.equal((await request('moodle_plantillas/fixture','PATCH',catalogs['moodle_plantillas/fixture'])).status,403);
 await assert.rejects(audit({uid},{...input,operationId:'locked'}),e=>e.code==='failed-precondition');
 cases.push({name:'Publication fence blocks catalogue and audit during retirement',state:'PASS'});
 await policy.update({retirementState:'OPEN'});
 await db.doc('ciclos/fixture').set({code:'FICT',status:'Captura',revision:1});
 await db.doc('asignaciones/fixture').set({cycle:'FICT',program:'FICTITIOUS',group:'FICT G1',subjectId:'FICT',moodleId:'FICT',status:'EN_REVISION',revision:1});
 const r03=createR03Service(db,{templateDeclarations:false});
 const command={action:'moodle.status',operationId:'status-original',targetId:'fixture',expectedRevision:1,payload:{status:'CARGADO_MOODLE'}};
 assert.equal((await r03.execute({uid},command)).state,'CONFIRMED');
 const assignment=(await db.doc('asignaciones/fixture').get()).data();
 assert.equal(assignment.status,'CARGADO_MOODLE');assert(!assignment.moodleLoadedTemplate);
 await db.doc('asignaciones/fixture-2').set({cycle:'FICT',program:'FICTITIOUS',group:'FICT G1',subjectId:'FICT',moodleId:'FICT2',status:'EN_REVISION',revision:1});
 await assert.rejects(r03.execute({uid},{...command,targetId:'fixture-2',operationId:'r05-rejected',payload:{status:'CARGADO_MOODLE',unknownReason:'fixture'}}),e=>e.code==='invalid-argument');
 cases.push({name:'Institutional R03 preserves original Moodle declaration and rejects R05 payload',state:'PASS'});
 const allEdit=Object.fromEntries(P.MODULES.map(k=>[k,'EDIT'])),allAccess=Object.fromEntries(P.MODULES.map(k=>[k,true]));
 const scope={programs:['*'],cycles:['*'],teachers:['*'],fields:['*']},uids=[uid,...Array.from({length:15},(_,i)=>'migration-'+i)];
 const rows=[],identities=[];
 for(const key of uids){
  const original={authUid:key,email:key+'@fixture.invalid',status:'Activo',role:'Sistemas ficticio',access:allAccess,name:'Ficticio'};
  const ref=db.doc('usuarios/'+key);await ref.set(original);const snap=await ref.get(),stamp=snap.updateTime;
  const expectedUpdateTime=new Date(stamp.seconds*1000).toISOString().replace('.000Z','.'+String(stamp.nanoseconds).padStart(9,'0')+'Z');
  rows.push({uid:key,expectedUpdateTime,observed:original,decision:{reviewed:true,baseRole:'ADMIN_GENERAL',permissions:allEdit,capabilities:[],scope}});
  identities.push({uid:key,email:original.email,emailVerified:true,disabled:false});
 }
 const plan={project:'spai-6ef68',approval:{principal:'user:operator@fixture.invalid',reference:'LOCAL_SYNTHETIC_ONLY',at:'2026-11-13T12:00:00Z'},profiles:rows};
 const authAdmin={getUsers:async()=>({users:identities,notFound:[]})};
 assert.throws(()=>patchFor({...rows[0],decision:null},rows[0].observed),/PERMISSION_DECISION_PENDING/);
 await assert.rejects(applyReviewed(db,authAdmin,{...plan,profiles:rows.map((r,i)=>i===15?{...r,decision:null}:r)},plan.approval.principal),/PERMISSION_DECISION_PENDING/);
 assert((await db.collection('usuarios').get()).docs.every(d=>d.data().permissionSchemaVersion===undefined));
 cases.push({name:'Missing profile decision aborts entire migration with zero partial grants',state:'PASS'});
 const migration=await applyReviewed(db,authAdmin,plan,plan.approval.principal);assert.equal(migration.state,'MIGRATED');
 const receipt=(await db.doc('operaciones_seguridad/'+migration.receiptId).get()).data();
 assert.equal(receipt.authorizationChanges.length,16);
 assert(!Object.hasOwn(receipt.authorizationChanges[0].before,'name'));
 assert(!Object.hasOwn(receipt.authorizationChanges[0].before,'email'));
 const migrated=await db.collection('usuarios').get();assert.equal(migrated.size,16);
 assert(migrated.docs.every(d=>d.data().permissionSchemaVersion===2&&d.data().name==='Ficticio'));
 assert.equal((await db.doc('asignaciones/fixture').get()).data().status,'CARGADO_MOODLE');
 cases.push({name:'Reviewed migration updates only sixteen existing profiles and minimum audit; academic data retained',state:'PASS'});
 await assert.rejects(applyReviewed(db,authAdmin,plan,plan.approval.principal),/PROFILE_CHANGED/);
 await assert.rejects(applyReviewed(db,authAdmin,plan,'user:other@fixture.invalid'),/MIGRATION_APPROVAL_REQUIRED/);
 cases.push({name:'Profile migration rejects stale versions and a different IAM principal',state:'PASS'});
 await db.terminate();
},{realRules:'deployment/r04/firestore.rules'});}catch(error){cases.push({name:'Affected compatibility',state:'FAIL',error:error.stack});process.exitCode=1;}
finally{if(app){try{await getFirestore(app).terminate();}catch{}}await app?.delete();await auth?.stop();}
await writeFile(join(folder,'validation.json'),JSON.stringify({cases,realFirebaseTouched:false,live4225Accessed:false,tokensRecorded:false},null,2));
console.log(JSON.stringify({folder,cases},null,2));
