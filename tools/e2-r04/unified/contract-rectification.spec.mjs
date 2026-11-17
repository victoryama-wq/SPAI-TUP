// Directed tests of real component methods; controlled dependencies, not a browser/server claim.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep,join} from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import {webcrypto,createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../../..'),parent=resolve(root,'verification/rectificacion-20261113');await mkdir(parent,{recursive:true});const out=await mkdtemp(join(parent,'directed-'));
const results=[];
const sig=v=>{const f=()=>v;f.set=x=>v=x;f.update=g=>v=g(v);return f;};
function loadClass(source,name,keys,context){const file=ts.createSourceFile('probe.ts',source,ts.ScriptTarget.Latest,true);
 const c=file.statements.find(s=>ts.isClassDeclaration(s)&&s.name?.text===name);assert(c);
 const methods=keys.map(k=>{const m=c.members.find(x=>ts.isMethodDeclaration(x)&&x.name?.getText(file)===k);assert(m,`Missing real method ${k}`);return m.getText(file);});
 vm.runInNewContext(ts.transpileModule(`class Probe{${methods.join('\n')}};globalThis.Probe=Probe;`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);return context.Probe;}
const source=await readFile(resolve(root,'src/app/features/audit/pages/retired-cycle-query.component.ts'),'utf8');
const storage=new Map(),document={hidden:false};let uid='systems-1';
const ctx={document,location:{origin:'http://127.0.0.1:4225'},consolidatedLocal:()=>true,crypto:webcrypto,
 sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},CopyApiError:class extends Error{}};
const Probe=loadClass(source,'RetiredCycleQueryComponent',['deletionKey','recoverDeletion','clearDeletionView','deletionCurrent','clearReceiptHint','finishDeletion','canDeleteFixture','askDelete','deleteFixture','checkDeletion'],ctx);
function fixture(handler){const calls=[],cycle={id:'fixture-cycle',code:'26-3',selectionBinding:'a'.repeat(64)};
 const p=Object.assign(new Probe(),{session:{session:()=>({authUid:uid})},disposed:false,deletionSerial:0,pendingDeletion:null,
 cycles:sig([cycle]),state:sig('idle'),awaitingDeletion:sig(false),canVerifyDeletion:sig(false),canResumeDeletion:sig(false),deleteTarget:sig(null),deleting:sig(false),deleteMessage:sig(''),message:sig(''),
 deleteReason:'',deleteConfirmed:false,list:async()=>{},copyControl:{request:async(path,body)=>{calls.push({path,body});return handler(body);}}});return {p,calls,cycle};}
async function test(id,fn){try{await fn();results.push({id,result:'PASS'});}catch(e){results.push({id,result:'FAIL',error:e.stack});process.exitCode=1;}}
await test('RECT-RECEIPT-PER-USER',async()=>{storage.clear();uid='systems-1';const f=fixture(()=>({status:'UNKNOWN'}));f.p.askDelete(f.cycle);f.p.deleteReason='Prueba ficticia';f.p.deleteConfirmed=true;await f.p.deleteFixture();assert.equal(f.p.awaitingDeletion(),true);
 uid='systems-2';const g=fixture(()=>({}));g.p.recoverDeletion();assert.equal(g.p.pendingDeletion,null);uid='systems-1';g.p.recoverDeletion();assert.equal(g.p.pendingDeletion.operationId,f.p.pendingDeletion.operationId);});
