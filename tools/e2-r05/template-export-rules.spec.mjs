import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {withFirestoreLab} from '../e2-r04/c05-plan/firestore-lab.mjs';
const root=resolve(import.meta.dirname,'../..');
const deps=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/package.json'));
const admin=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const {AuthEmulator}=deps('firebase-tools/lib/emulator/auth');
const parent=resolve(root,'.local/r05-export-rules');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));
let app,auth;
try {
 await withFirestoreLab(folder,async lab=>{
  const server=createServer();await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
  const authPort=server.address().port;await new Promise(ok=>server.close(ok));
  const project='demo-spai-r04-c05-plan-source';
  auth=new AuthEmulator({host:'127.0.0.1',port:authPort,projectId:project,singleProjectMode:'Error'});await auth.start();
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:'+authPort;
  app=admin.initializeApp({projectId:project},'r05-export-rules-'+Date.now());const db=app.firestore();
  await app.auth().createUser({uid:'systems',email:'systems@fixture.invalid',password:'Fixture-only-2026!'});
  await db.doc('usuarios/systems').set({authUid:'systems',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',name:'Sistemas ficticio'});
  await db.doc('r04_control/release-policy').set({schemaVersion:1,state:'READY',protectedCatalogs:true});
  await db.doc('asignaciones/a').set({cycle:'27-1',program:'MAH',revision:1,moodleTemplateHistory:[]});
  await db.doc('moodle_exportaciones_r05/fixture').set({actorId:'systems',state:'LISTO'});
  const login=await fetch(`http://127.0.0.1:${authPort}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only`,{
   method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'systems@fixture.invalid',password:'Fixture-only-2026!',returnSecureToken:true})}).then(r=>r.json());
  assert(login.idToken);
  const base=`http://127.0.0.1:${lab.ports.origin}/v1/projects/${project}/databases/(default)/documents/`;
  const request=(path,method='GET',body)=>fetch(base+path,{method,headers:{authorization:'Bearer '+login.idToken,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal((await request('asignaciones/a')).status,200,'Control positivo de lectura de asignación.');
  assert.equal((await request('asignaciones/a?updateMask.fieldPaths=moodleTemplateHistory','PATCH',
   {fields:{moodleTemplateHistory:{arrayValue:{values:[]}}}})).status,403,'Cliente no puede falsificar historial.');
  assert.equal((await request('moodle_exportaciones_r05/fixture')).status,403,'Recibos no accesibles al cliente.');
  assert.equal((await request('moodle_exportaciones_r05/fixture','PATCH',
   {fields:{state:{stringValue:'LISTO'}}})).status,403,'Cliente no puede alterar recibos.');
  console.log('template-export-rules: PASS (lectura autorizada y escrituras cliente denegadas en asignación y recibo)');
 },{realRules:true});
} finally {if(app)await app.delete();if(auth)await auth.stop();delete process.env.FIRESTORE_EMULATOR_HOST;delete process.env.FIREBASE_AUTH_EMULATOR_HOST;}
