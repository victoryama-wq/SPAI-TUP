// Read-only integration checks. No opening, restoration, retirement or simulation command.
import assert from 'node:assert/strict';
import {readFile,writeFile,copyFile,mkdtemp,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const root=resolve(import.meta.dirname,'../../..');
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
const results=[];
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const digest=x=>sha(JSON.stringify(canonical(x)));
async function check(id,fn){try{results.push({id,status:'PASS',observed:await fn()});}catch(e){results.push({id,status:'FAIL',error:e.message});}}
const checkpoint=join(root,meta.sourceCheckpoint);
const manifest=JSON.parse(await readFile(join(checkpoint,'checkpoint.json'),'utf8'));
await check('Original-consolidated-checkpoint-unchanged',async()=>{
 for(const [path,info]of Object.entries(manifest.files)){const b=await readFile(join(checkpoint,path));assert.equal(b.length,info.bytes,path);assert.equal(sha(b),info.sha256,path);}
 return {files:Object.keys(manifest.files).length};
});
await check('Original-Nov7-recovery-checkpoint-unchanged',async()=>{
 const old=JSON.parse(await readFile(join(meta.folder,'recovery-checkpoint-inspection/read-report.json'),'utf8'));
 for(const [path,hash]of old.originalHashes)assert.equal(sha(await readFile(join(old.source,path))),hash,path);
 return {files:old.originalHashes.length};
});
await check('Accepted-simulated-work-not-repeated',async()=>{
 // Inspect a temporary byte copy so the original SQLite cannot acquire sidecars.
 const temp=await mkdtemp(join(meta.folder,'preservation-sqlite-'));
 await copyFile(join(checkpoint,'lab-control.sqlite'),join(temp,'accepted.sqlite'));
 const before=new DatabaseSync(join(temp,'accepted.sqlite'),{readOnly:true});
 const after=new DatabaseSync(join(root,'.local/rat04-03-persistence',meta.run,meta.scenario,'control-simulado.sqlite'),{readOnly:true});
 try{
  const a=JSON.parse(before.prepare('SELECT state FROM control WHERE id=1').get().state),b=JSON.parse(after.prepare('SELECT state FROM control WHERE id=1').get().state);
  const compared=['jobs','operations','intents','locks','events','sequence','activeAssignments'];
  for(const key of compared)assert.equal(digest(b[key]),digest(a[key]),key+' changed');
  for(const key of ['plans','requests','trace'])assert.equal(digest(b.integration[key]),digest(a.integration[key]),'integration.'+key+' changed');
  for(const table of ['objects','provider_receipts'])assert.equal(digest(after.prepare('SELECT * FROM '+table).all()),digest(before.prepare('SELECT * FROM '+table).all()),table+' changed');
  return {jobId:'persistent-job-e73a73b15b2c6722',state:b.jobs['persistent-job-e73a73b15b2c6722'].state,compared:[...compared,'plans','requests','trace','objects','provider_receipts'],jobsDigest:digest(b.jobs)};
 }finally{before.close();after.close();}
});
await check('Existing-retired-archive-readable-without-reopening',async()=>{
 const login=await fetch('http://127.0.0.1:61099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'demo.sistemas@tecplayacar.edu.mx',password:'Demo-only-2026!',returnSecureToken:true}),redirect:'error'});
 assert(login.ok);const token=(await login.json()).idToken;
 async function read(data){const r=await fetch('http://127.0.0.1:57001/demo-spai-tup/us-central1/rat04RetiredCycleQuery',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({data:{...data,cycleId:'z-anterior'}}),redirect:'error',signal:AbortSignal.timeout(15000)});const j=await r.json();assert(!j.error,JSON.stringify(j.error));return j.result;}
 const initial=await read({action:'check'}),g1=await read({action:'page',section:'groups',offset:0}),g2=await read({action:'page',section:'groups',offset:20}),a=await read({action:'page',section:'assignments',offset:0});
 assert.equal(g1.total,23);assert.equal(g1.rows.length+g2.rows.length,23);assert.equal(a.total,2);assert.equal(a.rows.length,2);
 for(const row of [initial,g1,g2,a])assert.equal(row.expiresAt,'2026-11-14T22:43:14.027Z');
 assert.equal(initial.openedAt,'2026-11-09T22:43:14.027Z');
 return {cycle:'26-3',groups:23,assignments:2,openedAt:initial.openedAt,expiresAt:initial.expiresAt,writeActions:0};
});
await writeFile(join(meta.folder,'verification-preservation.json'),JSON.stringify({at:new Date().toISOString(),applicationFingerprint:meta.codeIdentity.applicationFingerprint,compilation:meta.compilation,results},null,2));
console.log(JSON.stringify(results));if(results.some(r=>r.status!=='PASS'))process.exitCode=1;
