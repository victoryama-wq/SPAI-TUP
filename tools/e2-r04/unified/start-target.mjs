// Reuse the existing internal restoration-target ports. No browser demo here.
import {spawn} from 'node:child_process';
import {readFileSync,mkdirSync,openSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createServer} from 'node:net';
const root=resolve(import.meta.dirname,'../../..');
const meta=JSON.parse(readFileSync(join(root,'.local/unified-working/current.json'),'utf8'));
for(const port of [26080,26081]){const s=createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(port,'127.0.0.1',ok);});await new Promise(ok=>s.close(ok));}
const folder=join(meta.folder,'restoration-target');mkdirSync(folder,{recursive:true});
const java=resolve(root,'../SPAI-TUP-CONTINUIDAD/tools/runtime/jdk-21.0.13+9/bin/java.exe');
const jar=join(process.env.USERPROFILE,'.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar');
const log=openSync(join(folder,'firestore.log'),'a');
const child=spawn(java,['-Duser.language=en','-Duser.country=US','-jar',jar,'--host','127.0.0.1','--port','26080','--websocket_port','26081','--project_id','demo-spai-r04-c05-plan-target','--single_project_mode','true','--single_project_mode_error','true','--rules',join(root,'tools/e2-r04/c05-plan/deny-client.rules')],{cwd:folder,windowsHide:true,stdio:['ignore',log,log]});
writeFileSync(join(folder,'runtime.json'),JSON.stringify({pid:process.pid,childPid:child.pid,port:26080,project:'demo-spai-r04-c05-plan-target',purpose:'Isolated restore validation only'}));
await new Promise(ok=>child.once('close',ok));
