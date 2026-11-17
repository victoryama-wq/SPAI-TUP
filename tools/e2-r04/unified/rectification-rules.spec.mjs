// Authenticated requests to owned emulators. Private data must remain server-only.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {profile} from '../c05-plan/fixtures.mjs';
const req=createRequire(join(root,'package.json')),fr=createRequire(join(root,'functions/package.json'));
const {AuthEmulator}=req('firebase-tools/lib/emulator/auth'),admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore');
const parent=join(root,'verification/rectificacion-20261113');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'rules-')),results=[],trace=[];let auth,app;
try{await withFirestoreLab(folder,async lab=>{
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 assert.notEqual(port,61099);assert.notEqual(lab.ports.origin,60080);
 const project='demo-spai-r04-c05-plan-source',uid='rectification-rules';
 Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:'+port,SPAI_LOCAL_MODE:'true'});
 auth=new AuthEmulator({host:'127.0.0.1',port,projectId:project,singleProjectMode:'Error'});await auth.start();
 app=admin.initializeApp({projectId:project},'rules-'+randomUUID());const db=getFirestore(app);
 await app.auth().createUser({uid,email:'rectification@fixture.invalid',password:'Fixture-only-2026!'});
 await db.doc('usuarios/'+uid).set({...profile,authUid:uid,name:'Sistemas de prueba'});
 const signed=await fetch(`http://127.0.0.1:${port}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local-only`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'rectification@fixture.invalid',password:'Fixture-only-2026!',returnSecureToken:true})});
 assert.equal(signed.status,200);const token=(await signed.json()).idToken;assert(token);
 const request=async(path,method='GET',body)=>{const url=`http://127.0.0.1:${lab.ports.origin}/v1/projects/${project}/databases/(default)/documents/${path}`;
  const response=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const value=await response.json();
  trace.push({path,method,status:response.status,response:value});return {status:response.status,value};};
 const own=await request('usuarios/'+uid);assert.equal(own.status,200);assert.equal(own.value.fields.authUid.stringValue,uid);
 results.push({id:'RECT-RULES-AUTHENTICATED-POSITIVE',status:'PASS',contract:'El actor autenticado consulta su perfil; el transporte y la autenticación funcionan.'});
 const rules=await readFile(join(root,'firestore.rules'),'utf8');
 for(const collection of ['recuperacion_asignaciones','r04_copy_gates','r04_copy_jobs','operaciones_r04','r04_control','ciclos_retirados']){
  const path=collection+'/owned-rule-fixture',original={schema:1,fixture:true,copyId:'test',generation:'g1'};await db.doc(path).set(original);
  assert(rules.includes(`match /${collection}/{id} { allow read, write: if false; }`),'Explicit server-only policy missing: '+collection);
  for(const method of ['GET','PATCH','DELETE']){const r=await request(path,method,method==='PATCH'?{fields:{generation:{stringValue:'g2'}}}:undefined);
   assert.equal(r.status,403);assert.equal(r.value.error?.status,'PERMISSION_DENIED');assert(!/evaluation error|maximum.*expression|undefined|invalid argument/i.test(r.value.error?.message||''));}
  assert.deepEqual((await db.doc(path).get()).data(),original);assert.equal((await request('usuarios/'+uid)).status,200);
  results.push({id:'RECT-RULES-SERVER-ONLY-'+collection,status:'PASS',contract:'GET, PATCH y DELETE directos denegados por política explícita; control autenticado positivo antes/después y contenido intacto.'});
 }
},{realRules:true});}catch(e){results.push({id:'HARNESS',status:'FAIL',error:e.stack});process.exitCode=1;}finally{await app?.delete();await auth?.stop();}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',results,trace,scope:'Rules reales y peticiones autenticadas en emuladores propios. Sin tokens en la evidencia. No es aceptación humana.',demo4225Accessed:false},null,2));
console.log(JSON.stringify({folder,results},null,2));
