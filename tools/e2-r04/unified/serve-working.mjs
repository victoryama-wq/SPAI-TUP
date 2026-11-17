// Single review origin. Real academic emulators + existing simulated persistent lab.
// No seed, reset, deletion adapter, permission alias or automatic job execution.
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {sourceVersion} from '../../release-review/source-version.mjs';
import {createService} from '../rat04-03-integration/service.mjs';
import {serve} from '../rat04-03-ui/server.mjs';
import {spaiCopySession} from './copy-session.mjs';
import {persistentCoordination} from '../copy-coordination/persistent-bridge.mjs';
const root=resolve(import.meta.dirname,'../../..'),require=createRequire(resolve(root,'functions/package.json'));
const meta=JSON.parse(await readFile(resolve(root,'.local/unified-working/current.json'),'utf8'));
Object.assign(process.env,{FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:61099',FIRESTORE_EMULATOR_HOST:'127.0.0.1:60080',SPAI_LOCAL_MODE:'true'});
const {initializeApp}=require('firebase-admin/app'),{getAuth}=require('firebase-admin/auth'),{getFirestore}=require('firebase-admin/firestore');
const app=initializeApp({projectId:'demo-spai-tup'},'unified-working'),auth=getAuth(app),db=getFirestore(app);
const env=spaiCopySession(auth,async uid=>(await db.doc('usuarios/'+uid).get()).data());
const service=await createService(env,{run:meta.run,scenario:meta.scenario,
  coordinationFactory:persistentCoordination(db,{custodyRoot:resolve(root,'functions',process.env.SPAI_CONSOLIDATED_CUSTODY||'../.local/rat04-01/custody')})});
const identity=sourceVersion(root);
if(identity.applicationFingerprint!==meta.codeIdentity.applicationFingerprint)throw Error('BUILD_IDENTITY_CHANGED_REBUILD_REQUIRED');
const walk=async p=>(await Promise.all((await readdir(p,{withFileTypes:true})).map(e=>e.isDirectory()?walk(join(p,e.name)):[join(p,e.name)]))).flat();
const h=createHash('sha256');for(const p of (await walk(meta.build)).filter(p=>!p.endsWith('demo-version.json')).sort())h.update(relative(meta.build,p)).update(await readFile(p));
const version={sha:identity.head,worktreeModified:true,applicationFingerprint:identity.applicationFingerprint,compilation:meta.compilation,scenario:'unified-4225',production:false,realDestruction:false,
  artifactSha256:h.digest('hex'),builtAt:new Date().toISOString(),sourceCheckpoint:meta.sourceCheckpoint,originalDataModified:false,
  scope:['Asignaciones y recuperación','Ciclos retirados: consulta privada','Conciliación y Bitácora','Ensayo persistente sin borrado','Operador L03 local','Sistemas unificado']};
await writeFile(join(meta.build,'demo-version.json'),JSON.stringify(version,null,2));
const http=await serve(env,service,4225,{root:meta.build,version,systemsOnly:true});
const runtime={...version,pid:process.pid,origin:http.origin,workingFolder:meta.folder,persistentRun:meta.run,scenario:meta.scenario,
  academicServices:{projectId:'demo-spai-tup',auth:61099,firestore:60080,functions:57001,storage:61199},restorationTarget:26080};
await writeFile(resolve(root,'.local/unified/running.json'),JSON.stringify(runtime,null,2));
await writeFile(join(meta.folder,'served.json'),JSON.stringify(runtime,null,2));
console.log(JSON.stringify(runtime));
async function stop(){await http.stop();service.close();await app.delete();}
process.once('SIGINT',stop);process.once('SIGTERM',stop);
