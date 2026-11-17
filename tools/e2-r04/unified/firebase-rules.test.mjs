// Only the new release-fence branch: do not rerun preserved R04 suites.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {profile} from '../c05-plan/fixtures.mjs';
const req=createRequire(join(root,'package.json')),fr=createRequire(join(root,'functions/package.json'));
const {AuthEmulator}=req('firebase-tools/lib/emulator/auth'),admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore');
const output=resolve(process.argv[2]);await mkdir(output,{recursive:true});const folder=await mkdtemp(join(output,'release-rules-'));
const cases=[];let auth,app;
try{await withFirestoreLab(folder,async lab=>{
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const project='demo-spai-r04-c05-plan-source',uid='release-fence-fixture';
 Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:'+port});
 auth=new AuthEmulator({host:'127.0.0.1',port,projectId:project,singleProjectMode:'Error'});await auth.start();
 app=admin.initializeApp({projectId:project},'release-rules-'+randomUUID());const db=getFirestore(app);
 await app.auth().createUser({uid,email:'release-fence@fixture.invalid',password:'Fixture-only-2026!'});
 await db.doc('usuarios/'+uid).set({...profile,authUid:uid});
 await db.doc('ciclos/fixture').set({code:'26-3',status:'Cerrado'});
 await db.doc('r04_control/release-policy').set({schemaVersion:1,state:'READY',protectedCatalogs:true,retirementState:'OPEN'});
 const signed=await fetch('http://127.0.0.1:'+port+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'release-fence@fixture.invalid',password:'Fixture-only-2026!',returnSecureToken:true})});
 assert.equal(signed.status,200);const token=(await signed.json()).idToken;
 const request=async(path,method='GET',body)=>{
  const result=await fetch('http://127.0.0.1:'+lab.ports.origin+'/v1/projects/'+project+'/databases/(default)/documents/'+path,{method,headers:{Authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const value=await result.json();
  if(value.error?.message?.includes('evaluation error')){
   const coverage=await fetch('http://127.0.0.1:'+lab.ports.origin+'/emulator/v1/projects/'+project+':ruleCoverage');
   await writeFile(join(folder,'denial-coverage.json'),JSON.stringify(await coverage.json()));
  }
  assert(!/maximum.*expression|undefined|invalid argument/i.test(value.error?.message||''),value.error?.message);
  return result.status;
 };
 const subject={fields:{subjectId:{stringValue:'FICTITIOUS'},name:{stringValue:'Materia ficticia'}}};
 assert.equal(await request('ciclos/fixture'),200);assert.equal(await request('asignaturas/FICTITIOUS','PATCH',subject),200);
 cases.push({name:'READY/OPEN: authorized original cycle read and catalog write',state:'PASS'});
 await db.doc('r04_control/release-policy').update({retirementState:'LOCKED'});
 assert.equal(await request('ciclos/fixture'),403);assert.equal(await request('asignaturas/FICTITIOUS','PATCH',subject),403);
 assert.equal(await request('usuarios/'+uid),200);assert.equal(await request('r04_control/release-policy'),403);
 cases.push({name:'LOCKED: partial academic view and client writes denied; identity remains accessible',state:'PASS'});
 await db.doc('r04_control/release-policy').update({retirementState:'FINISHED'});
 assert.equal(await request('ciclos/fixture'),200);assert.equal(await request('asignaturas/FICTITIOUS','PATCH',subject),200);
 cases.push({name:'FINISHED: original authorized routes reopen',state:'PASS'});
 await db.terminate();
},{realRules:true});}catch(error){cases.push({name:'Affected rules',state:'FAIL',error:error.stack});process.exitCode=1;}
finally{await app?.delete();await auth?.stop();}
await writeFile(join(folder,'validation.json'),JSON.stringify({cases,realFirebaseTouched:false,tokensRecorded:false},null,2));
console.log(JSON.stringify({folder,cases},null,2));
