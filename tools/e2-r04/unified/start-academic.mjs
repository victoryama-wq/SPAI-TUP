import {spawn} from 'node:child_process';
import {readFileSync,openSync,writeFileSync,existsSync,realpathSync} from 'node:fs';
import {resolve,join,delimiter,relative,isAbsolute} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
process.env.SPAI_LOCAL_TEST_ISOLATED='true';process.env.SPAI_LOCAL_SYNTHETIC='true';process.env.SPAI_LOCAL_TEST_SLOT='rat04-01';
const {root,localEnvironment}=await import('../../local/config.mjs');
const meta=JSON.parse(readFileSync(resolve(root,'.local/unified-working/current.json'),'utf8'));
// A restart must recover the latest saved working state, not the initial import.
// An invalid checkpoint blocks startup: it must never silently revert user work.
const latest=join(meta.folder,'latest-export.json');
const source=existsSync(latest)
 ? JSON.parse(readFileSync(latest,'utf8')).path
 : join(meta.folder,'academic-import');
const sourceRelative=relative(realpathSync(meta.folder),realpathSync(source));
if(!sourceRelative||sourceRelative.startsWith('..')||isAbsolute(sourceRelative))throw Error('CHECKPOINT_OUTSIDE_WORKING_COPY');
const exported=JSON.parse(readFileSync(join(source,'firebase-export-metadata.json'),'utf8'));
for(const service of ['auth','firestore','storage'])if(!exported[service])throw Error('CHECKPOINT_INCOMPLETE: '+service);
for(const port of [60080,61099,57001,61199,56400,56500,61150,61299,61499]){
 const s=createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(port,'127.0.0.1',ok)});await new Promise(ok=>s.close(ok));
}
const env=localEnvironment();const pathKey=Object.keys(env).find(k=>k.toLowerCase()==='path')||'PATH';
env[pathKey]=resolve(root,'../SPAI-TUP-CONTINUIDAD/tools/runtime/jdk-21.0.13+9/bin')+delimiter+env[pathKey];
env.FIREBASE_CLI_DISABLE_UPDATE_CHECK='true';env.CI='true';
const log=openSync(join(meta.folder,'academic-services.log'),'a');
const child=spawn(process.execPath,['node_modules/firebase-tools/lib/bin/firebase.js','emulators:start','--project','demo-spai-tup','--config','.local-emulators.unified.json','--only','auth,firestore,functions,storage','--non-interactive','--import',source],{cwd:root,env,stdio:['ignore',log,log],windowsHide:true});
writeFileSync(join(meta.folder,'academic-runtime.json'),JSON.stringify({pid:process.pid,emulatorPid:child.pid,source,realConnections:false},null,2));
let ready=false;
for(let i=0;i<180;i++){
 if(child.exitCode!==null)throw Error('EMULATORS_STOPPED: '+child.exitCode);
 try{const r=await fetch('http://127.0.0.1:57001/demo-spai-tup/us-central1/syncUserProfileByEmail',{method:'POST',headers:{'content-type':'application/json'},body:'{"data":{}}',signal:AbortSignal.timeout(1500)});const x=await r.json();if(x.error?.status==='UNAUTHENTICATED'){ready=true;break;}}catch{}
 await delay(500);
}
if(!ready)throw Error('ACADEMIC_START_TIMEOUT');
console.log('ACADEMIC_RECOVERED_WORKING_COPY_READY');
// Export to fresh directories only. No reset/seed and never overwrite the import.
let saving=false;
async function save(){if(saving)return;saving=true;try{
 const path=join(meta.folder,'saved-'+Date.now());
 const r=await fetch('http://127.0.0.1:56400/_admin/export',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path,initiatedBy:'SPAI unified working copy',targets:['auth','firestore','storage']}),signal:AbortSignal.timeout(60000)});
 if(!r.ok)throw Error('EXPORT_FAILED');
 const exported=JSON.parse(readFileSync(join(path,'firebase-export-metadata.json'),'utf8'));
 for(const service of ['auth','firestore','storage'])if(!exported[service])throw Error('EXPORT_INCOMPLETE: '+service);
 writeFileSync(join(meta.folder,'latest-export.json'),JSON.stringify({path,at:new Date().toISOString()}));
}finally{saving=false;}}
await save();setInterval(()=>save().catch(e=>console.error(e.message)),300000);
process.on('SIGINT',async()=>{await save();child.kill('SIGINT');});process.on('SIGTERM',async()=>{await save();child.kill('SIGTERM');});
