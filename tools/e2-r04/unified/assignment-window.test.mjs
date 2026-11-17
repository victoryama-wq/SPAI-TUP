// Targeted moving-cycle/GTU compatibility. Existing temporary emulator harness;
// synthetic rows only, no workers, live Firebase, 4225, retention or E06-E09.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {fields} from '../c05-plan/fixtures.mjs';
const req=createRequire(join(root,'package.json')),fr=createRequire(join(root,'functions/package.json'));
const {AuthEmulator}=req('firebase-tools/lib/emulator/auth'),admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore');
const {assignmentWindow}=fr('./cycles/assignment-window'),{createCycleService}=fr('./cycles/service'),{createR03Service}=fr('./r03/service'),{createR04Service}=fr('./r04/service'),P=fr('./security/policy');
const out=resolve(process.argv[2]);await mkdir(out,{recursive:true});const folder=await mkdtemp(join(out,'window-'));
const cases=[];const pass=name=>cases.push({name,state:'PASS'});let auth,app;
try{
 const ts=req('typescript'),module={exports:{}};
 const source=await readFile(join(root,'src/app/features/cycles/data/assignment-cycle-window.ts'),'utf8');
 new Function('exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(module.exports);
 const select=module.exports.assignmentCycleWindow,cycle=(id,code,status)=>({id,code,status,revision:1});
 const configurations=[[],[cycle('a','29-2','Captura'),cycle('h','29-1','Cerrado')],[cycle('h1','29-1','Cerrado'),cycle('h2','29-2','Cerrado')],
  [cycle('a','29-3','Preparacion'),cycle('h','29-2','Cerrado')],[cycle('a','29-2','Captura'),cycle('b','29-3','Captura')],
  [cycle('a','29-3','Captura'),cycle('h','29-2','Cerrado'),cycle('o','29-1','Cerrado')]];
 for(const cycles of configurations)assert.deepEqual(select(cycles).map(c=>c.code),assignmentWindow(cycles).assignmentReadCycles);
 assert.deepEqual(select(configurations[2]).map(c=>c.code),['29-2']);assert.deepEqual(select(configurations[4]),[]);assert.deepEqual(select(configurations[5]),[]);
 pass('Frontend and server derive identical moving window, latest closed only, no fixed codes or invented choice on inconsistent cycles');
 await withFirestoreLab(folder,async lab=>{
  const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  const project='demo-spai-r04-c05-plan-source';
  Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:'+port});
  auth=new AuthEmulator({host:'127.0.0.1',port,projectId:project,singleProjectMode:'Error'});await auth.start();
  app=admin.initializeApp({projectId:project},'window-'+randomUUID());const db=getFirestore(app),tokens={};
  const profile=(uid,baseRole,programs,edit=false)=>({authUid:uid,email:uid+'@fixture.invalid',name:'Persona ficticia '+uid,status:'Activo',permissionSchemaVersion:2,baseRole,
   permissions:P.levels({asignaciones:edit?'EDIT':'VIEW',dashboard:'VIEW',docentes:'VIEW',solicitudes:edit?'EDIT':'NONE'}),scope:{programs,cycles:['*'],teachers:['*'],fields:[]},assignedPrograms:programs});
  const profiles={systems:profile('systems','ADMIN_GENERAL',['*'],true),research:profile('research','CUSTOM',['*']),limited:profile('limited','CUSTOM',['A']),gtu:profile('gtu','COORDINACION_ACADEMICA',[],true)};
  for(const [uid,value] of Object.entries(profiles)){
   await db.doc('usuarios/'+uid).set(value);await app.auth().createUser({uid,email:value.email,password:'Only-local-fixture-2026!'});
   const res=await fetch('http://127.0.0.1:'+port+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:value.email,password:'Only-local-fixture-2026!',returnSecureToken:true})});
   assert.equal(res.status,200);tokens[uid]=(await res.json()).idToken;
  }
  const base='http://127.0.0.1:'+lab.ports.origin+'/v1/projects/'+project+'/databases/(default)/documents';
  const request=async(uid,path,method='GET',body)=>{const res=await fetch(base+'/'+path,{method,headers:{Authorization:'Bearer '+tokens[uid],'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:res.status,body:await res.json()};};
  const query=async(uid,code,program)=>{
   const filters=[...(code?[{fieldFilter:{field:{fieldPath:'cycle'},op:'EQUAL',value:{stringValue:code}}}]:[]),...(program?[{fieldFilter:{field:{fieldPath:'program'},op:'EQUAL',value:{stringValue:program}}}]:[])];
   const structuredQuery={from:[{collectionId:'asignaciones'}],...(filters.length?{where:filters.length===1?filters[0]:{compositeFilter:{op:'AND',filters}}}:{})};
   const res=await fetch(base+':runQuery',{method:'POST',headers:{Authorization:'Bearer '+tokens[uid],'content-type':'application/json'},body:JSON.stringify({structuredQuery})});return {status:res.status,body:await res.json()};
  };
  await db.doc('r04_control/release-policy').set({schemaVersion:1,state:'READY',protectedCatalogs:true,retirementState:'OPEN',r04:{assignmentExpiration:false,auditRetention:false}});
  await db.doc('ciclos/current').set(cycle('current','29-2','Captura'));await db.doc('ciclos/history').set(cycle('history','29-1','Cerrado'));
  for(const [key,code,program] of [['now-a','29-2','A'],['now-b','29-2','B'],['hist-a','29-1','A'],['older','28-3','A']]){
   await db.doc('asignaciones/'+key).set({cycle:code,program,group:code+' '+program+'1',subjectId:'FICT',moodleId:key,normalizedMoodleId:key,status:'EN_REVISION',revision:1,createdBy:'systems',createdAt:'2026-01-01',sharedGroups:[]});
   await db.doc('grupos/'+key).set({fullGroup:code+' '+program+'1',cycleCode:code,programAbbreviation:program,status:'Activo',modality:'Escolarizado',section:'01'});
  }
  const cycles=createCycleService(db),r03=createR03Service(db,{templateDeclarations:false}),r04=createR04Service(db);
  assert.equal((await request('research','asignaciones/now-a')).status,403);await cycles.inspect({uid:'systems'});
  for(const uid of Object.keys(profiles)){for(const id of ['now-a','hist-a'])assert.equal((await request(uid,'asignaciones/'+id)).status,200);assert.equal((await request(uid,'asignaciones/older')).status,403);}
  assert.equal((await request('research','asignaciones/now-b')).status,200);assert.equal((await request('limited','asignaciones/now-b')).status,403);
  pass('Rules allow operative/previous reads, global Research and CA consultation; preserve restricted programs; older rows denied including Systems');
  assert.equal((await query('research','29-2')).status,200);assert.equal((await query('limited','29-2','A')).status,200);
  assert.equal((await query('research','28-3')).status,403);assert.equal((await query('research')).status,403);
  assert.equal((await request('research','ciclo_control/operativo','PATCH',{fields:fields({assignmentReadCycles:['28-3']})})).status,403);
  pass('Filtered ordinary queries work; unbounded/older queries and client changes to the derived control are denied');
  for(const uid of ['research','gtu','systems'])assert.equal((await request(uid,'asignaciones/hist-a','PATCH',{fields:fields({studentEnrollments:'MODIFIED'})})).status,403);
  for(const [action,payload] of [['assignment.edit',{studentEnrollments:'MODIFIED'}],['enrollment.edit',{studentEnrollments:'MODIFIED'}],['moodle.status',{status:'CARGADO_MOODLE'}]]){
   await assert.rejects(r03.execute({uid:'systems'},{action,operationId:'hist-'+action.replaceAll('.','-'),targetId:'hist-a',expectedRevision:1,payload,reason:'Sólo fixture'}),/CAPTURA_BLOQUEADA|histórico/);
  }
  assert.equal((await db.doc('asignaciones/hist-a').get()).data().revision,1);
  pass('Historical assignment stays read-only through direct Rules and server edit/enrollment/Moodle commands');
  await db.doc('usuarios/gtu').set({...profiles.gtu,baseRole:'ALTA_DOCENTES',permissions:P.levels({docentes:'EDIT'})});
  assert.equal((await request('gtu','asignaciones/now-a')).status,403);
  await db.doc('usuarios/gtu').set(profiles.gtu);assert.equal((await request('gtu','asignaciones/now-a')).status,200);
  assert.equal((await request('research','recuperacion_asignaciones/fixture')).status,403);
  await assert.rejects(cycles.execute({uid:'gtu'},{action:'closeCapture',cycleId:'current',operationId:'gtu-no-extra',expectedRevision:1}),/Permiso insuficiente/);
  pass('GTU follows changed role immediately; no diagnostic exception, cycle administration or private-recovery grant');
  assert.equal((await r04.exportCheck({uid:'systems'},{cycle:'29-2',ids:['now-a']})).rows.length,1);
  await assert.rejects(r04.exportCheck({uid:'systems'},{cycle:'28-3',ids:['older']}),/consulta ordinaria/);
  pass('Server export obeys the same moving window rather than bypassing it through an old identifier');
  const beforeUsers=(await db.collection('usuarios').get()).docs.map(d=>({id:d.id,value:d.data(),version:d.updateTime.toMillis()}));
  await cycles.execute({uid:'systems'},{action:'closeCapture',cycleId:'current',operationId:'close-capture',expectedRevision:1});
  const reopening=await r03.execute({uid:'gtu'},{action:'request.create',model:'system',operationId:'request-reopen',payload:{type:'REABRIR_CAPTURA',cycle:'29-2',program:'A'}}).catch(e=>e);
  // GTU's empty program list cannot acquire capture/request authority for A.
  assert(reopening instanceof Error);assert.match(reopening.message,/Programa fuera de ámbito/);
  await db.doc('solicitudes_sistemas/reopen-fixture').set({type:'REABRIR_CAPTURA',requestType:'REABRIR_CAPTURA',cycle:'29-2',program:'A',requestedProgram:'A',status:'PENDIENTE',revision:1});
  await r03.execute({uid:'systems'},{action:'request.resolve',model:'system',targetId:'reopen-fixture',operationId:'resolve-reopen',expectedRevision:1,expectedCycleRevision:2,payload:{},reason:'Sólo fixture'});
  assert.deepEqual((await db.doc('ciclo_control/operativo').get()).data().assignmentReadCycles,['29-2','29-1']);
  pass('R03 reopening preserves the derived window; GTU empty programs never becomes a global editing grant');
  await cycles.execute({uid:'systems'},{action:'closeCapture',cycleId:'current',operationId:'close-again',expectedRevision:3});
  await cycles.execute({uid:'systems'},{action:'close',cycleId:'current',operationId:'finish-current',expectedRevision:4});
  assert.equal((await request('research','asignaciones/now-a')).status,200);assert.equal((await request('research','asignaciones/hist-a')).status,403);
  // Setup the post-retirement catalogue, not a test/repetition of R04 retirement.
  await db.doc('ciclos/history').delete();
  await cycles.execute({uid:'systems'},{action:'create',operationId:'next-cycle',payload:{code:'29-3',label:'Nuevo ciclo ficticio'}});
  await db.doc('asignaciones/new-cycle').set({cycle:'29-3',program:'B',status:'EN_CAPTURA'});
  assert.deepEqual((await db.doc('ciclo_control/operativo').get()).data().assignmentReadCycles,['29-3','29-2']);
  assert.equal((await request('research','asignaciones/new-cycle')).status,200);assert.equal((await request('research','asignaciones/now-a')).status,200);
  assert.equal((await request('research','asignaciones/hist-a')).status,403);
  assert.deepEqual((await db.collection('usuarios').get()).docs.map(d=>({id:d.id,value:d.data(),version:d.updateTime.toMillis()})),beforeUsers);
  pass('Close/create rotates access automatically to operative and immediate previous without any profile rewrite or new approval');
  await db.doc('ciclos/next-cycle').update({status:'Cerrado'});
  assert.equal((await request('research','asignaciones/new-cycle')).status,403);
  await cycles.inspect({uid:'systems'});assert.equal((await request('research','asignaciones/new-cycle')).status,200);
  pass('Stale derived control cannot expose a cycle whose live state changed; inspection restores only the correct historical slot');
  await db.terminate();
 },{realRules:'deployment/r04/firestore.rules'});
}catch(error){cases.push({name:'Affected moving window',state:'FAIL',error:error.stack});process.exitCode=1;}
finally{if(app){try{await getFirestore(app).terminate();}catch{}await app.delete();}await auth?.stop();}
const report={cases,realFirebaseTouched:false,live4225Accessed:false,workersStarted:false,retentionTestsRepeated:false,humanAcceptance:false,executor:'Codex'};
await writeFile(join(folder,'validation.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({folder,...report},null,2));