await test('RECT-UNKNOWN-RELOAD-READ-ONLY',async()=>{uid='systems-1';const f=fixture(()=>({status:'VERIFICADO'}));f.p.recoverDeletion();assert(f.p.pendingDeletion);assert.equal(f.p.canDeleteFixture(f.cycle),false);await f.p.checkDeletion();assert.equal(f.calls.length,1);assert.equal(f.calls[0].body.action,'status');assert.equal(f.p.awaitingDeletion(),false);});
await test('RECT-LATE-RESPONSE-AFTER-CLOSE',async()=>{let done;const f=fixture(()=>new Promise(r=>done=r));f.p.askDelete(f.cycle);f.p.deleteReason='Fixture';f.p.deleteConfirmed=true;const sending=f.p.deleteFixture();f.p.clearDeletionView();done({status:'VERIFICADO'});await sending;assert.equal(f.p.message(),'');assert.equal(f.p.deleteTarget(),null);assert(storage.size>0);});
await test('RECT-CONFIRMED-REFRESH-FAILURE',async()=>{storage.clear();const f=fixture(()=>({status:'VERIFICADO'}));f.p.list=async()=>f.p.state.set('error');f.p.askDelete(f.cycle);f.p.deleteReason='Fixture';f.p.deleteConfirmed=true;await f.p.deleteFixture();assert.match(f.p.message(),/Eliminación confirmada.*Falló la consulta/);assert.equal(f.p.pendingDeletion,null);assert.equal(f.calls.length,1);});
await test('RECT-STORAGE-FAILS-BEFORE-SEND',async()=>{const original=ctx.sessionStorage.setItem;ctx.sessionStorage.setItem=()=>{throw Error('quota');};try{const f=fixture(()=>({}));f.p.askDelete(f.cycle);f.p.deleteReason='Fixture';f.p.deleteConfirmed=true;await f.p.deleteFixture();assert.equal(f.calls.length,0);assert.equal(f.p.pendingDeletion,null);}finally{ctx.sessionStorage.setItem=original;}});
await test('RECT-EXACT-SELECTION',async()=>{storage.clear();const f=fixture(()=>({status:'VERIFICADO'}));f.p.askDelete(f.cycle);f.p.deleteReason='Fixture';f.p.deleteConfirmed=true;await f.p.deleteFixture();assert.equal(f.calls[0].body.selectionBinding,f.cycle.selectionBinding);f.p.cycles.set([{...f.cycle,selectionBinding:'b'.repeat(64)}]);assert.equal(f.p.canDeleteFixture(f.cycle),false);});
await test('RECT-VERIFY-IS-EXPLICIT',async()=>{storage.clear();const f=fixture(body=>body.action==='verify'?{status:'VERIFICADO'}:{status:'RESULTADO_DESCONOCIDO',canVerify:true});f.p.pendingDeletion={cycleId:f.cycle.id,operationId:'fixture-operation'};f.p.awaitingDeletion.set(true);await f.p.checkDeletion(true);assert.equal(f.calls.length,0);await f.p.checkDeletion();assert.equal(f.p.canVerifyDeletion(),true);assert.equal(f.calls.length,1);await f.p.checkDeletion(true);assert.deepEqual(f.calls.map(c=>c.body.action),['status','verify']);assert.equal(f.p.awaitingDeletion(),false);});
await test('RECT-RESUME-IS-EXPLICIT',async()=>{storage.clear();const f=fixture(body=>body.action==='resume'?{status:'VERIFICADO'}:{status:'RESULTADO_DESCONOCIDO',canResume:true});f.p.pendingDeletion={cycleId:f.cycle.id,operationId:'fixture-operation'};f.p.awaitingDeletion.set(true);await f.p.checkDeletion(false,true);assert.equal(f.calls.length,0);await f.p.checkDeletion();assert.equal(f.p.canResumeDeletion(),true);assert.equal(f.calls.length,1);await f.p.checkDeletion(false,true);assert.deepEqual(f.calls.map(c=>c.body.action),['status','resume']);assert.equal(f.p.awaitingDeletion(),false);});
await test('RECT-CONFIRMED-STORAGE-CLEANUP-FAILURE',async()=>{const original=ctx.sessionStorage.removeItem;ctx.sessionStorage.removeItem=()=>{throw Error('storage denied');};try{const f=fixture(()=>({status:'VERIFICADO'}));f.p.askDelete(f.cycle);f.p.deleteReason='Fixture';f.p.deleteConfirmed=true;await f.p.deleteFixture();assert.equal(f.p.awaitingDeletion(),false);assert.equal(f.p.pendingDeletion,null);assert.match(f.p.message(),/Se eliminó la copia/);assert.equal(f.calls.length,1);}finally{ctx.sessionStorage.removeItem=original;}});
await test('RECT-PRODUCT-NAVIGATION',async()=>{const routes=await readFile(resolve(root,'src/app/app.routes.ts'),'utf8');
 for(const name of ['CycleRetirementOperatorComponent','PagedCatalogPageComponent','CopyControlComponent'])assert(!routes.includes(name),name);
 assert.match(routes,/path:\s*'ciclos\/retiro-local',\s*redirectTo:\s*'\/ciclos'/);
 const audit=await readFile(resolve(root,'src/app/features/audit/pages/assignment-recovery-page.component.html'),'utf8');assert(!audit.includes('spai-copy-control'));assert(!audit.includes('iframe'));
 const dashboard=await readFile(resolve(root,'src/app/features/dashboard/pages/dashboard-page.component.html'),'utf8');assert(!dashboard.includes('spai-r04-deletion-panel'));
 const operator=await readFile(resolve(root,'src/app/features/cycles/pages/cycle-retirement-operator.component.html'),'utf8');assert(!operator.includes('<dialog'));assert(!operator.includes('<select'));assert(operator.includes('selected-retirement-reason'));});
await test('RECT-HTTP-NO-LAB-ASSETS-OR-IFRAMES',async()=>{
 const src=await readFile(resolve(root,'tools/e2-r04/rat04-03-ui/server.mjs'),'utf8');assert(src.includes('export async function serve('));let handler;
 const sandbox={readFileSync,existsSync,statSync,resolve,extname,sep,URL,here:resolve(root,'tools/e2-r04/rat04-03-ui'),build:'unused',sha:'unused',
  createServer:f=>{handler=f;return{address:()=>({port:4225}),once:()=>{},listen:(_p,_h,ok)=>ok(),close:ok=>ok()};}};
 vm.runInNewContext(src.replace(/^import[^\n]+\n/gm,'').replace('export async function serve','async function serve')+'\nglobalThis.serve=serve;',sandbox);
 await sandbox.serve({}, {},4225,{root:resolve(parent,'build/browser'),version:{compilation:'test'}});
 const request=async(path,method='GET')=>{const r={headers:{},status:0,body:''};await handler({url:path,method,headers:{host:'127.0.0.1:4225'},async *[Symbol.asyncIterator](){}},
 {setHeader:(k,v)=>r.headers[k]=v,writeHead:(s,h)=>{r.status=s;Object.assign(r.headers,h);},end:b=>{r.body=b?.toString()||'';}});return r;};
 for(const path of ['/app.js','/style.css'])assert.equal((await request(path)).status,404,path);
 const redirect=await request('/ensayo-privado');assert.equal(redirect.status,302);assert.equal(redirect.headers.Location,'/bitacora/recuperacion');
 const native=await request('/ciclos');assert.equal(native.status,200);assert.match(native.headers['Content-Security-Policy'],/frame-src 'none'; frame-ancestors 'none'/);assert.equal((await request('/api/login','POST')).status,403);
});
await writeFile(resolve(out,'directed-results.json'),JSON.stringify({executor:'Codex',kind:'Real TypeScript methods and HTTP handler with controlled dependencies; static navigation assertions; no demo connection',results,sourceSha256:createHash('sha256').update(source).digest('hex'),demo4225Accessed:false},null,2));console.log(JSON.stringify({out,results},null,2));
