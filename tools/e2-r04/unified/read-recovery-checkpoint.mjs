// Read an owned working copy of the preserved November 7 checkpoint.
// No application, notification worker, seed or write is run against that archive.
import assert from 'node:assert/strict';
import {readFile,writeFile,cp,mkdir,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const root=resolve(import.meta.dirname,'../../..');
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
const source=resolve(root,'../SPAI-TUP-R04-BAJA-REVISION/.local/r04/exports/session-save-20261107-a1ebfa4');
const stage=join(meta.folder,'recovery-checkpoint-inspection');await mkdir(stage);
async function hashes(dir){const rows=[];async function walk(p){for(const e of await readdir(p,{withFileTypes:true})){const f=join(p,e.name);if(e.isDirectory())await walk(f);else rows.push([relative(dir,f),createHash('sha256').update(await readFile(f)).digest('hex')]);}}await walk(dir);return rows.sort((a,b)=>a[0].localeCompare(b[0]));}
const before=await hashes(source);await cp(source,join(stage,'import'),{recursive:true,errorOnExist:true,force:false});
assert.deepEqual(await hashes(join(stage,'import')),before);
for(const port of [24080,24081]){const s=createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(port,'127.0.0.1',ok);});await new Promise(ok=>s.close(ok));}
const java=resolve(root,'../SPAI-TUP-CONTINUIDAD/tools/runtime/jdk-21.0.13+9/bin/java.exe');
const jar=join(process.env.USERPROFILE,'.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar');
const child=spawn(java,['-Duser.language=en','-Duser.country=US','-jar',jar,'--host','127.0.0.1','--port','24080','--websocket_port','24081','--project_id','demo-spai-tup','--rules',join(root,'tools/e2-r04/c05-plan/deny-client.rules'),'--seed_from_export',join(stage,'import/firestore_export/firestore_export.overall_export_metadata')],{cwd:stage,windowsHide:true,stdio:['ignore','pipe','pipe']});
let log='';for(const s of [child.stdout,child.stderr])s.on('data',x=>log+=x);
const closed=new Promise(ok=>child.once('close',ok));
try{
  for(let i=0;i<200&&!log.includes('Dev App Server is now running');i++){if(child.exitCode!==null)throw Error(log);await delay(100);}
  assert(log.includes('Dev App Server is now running'),log);
  const base='http://127.0.0.1:24080/v1/projects/demo-spai-tup/databases/(default)/documents';
  async function request(path,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{authorization:'Bearer owner','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});assert(r.ok,await r.clone().text());return r.json();}
  const rows=[];async function scan(parent=''){let token;do{const ids=await request((parent?'/'+parent:'')+':listCollectionIds',{pageSize:100,...(token?{pageToken:token}:{})});for(const id of ids.collectionIds??[]){let page;do{const p=[parent,id].filter(Boolean).join('/');const d=await request('/'+p+'?'+new URLSearchParams({pageSize:'200',showMissing:'true',...(page?{pageToken:page}:{})}));for(const row of d.documents??[]){rows.push(row);await scan(row.name.split('/documents/')[1]);}page=d.nextPageToken;}while(page);}token=ids.nextPageToken;}while(token);}
  await scan();rows.sort((a,b)=>a.name.localeCompare(b.name));
  assert.deepEqual(await hashes(source),before,'Original checkpoint changed');
  await writeFile(join(stage,'firestore-private.json'),JSON.stringify(rows),{flag:'wx'});
  const counts={};for(const r of rows){const c=r.name.split('/documents/')[1].split('/')[0];counts[c]=(counts[c]??0)+1;}
  const report={source,readAt:new Date().toISOString(),documents:rows.length,counts,originalUnchanged:true,originalHashes:before};
  await writeFile(join(stage,'read-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({documents:rows.length,counts,originalUnchanged:true}));
}finally{child.kill();await closed;await writeFile(join(stage,'reader.log'),log);}
