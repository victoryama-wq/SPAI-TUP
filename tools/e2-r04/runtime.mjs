import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,dirname,delimiter} from 'node:path';
import {createServer} from 'node:net';
import {root,config,localEnvironment} from '../local/config.mjs';
const slot=process.env.SPAI_LOCAL_TEST_SLOT;
const target=new Map([
 ['r04-revision',{firestore:24080,folder:'r04'}],
 ['r04-conciliation',{firestore:25080,folder:'r04-conciliation'}],
 ['r04-ui-review',{firestore:28080,folder:'r04-ui-review'}],
]).get(slot);
if(!target||config.firestore!==target.firestore||process.env.SPAI_LOCAL_SYNTHETIC!=='true')throw Error('Sólo instancia R04 aislada ficticia.');
const folder=resolve(root,'.local',target.folder);mkdirSync(folder,{recursive:true});
const checkpoint=process.env.SPAI_R04_CHECKPOINT;
if(checkpoint&&!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(checkpoint))throw Error('Indica sólo el nombre de un checkpoint privado de R04.');
const importDir=resolve(folder,'exports',checkpoint||'latest');
const canImport=existsSync(resolve(importDir,'firebase-export-metadata.json'))&&(slot==='r04-revision'||Boolean(checkpoint));
if(checkpoint&&!canImport)throw Error('Checkpoint indicado no disponible; no se iniciará una instancia vacía.');
const cli=JSON.parse(readFileSync(resolve(root,'firebase.local.json'),'utf8'));
for(const k of ['auth','firestore','functions','storage','hub','ui'])cli.emulators[k].port=config[k];
const offset=target.firestore-24080;
cli.emulators.ui.enabled=false;cli.emulators.logging.port=20500+offset;cli.emulators.firestore.websocketPort=25150+offset;
cli.emulators.eventarc={host:'127.0.0.1',port:25299+offset};cli.emulators.tasks={host:'127.0.0.1',port:25499+offset};
for(const port of [config.firestore,config.auth,config.functions,config.storage,config.hub,20500+offset,25150+offset,25299+offset,25499+offset]){
 const s=createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(port,'127.0.0.1',ok);});await new Promise(ok=>s.close(ok));
}
cli.firestore.rules=resolve(root,'firestore.rules');cli.firestore.indexes=resolve(root,'firestore.indexes.json');cli.storage.rules=resolve(root,'storage.rules');cli.functions[0].source='../../functions';
const file=resolve(folder,'firebase.json');writeFileSync(file,JSON.stringify(cli,null,2));
const env=localEnvironment(),jdk=resolve(root,'../SPAI-TUP-CONTINUIDAD/tools/runtime/jdk-21.0.13+9/bin'),node22=resolve(root,'../SPAI-TUP-CONTINUIDAD/tools/runtime/node-v22.14.0-win-x64/node.exe');
if(!existsSync(resolve(jdk,'java.exe')))throw Error('Falta JDK local; no descargar automáticamente.');
if(!existsSync(node22))throw Error('Falta Node 22 local; no descargar automáticamente.');
const pathKey=Object.keys(env).find(k=>k.toLowerCase()==='path')||'PATH';env[pathKey]=jdk+delimiter+dirname(node22)+delimiter+env[pathKey];
env.CI='true';env.JAVA_TOOL_OPTIONS='"-Djdk.net.unixdomain.tmpdir='+folder+'"';
const uiReview=slot==='r04-ui-review';
if(uiReview){
 const tmp=resolve(folder,'tmp'),cache=resolve(process.env.USERPROFILE,'.cache/firebase/emulators');
 if(!['cloud-firestore-emulator-v1.22.0.jar','cloud-storage-rules-runtime-v1.1.3.jar'].every(name=>existsSync(resolve(cache,name)))){
  throw Error('Faltan los emuladores en caché; no descargar automáticamente.');
 }
 mkdirSync(tmp,{recursive:true});
 Object.assign(env,{TEMP:tmp,TMP:tmp,XDG_CONFIG_HOME:resolve(folder,'cli-config'),APPDATA:resolve(folder,'appdata'),
  CLOUDSDK_CONFIG:resolve(folder,'gcloud'),FIREBASE_EMULATORS_PATH:cache,FIREBASE_CLI_DISABLE_UPDATE_CHECK:'true',
  JAVA_TOOL_OPTIONS:'"-Djdk.net.unixdomain.tmpdir='+tmp+'"'});
}
const args=[resolve(root,'node_modules/firebase-tools/lib/bin/firebase.js'),'emulators:start','--project','demo-spai-tup','--config',file,'--only','auth,firestore,functions,storage','--non-interactive'];
if(canImport)args.push('--import',importDir);
args.push('--export-on-exit',resolve(folder,'exports/exit-'+Date.now()));
const child=spawn(node22,args,{cwd:uiReview?folder:root,env,stdio:'inherit',windowsHide:true});
writeFileSync(resolve(folder,'runtime.json'),JSON.stringify({pid:child.pid,projectId:'demo-spai-tup',firestore:config.firestore,synthetic:true}));
process.exitCode=await new Promise((ok,no)=>{child.once('error',no);child.once('exit',ok);});
