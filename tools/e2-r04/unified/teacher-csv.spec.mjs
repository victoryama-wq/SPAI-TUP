// Affected CSV writer/Rules only. Owned ephemeral emulators and fictitious identities.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {fields} from '../c05-plan/fixtures.mjs';
const req=createRequire(join(root,'package.json')),fr=createRequire(join(root,'functions/package.json'));
const {AuthEmulator}=req('firebase-tools/lib/emulator/auth'),admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore');
const {createCatalogOperations}=fr('./cycles/catalog-operations'),P=fr('./security/policy');
const folder=resolve(process.argv[2]);await mkdir(folder,{recursive:true});const cases=[];let auth,app,db;
const pass=name=>{cases.push({name,state:'PASS'});console.log('PASS '+name);};
try{
 await withFirestoreLab(folder,async lab=>{
  const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  const project='demo-spai-r04-c05-plan-source';
  Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:'+port});
  auth=new AuthEmulator({host:'127.0.0.1',port,projectId:project,singleProjectMode:'Error'});await auth.start();
  app=admin.initializeApp({projectId:project},'teacher-csv');db=getFirestore(app);
  const profile=(uid,role)=>({authUid:uid,email:uid+'@fixture.invalid',name:'Persona ficticia '+uid,status:'Activo',permissionSchemaVersion:2,baseRole:role,
   permissions:P.levels({docentes:'EDIT'}),scope:{programs:[],cycles:['*'],teachers:[],fields:[]},assignedPrograms:[]});
  const profiles={systems:profile('systems','ADMIN_GENERAL'),intake:profile('intake','ALTA_DOCENTES'),other:profile('other','ALTA_DOCENTES'),coord:profile('coord','COORDINACION_ACADEMICA')},tokens={};
  for(const [uid,value] of Object.entries(profiles)){
   await db.doc('usuarios/'+uid).set(value);await app.auth().createUser({uid,email:value.email,password:'Only-local-fixture-2026!'});
   const res=await fetch('http://127.0.0.1:'+port+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:value.email,password:'Only-local-fixture-2026!',returnSecureToken:true})});
   assert.equal(res.status,200);tokens[uid]=(await res.json()).idToken;
  }
  await db.doc('r04_control/release-policy').set({schemaVersion:1,state:'READY',protectedCatalogs:true,retirementState:'OPEN'});
  await db.doc('ciclos/operative').set({code:'29-2',status:'Captura'});
  await db.doc('ciclo_control/operativo').set({state:'READY',code:'29-2',cycleId:'operative',status:'Captura'});
  let clock=Date.parse('2026-11-17T20:00:00.000Z');const command=createCatalogOperations(db,{nowMillis:()=>clock});
  const input=(id,overrides={})=>({action:'teacher.importCsv',operationId:'row-'+id,importId:'docentes-1794945600000',actorId:'systems',id,expectedUpdatedAt:null,
   responsibleIds:['intake','coord'],values:{teacherCode:'DOC-FICTICIO',fullName:'Docente ficticio '+id,email:id+'@tecplayacar.edu.mx',status:'VALIDADO',paymentType:'EFECTIVO',category:'N_15HRS',phone:'1234567890',location:'LOCAL',notes:'Sólo prueba local'},...overrides});
  const data=await command({uid:'systems'},input('fixture-new')),teacher=async id=>(await db.doc('docentes/'+id).get()).data();
  let stored=await teacher('fixture-new');assert.equal(stored.createdBy,'systems');assert.equal(stored.origin,'CSV');assert.deepEqual(stored.assignedIntakeIds,['intake']);assert.deepEqual(stored.assignedCoordinatorIds,['coord']);
  assert.equal(stored.updatedBy,'systems');assert.equal(stored.email,'fixture-new@tecplayacar.edu.mx');
  const audit=(await db.doc('bitacora/'+data.receiptId).get()).data();assert.equal(audit.actorId,'systems');assert.equal(audit.result.state,'CONFIRMED');assert(!('fullName' in audit));assert(!('snapshot' in audit));
  pass('CSV creates canonical teacher and separate Intake/Coordination responsibilities atomically; actual importer and minimal audit preserved');
  const version=(await db.doc('docentes/fixture-new').get()).updateTime.toMillis();clock+=5000;
  assert.deepEqual(await command({uid:'systems'},input('fixture-new')),data);assert.equal((await db.doc('docentes/fixture-new').get()).updateTime.toMillis(),version);
  assert.equal((await db.collection('bitacora').get()).size,1);
  await assert.rejects(command({uid:'systems'},input('fixture-new',{responsibleIds:['other']})),/Identificador reutilizado/);
  pass('Same-row retry returns original receipt without another teacher/audit write; reused ID with changed contents rejected');
  for(const uid of ['intake','coord','other'])await assert.rejects(command({uid},input('forbidden-'+uid,{actorId:uid})),/Sistemas/);
  await assert.rejects(command({uid:'systems'},input('changed-session',{actorId:'previous-session'})),/sesión/);
  for(const patch of [{status:'Inactivo'},{permissions:P.levels({docentes:'VIEW'})},{identityAliasOf:'other'},{baseRole:'CUSTOM'}]){
   await db.doc('usuarios/intake').set({...profiles.intake,...patch});
   await assert.rejects(command({uid:'systems'},input('invalid-recipient')),/Responsable/);assert.equal(await teacher('invalid-recipient'),undefined);
  }
  await db.doc('usuarios/intake').set(profiles.intake);await assert.rejects(command({uid:'systems'},input('unknown',{responsibleIds:['missing']})),/Responsable/);
  pass('Only Systems imports; inactive, aliased, read-only, other-role and unknown recipients rejected without creating rows');
  stored=await teacher('fixture-new');const original={createdBy:stored.createdBy,createdByName:stored.createdByName,createdByRole:stored.createdByRole,createdByPrograms:stored.createdByPrograms,origin:stored.origin,createdAt:stored.createdAt,importId:stored.importId};
  const update=input('fixture-new',{operationId:'row-update',expectedUpdatedAt:stored.updatedAt,responsibleIds:['other'],importId:'docentes-1794945609999'});
  await command({uid:'systems'},update);stored=await teacher('fixture-new');
  for(const [key,value] of Object.entries(original))assert.deepEqual(stored[key],value);
  assert.deepEqual(stored.assignedCoordinatorIds,['coord']);assert.deepEqual(stored.assignedIntakeIds,['intake','other']);
  await assert.rejects(command({uid:'systems'},{...update,operationId:'stale'}),/cambió/);
  pass('Existing teacher retains creator/origin/import date and academic links; CSV adds responsible, stale preview rejected');
  for(const changes of [{email:'someone-else@tecplayacar.edu.mx'},{status:'PENDIENTE'}]){
   await assert.rejects(command({uid:'systems'},input('fixture-new',{operationId:'reject-'+Object.keys(changes)[0],expectedUpdatedAt:stored.updatedAt,values:{...update.values,...changes}})),/identidad|estado/);
  }
  await db.doc('ciclo_control/operativo').update({status:'Preparacion'});await assert.rejects(command({uid:'systems'},input('outside-capture')),/Captura/);await db.doc('ciclo_control/operativo').update({status:'Captura'});
  await db.doc('usuarios/systems').update({status:'Inactivo'});await assert.rejects(command({uid:'systems'},input('revoked')),/Sistemas/);await db.doc('usuarios/systems').set(profiles.systems);
  pass('Existing identity/status, cycle gate and current actor authority remain protected');
  await command({uid:'systems'},input('fixture-own',{responsibleIds:['intake']}));
  await command({uid:'systems'},input('fixture-foreign',{responsibleIds:['coord']}));
  const base='http://127.0.0.1:'+lab.ports.origin+'/v1/projects/'+project+'/databases/(default)/documents';
  const patch=async(uid,id,value)=>{const url=new URL(base+'/docentes/'+id);for(const key of Object.keys(value))url.searchParams.append('updateMask.fieldPaths',key);
   const res=await fetch(url,{method:'PATCH',headers:{Authorization:'Bearer '+tokens[uid],'content-type':'application/json'},body:JSON.stringify({fields:fields(value)})});return {status:res.status,body:await res.json()};};
  const allowed=await patch('intake','fixture-own',{fullName:'FICHA EDITADA POR RESPONSABLE',normalizedName:'ficha editada por responsable',phone:'9999999999',notes:'Nota ficticia',updatedAt:'2026-11-17T20:02:00.000Z'});
  assert.equal(allowed.status,200,JSON.stringify(allowed));assert.equal((await teacher('fixture-own')).createdBy,'systems');
  pass('Prepared Rules permit linked Intake ordinary fields without changing original importer');
  for(const value of [{email:'altered@tecplayacar.edu.mx'},{moodleUser:'altered'},{status:'INACTIVO'},{createdBy:'intake'},{assignedIntakeIds:['other']},{assignedCoordinatorIds:['intake']}]){
   assert.equal((await patch('intake','fixture-own',value)).status,403,JSON.stringify(value));
  }
  assert.equal((await patch('other','fixture-own',{notes:'Denied'})).status,403);
  assert.equal((await patch('intake','fixture-foreign',{notes:'Denied'})).status,403);
  await db.doc('docentes/fixture-fake-coord').set({...await teacher('fixture-foreign'),assignedCoordinatorIds:['intake']});
  assert.equal((await patch('intake','fixture-fake-coord',{notes:'Denied'})).status,403);
  pass('Rules deny foreign teacher edits, identity, state, provenance, self-linking and misuse of academic links');
  await db.doc('usuarios/intake').update({permissions:P.levels({docentes:'VIEW'})});assert.equal((await patch('intake','fixture-own',{notes:'Denied'})).status,403);await db.doc('usuarios/intake').set(profiles.intake);
  await db.doc('ciclo_control/operativo').update({status:'Preparacion'});assert.equal((await patch('intake','fixture-own',{notes:'Denied'})).status,403);await db.doc('ciclo_control/operativo').update({status:'Captura'});
  await db.doc('docentes/fixture-own').update({status:'INACTIVO'});assert.equal((await patch('intake','fixture-own',{notes:'Denied'})).status,403);
  pass('Rules preserve read-only permissions, capture period and inactive-teacher blocks');
  await db.terminate();
 },{realRules:'deployment/r04/firestore.rules'});
}catch(e){cases.push({name:'CSV affected checks',state:'FAIL',error:e.stack});process.exitCode=1;}
finally{if(db)try{await db.terminate();}catch{}if(app)await app.delete();await auth?.stop();}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',cases,realFirebaseTouched:false,port4225Accessed:false,workersStarted:false,acceptedTestsRepeated:false,humanAcceptance:false},null,2)+'\n');
console.log(JSON.stringify({folder,cases},null,2));
