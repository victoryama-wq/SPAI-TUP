// New launcher wiring against an owned Firestore emulator and fictional records.
// No browser demo, live project, imported data, real provider or deletion.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {initializeControl} from '../rat04-03-integration/service.mjs';
import {spaiCopySession} from './copy-session.mjs';
import {createCoordinatedCopyService} from './l05-coordinated-entry.mjs';

const require=createRequire(resolve(root,'functions/package.json'));
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const sha=b=>createHash('sha256').update(b).digest('hex');
const parent=join(root,'.local/l05-coordinated-emulator');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'run-'));let service,app,fatal;const results=[];
const uid='sistemas-l05-fixture',other='coord-l05-fixture';
const profile={authUid:uid,status:'Activo',name:'Sistemas ficticio',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2};
const archive={schemaVersion:1,assignmentId:'fixture-l05-assignment',originalPath:'asignaciones/fixture-l05-assignment',generation:'fixture-generation-1',revision:1,
 state:'RECOVERABLE',deletedAt:new Date(Date.now()-86400000).toISOString(),snapshot:{cycle:'27-1',program:'ADM',status:'EN_REVISION',revision:1,moodleId:'FIXTURE-L05'},
 deletedByUid:uid,deletedByName:profile.name,deletedReason:'Únicamente prueba aislada'};
try {
 await withFirestoreLab(folder,async lab=>{
  assert.notEqual(lab.ports.origin,60080);assert.notEqual(lab.ports.target,60080);
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;process.env.SPAI_LOCAL_MODE='true';
  app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'l05-'+randomUUID());
  const db=getFirestore(app,'c05-l05-integration'),auth={
   async verifyIdToken(token){if(token==='fixture-systems')return {uid};if(token==='fixture-coordination')return {uid:other};throw Error('DENIED');},
   async getUser(){return {disabled:false};}
  };
  await db.doc('usuarios/'+uid).set(profile);
  await db.doc('usuarios/'+other).set({...profile,authUid:other,baseRole:'COORDINACION_ACADEMICA',name:'Coordinación ficticia'});
  const archiveRef=db.doc('recuperacion_asignaciones/fixture-l05-archive');await archiveRef.set(archive);
  const run='fixture-l05-emulator-'+randomUUID(),scenario='fixture-l05';initializeControl(run,scenario);
  const custody=join(folder,'fictional-custody');await mkdir(custody);
  const env=spaiCopySession(auth,async id=>(await db.doc('usuarios/'+id).get()).data());
  service=await createCoordinatedCopyService({db,env,run,scenario,custodyRoot:custody});
  const catalog=await service.call('fixture-systems','GET','/catalog');
  assert.ok(catalog.some(c=>c.kind==='INDIVIDUAL'&&c.sourceGeneration==='fixture-generation-1'&&!c.selectable));
  assert.deepEqual((await archiveRef.get()).data(),archive);
  results.push({id:'L05-REAL-COORDINATED-CATALOG',status:'PASS',observed:'Coordinador conectado, copia individual visible y protegida; origen intacto.'});
  await assert.rejects(()=>service.call('fixture-coordination','GET','/catalog'));
  assert.deepEqual((await archiveRef.get()).data(),archive);
  results.push({id:'L05-REAL-UNAUTHORIZED',status:'PASS',observed:'Coordinación rechazada sin cambiar el origen ficticio.'});
  service.close();service=null;await deleteApp(app);app=null;
 });
}catch(e){fatal=e.stack;process.exitCode=1;}
finally{service?.close();if(app)await deleteApp(app);}
const result={at:new Date().toISOString(),executor:'Codex',cases:results,failures:fatal??null,
 code:{entrySha256:sha(await readFile(join(root,'tools/e2-r04/unified/l05-coordinated-entry.mjs'))),testSha256:sha(await readFile(fileURLToPath(import.meta.url))),
 candidateFingerprint:'f6a690b111f0b21d858241922bba6009fc90b7ab62bdad46c5ac76aefceb9134'},
 scope:'Emulador Firestore propio, Auth simulado, control SQLite y registros ficticios; no UI, proveedor real ni Rules autenticadas.',
 demo4225Accessed:false,realDestruction:false};
await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({folder,results,failures:fatal??null,demo4225Accessed:false},null,2));
