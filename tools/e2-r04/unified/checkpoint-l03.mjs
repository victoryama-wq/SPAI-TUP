import assert from 'node:assert/strict';
import {readFile,writeFile,cp,mkdir,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const root=resolve(import.meta.dirname,'../../..'),require=createRequire(resolve(root,'functions/package.json'));
const running=JSON.parse(await readFile(resolve(root,'.local/l03-review/running.json'),'utf8'));
assert.equal(running.pid,20460);assert.equal(running.project,'demo-spai-r04-c05-plan-source');
const meta=JSON.parse(await readFile(resolve(root,'.local/unified-working/current.json'),'utf8'));
const folder=join(meta.folder,'l03-switch-checkpoint');await mkdir(folder);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const base='http://127.0.0.1:24080/v1/projects/'+running.project+'/databases/(default)/documents';
async function request(url,body){const r=await fetch(url,{method:body?'POST':'GET',headers:{authorization:'Bearer owner','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});assert(r.ok);return r.json();}
async function snapshot(){const rows=[];async function scan(parent=''){let page;
 do{const c=await request(base+(parent?'/'+parent:'')+':listCollectionIds',{pageSize:100,...(page?{pageToken:page}:{})});
 for(const col of c.collectionIds??[]){let next;const path=[parent,col].filter(Boolean).join('/');do{
 const q=new URLSearchParams({pageSize:'200',showMissing:'true',...(next?{pageToken:next}:{})});const docs=await request(base+'/'+path+'?'+q);
 for(const d of docs.documents??[]){rows.push(d);await scan(d.name.split('/documents/')[1]);}next=docs.nextPageToken;
 }while(next);}page=c.nextPageToken;}while(page);}
 await scan();return rows.sort((a,b)=>a.name.localeCompare(b.name));}
process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:25099';
const admin=require('firebase-admin'),app=admin.initializeApp({projectId:running.project},'checkpoint-switch');
const accounts=(await app.auth().listUsers()).users.map(x=>x.toJSON());
const before=await snapshot();await cp(running.folder,join(folder,'operator-and-checkpoint'),{recursive:true,errorOnExist:true,force:false});
for(const file of await readdir(join(running.folder,'operator/operator-records'))){const r=JSON.parse(await readFile(join(running.folder,'operator/operator-records',file),'utf8'));assert(['CONFIRMED','REJECTED'].includes(r.state),'No se interrumpe un trabajo incierto o en curso');}
await cp(running.build,join(folder,'build'),{recursive:true,errorOnExist:true,force:false});
const after=await snapshot(),accountsAfter=(await app.auth().listUsers()).users.map(x=>x.toJSON());
assert.equal(hash(before),hash(after),'El origen cambió mientras se guardaba');assert.equal(hash(accounts),hash(accountsAfter));
await writeFile(join(folder,'firestore-private.json'),JSON.stringify(before),{flag:'wx'});
await writeFile(join(folder,'auth-private.json'),JSON.stringify(accounts),{flag:'wx'});
const report={verifiedAt:new Date().toISOString(),pid:running.pid,source:running.project,documents:before.length,authAccounts:accounts.length,
 firestoreHash:hash(after),authHash:hash(accountsAfter),noInFlightOperator:true,stableDuringCapture:true,originalFilesChanged:false,restorationTested:false};
await writeFile(join(folder,'verification.json'),JSON.stringify(report,null,2),{flag:'wx'});await app.delete();console.log(JSON.stringify(report));
