import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,renameSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {localCopyEffectLedger} from './local-copy-effect-ledger.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const parent=resolve(import.meta.dirname,'../../../verification/rectificacion-20261113');mkdirSync(parent,{recursive:true});
const folder=mkdtempSync(join(parent,'effect-ledger-')),results=[];
const script=`import {localCopyEffectLedger} from ${JSON.stringify(new URL('./local-copy-effect-ledger.mjs',import.meta.url).href)};
const [root,action,operation,binding,fence]=process.argv.slice(1),l=localCopyEffectLedger(root);
try {console.log(JSON.stringify({pid:process.pid,result:l[action](operation,JSON.parse(binding),Number(fence))}));}finally{l.close();}`;
const worker=(f,action,fence)=>new Promise((done,fail)=>{const p=spawn(process.execPath,['--input-type=module','-e',script,f.root,action,f.op,JSON.stringify(f.binding),String(fence)],{windowsHide:true});
 let stdout='',stderr='';p.stdout.on('data',b=>stdout+=b);p.stderr.on('data',b=>stderr+=b);p.on('error',fail);p.on('exit',code=>done({pid:p.pid,code,stdout,stderr,...(code===0?JSON.parse(stdout):{})}));});
function fixture(){const op=randomUUID(),root=join(folder,op),bytes=Buffer.from('OWNED FICTITIOUS COPY '+op),planSha=hash(op);
 const binding={cycleId:'fixture',code:'80-1',jobId:op,planSha,copySha:hash(bytes),retiredAt:new Date().toISOString()},dir=join(root,planSha);
 mkdirSync(dir,{recursive:true});const file=join(dir,'copia.json');writeFileSync(file,bytes);return {root,file,op,binding};}
function ledger(f,run){const l=localCopyEffectLedger(f.root);try{return run(l);}finally{l.close();}}
async function test(id,fn){try{const evidence=await fn();results.push({id,status:'PASS',evidence});}catch(e){results.push({id,status:'FAIL',error:e.stack});process.exitCode=1;}}
await test('EFFECT-REAL-PROCESS-RESTART-SAME-RECEIPT',async()=>{
 const f=fixture(),p1=await worker(f,'prepare');assert.equal(p1.code,0);assert(existsSync(f.file));
 const p2=await worker(f,'verify');assert.equal(p2.code,0);assert.notEqual(p1.pid,p2.pid);assert.equal(p2.result.result,'NO_EFFECT_PROVEN');assert(existsSync(f.file));
 const p3=await worker(f,'rearm',p2.result.fence);assert.equal(p3.code,0);
 const p4=await worker(f,'dispatch',p3.result.fence);assert.equal(p4.code,0);assert(!existsSync(f.file));
 const p5=await worker(f,'verify');assert.equal(p5.code,0);assert.equal(p5.result.result,'ABSENCE_CONFIRMED');assert.equal(p5.result.operationId,f.op);
 return {operationId:f.op,processes:[p1,p2,p3,p4,p5].map(p=>({pid:p.pid,exitCode:p.code,proof:p.result})),sqlite:'Private, persisted; re-opened by five exited processes.'};
});
await test('EFFECT-VERIFIER-FENCES-PAUSED-EXECUTOR',async()=>{
 const f=fixture(),old=ledger(f,l=>l.prepare(f.op,f.binding)),verified=ledger(f,l=>l.verify(f.op,f.binding));
 await worker(f,'dispatch',old.fence).then(p=>{assert.notEqual(p.code,0);assert.match(p.stderr,/EJECUTOR_FISICO_OBSOLETO/);});assert(existsSync(f.file));
 assert.equal(verified.result,'NO_EFFECT_PROVEN');
});
await test('EFFECT-TWO-PROCESSES-ONE-DISPATCH',async()=>{
 const f=fixture(),prepared=ledger(f,l=>l.prepare(f.op,f.binding)),r=await Promise.all([worker(f,'dispatch',prepared.fence),worker(f,'dispatch',prepared.fence)]);
 assert.equal(r.filter(x=>x.code===0).length,1);assert(!existsSync(f.file));return r.map(p=>({pid:p.pid,exitCode:p.code}));
});
await test('EFFECT-SAME-CONTENT-NEW-PHYSICAL-GENERATION-BLOCKED',async()=>{
 const f=fixture();ledger(f,l=>l.prepare(f.op,f.binding));const original=readFileSync(f.file);renameSync(f.file,f.file+'.preserved');writeFileSync(f.file,original);
 assert.throws(()=>ledger(f,l=>l.verify(f.op,f.binding)),/IDENTIDAD_FISICA_CAMBIO/);assert(existsSync(f.file));assert(existsSync(f.file+'.preserved'));
});
await test('EFFECT-NO-RECEIPT-NO-CLAIM',async()=>{const f=fixture();assert.throws(()=>ledger(f,l=>l.verify(f.op,f.binding)),/RECIBO_FISICO_AUSENTE/);assert(existsSync(f.file));});
writeFileSync(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',scope:'New owned fixture files only; actual process exits and SQLite reopen. No demo, hosting, institutional versions or replicas.',results},null,2));console.log(JSON.stringify({folder,results},null,2));
