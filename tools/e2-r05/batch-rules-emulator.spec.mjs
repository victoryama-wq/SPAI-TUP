import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withFirestoreLab} from '../e2-r04/c05-plan/firestore-lab.mjs';
const root=resolve(import.meta.dirname,'../..');
const admin=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const {AuthEmulator}=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/package.json'))('firebase-tools/lib/emulator/auth');
const parent=resolve(root,'.local/r05-batch-rules-lab');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));let app,auth;
try{await withFirestoreLab(folder,async lab=>{
 assert.notEqual(lab.ports.origin,4225);assert.notEqual(lab.ports.target,4225);process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
 const socket=createServer();await new Promise((ok,no)=>{socket.once('error',no);socket.listen(0,'127.0.0.1',ok);});
 const authPort=socket.address().port;assert.notEqual(authPort,4225);await new Promise(ok=>socket.close(ok));
 const project='demo-spai-r04-c05-plan-source';auth=new AuthEmulator({host:'127.0.0.1',port:authPort,projectId:project,singleProjectMode:'Error'});await auth.start();
 process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:'+authPort;app=admin.initializeApp({projectId:project},'r05-batch-rules-'+Date.now());const db=app.firestore();
 await app.auth().createUser({uid:'systems',email:'systems@fixture.invalid',password:'Fixture-only-2026!'});
 await db.doc('usuarios/systems').set({authUid:'systems',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',name:'Sistemas ficticio'});
 await db.doc('asignaturas/fixture').set({subjectId:'fixture',name:'FICTICIA'});
 for(const collection of ['importaciones_asignaturas_r05','importaciones_grupos_r05','importaciones_docentes_r05'])await db.doc(collection+'/fixture').set({state:'LISTO'});
 const login=await fetch(`http://127.0.0.1:${authPort}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only`,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'systems@fixture.invalid',password:'Fixture-only-2026!',returnSecureToken:true})}).then(r=>r.json());assert(login.idToken);
 const base=`http://127.0.0.1:${lab.ports.origin}/v1/projects/${project}/databases/(default)/documents/`;
 const request=(path,method='GET',body)=>fetch(base+path,{method,headers:{authorization:'Bearer '+login.idToken,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await request('asignaturas/fixture')).status,200);
 for(const collection of ['importaciones_asignaturas_r05','importaciones_grupos_r05','importaciones_docentes_r05']){
  assert.equal((await request(collection+'/fixture')).status,403);
  assert.equal((await request(collection+'/fixture','PATCH',{fields:{state:{stringValue:'COMPLETADO'}}})).status,403);
 }
 console.log('batch-rules-emulator: PASS (lectura positiva y acceso directo a lotes denegado)');
},{realRules:true});}finally{if(app)await app.delete();if(auth)await auth.stop();delete process.env.FIRESTORE_EMULATOR_HOST;delete process.env.FIREBASE_AUTH_EMULATOR_HOST;}
