// Bounded DCOPY-45 diagnosis. Real history traversal; never dispatch lifecycle events.
// Temporary loopback listeners are closed on exit. The review server 4224 is untouched.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {root,startEnvironment,localRequire,sha,build,git} from './environment.mjs';
import {createService} from './service.mjs';
import {serve} from './server.mjs';
import {digest} from '../rat04-03-evaluator/evaluator.mjs';

const args=process.argv.slice(2),record=args[0]==='--record'?args[1]:null;
// One bounded alternative; do not enumerate/download browsers or change cache policy.
const alternative=args.includes('--edge');
const executable=alternative?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert(existsSync(executable),'Previously installed browser required');
if(record&&!/^run-[\w-]+$/.test(record))throw Error('OUTPUT_NAME_REQUIRED');
const initialStatus=git(['status','--porcelain']);
if(record&&initialStatus)throw Error('CLEAN_SHA_REQUIRED');
const applicationReference='521b9314082be67f3e7b65b2406dcea0c7890751';
const applicationFiles=Object.fromEntries(['app.js','server.mjs','service.mjs','environment.mjs','index.html','style.css'].map(name=>{
 const path='tools/e2-r04/rat04-03-ui/'+name,referenceBlob=git(['rev-parse',applicationReference+':'+path]),currentBlob=git(['hash-object',path]);
 assert.equal(currentBlob,referenceBlob,'Unexpected application change: '+name);return [name,{referenceBlob,currentBlob}];
}));
const folder=resolve(root,'.local/bfcache-diagnosis/'+Date.now());mkdirSync(folder,{recursive:true});
const evidence=record?resolve(root,'docs/evidence/rat04-03-ui',record):resolve(folder,'diagnostic');
mkdirSync(evidence,{recursive:!record});
const results=[],events=[],network=[],reasons=[],headers=[],screenshots=[];
let env,web,control,browser,browserProcess,browserCDP,context,version,flags,svc,baseline;
let activeCase='setup',finalError;
let reviewBefore,reviewAfter;
try{
 reviewBefore=await fetch('http://127.0.0.1:4224/version',{signal:AbortSignal.timeout(5000)}).then(r=>{assert(r.ok);return r.json();});
 assert.equal(reviewBefore.sha,applicationReference,'Unexpected review laboratory version');
 // This control contains no SPAI, accounts, cookies, tokens or private content.
 // Its different HTTP cache policies diagnose eligibility, not security compliance.
 control=createServer((req,res)=>{
   const host=req.headers.host;
   if(![`localhost:${control.address().port}`,`127.0.0.1:${control.address().port}`].includes(host)){res.writeHead(403);res.end();return;}
   const url=new URL(req.url,'http://'+host),nostore=url.pathname==='/nostore'||url.pathname==='/data';
   res.setHeader('Cache-Control',nostore?'no-store, max-age=0':'private, max-age=60');
   res.setHeader('Content-Type',url.pathname==='/data'?'application/json':'text/html');
   if(url.pathname==='/data'){res.end('{"publicControl":true}');return;}
   res.end('<!doctype html><html><head><title>DCOPY-45 public diagnostic</title></head><body><h1>Control público local sin datos SPAI</h1><p>'+url.pathname+'</p>'+(url.searchParams.has('fetch')?'<script>fetch("/data",{cache:"no-store"}).then(r=>r.json()).then(()=>document.body.dataset.ready="yes")</script>':'')+'</body></html>');
 });
 await new Promise((ok,no)=>{control.once('error',no);control.listen(0,'127.0.0.1',ok);});
 const publicOrigin='http://127.0.0.1:'+control.address().port;
 const away='http://localhost:'+control.address().port+'/away';
 const {chromium,expect}=localRequire('@playwright/test'),check=expect.configure({timeout:8000});
 const profile=resolve(folder,'browser-profile');mkdirSync(profile);
 flags=['--user-data-dir='+profile,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--window-size=1380,920','--disable-backgrounding-occluded-windows','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost','about:blank'];
 browserProcess=spawn(executable,flags,{windowsHide:false,stdio:'ignore'});
 const portFile=resolve(profile,'DevToolsActivePort');for(let i=0;i<100&&!existsSync(portFile);i++)await delay(100);
 assert(existsSync(portFile),'Browser endpoint unavailable');
 const [port,ws]=readFileSync(portFile,'utf8').trim().split(/\r?\n/);
 browser=await chromium.connectOverCDP('ws://127.0.0.1:'+port+ws,{noDefaults:true});
 context=browser.contexts()[0];browserCDP=await browser.newBrowserCDPSession();version=await browserCDP.send('Browser.getVersion');
 await context.addInitScript(()=>{
   window.__bfDocument=crypto.randomUUID();window.__bfEvents=[];
   const record=e=>{const v={event:e.type,trusted:e.isTrusted,persisted:e.persisted??null,hidden:document.hidden,online:navigator.onLine,at:Date.now(),documentId:window.__bfDocument,privateRows:document.querySelectorAll('#privateRows').length};window.__bfEvents.push(v);console.debug('BF-DIAG '+JSON.stringify(v));};
   window.addEventListener('pageshow',record);window.addEventListener('pagehide',record);
   document.addEventListener('visibilitychange',record);window.addEventListener('offline',record);window.addEventListener('online',record);
 });
 const page=context.pages()[0]||await context.newPage(),cdp=await context.newCDPSession(page);
 await cdp.send('Page.enable');cdp.on('Page.backForwardCacheNotUsed',v=>reasons.push({case:activeCase,...v}));
 page.on('console',m=>{if(m.text().startsWith('BF-DIAG '))events.push({case:activeCase,...JSON.parse(m.text().slice(8))});});
 page.on('response',async r=>{const u=new URL(r.url());if(['127.0.0.1','localhost'].includes(u.hostname)){const h=await r.allHeaders().catch(()=>({}));headers.push({case:activeCase,path:u.pathname,status:r.status(),cacheControl:h['cache-control'],pragma:h.pragma,resource:r.request().resourceType()});}});
 page.on('request',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/'))network.push({case:activeCase,event:'request',method:r.method(),path:u.pathname,at:Date.now()});});
 page.on('response',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/'))network.push({case:activeCase,event:'response',path:u.pathname,status:r.status(),at:Date.now()});});
 const snapshot=()=>page.evaluate(()=>({documentId:window.__bfDocument??null,url:location.href,events:window.__bfEvents??[],privateRows:document.querySelectorAll('#privateRows').length,message:document.getElementById('message')?.textContent,navigation:performance.getEntriesByType('navigation').map(n=>({type:n.type,notRestoredReasons:n.notRestoredReasons?.toJSON?.()??null}))}));
 const isRestored=(before,after)=>!!after&&before.documentId===after.documentId&&after.events.some(e=>e.event==='pageshow'&&e.persisted===true&&e.trusted);
 async function shot(name){await page.screenshot({path:resolve(evidence,name+'.png'),fullPage:true});screenshots.push(name+'.png');}
 async function traverse(source,{beforeBack,offline=false}={}){
   if(source)await page.goto(source);
   await delay(300);const before=await snapshot();
   await page.goto(away);await delay(300);
   if(beforeBack)await beforeBack();if(offline)await context.setOffline(true);
   let navigationError=null;try{await page.goBack({waitUntil:'commit',timeout:8000});}catch(e){navigationError=e.message;}
   await delay(400);const after=await snapshot().catch(()=>null);
   return {before,after,effectiveBFCache:isRestored(before,after),navigationError};
 }
 const controls=alternative?[['CONTROL-CACHEABLE','/plain'],['CONTROL-NOSTORE-BOTH','/nostore?fetch']]:[['CONTROL-CACHEABLE','/plain'],['CONTROL-NOSTORE-DOCUMENT','/nostore'],['CONTROL-NOSTORE-FETCH','/plain?fetch'],['CONTROL-NOSTORE-BOTH','/nostore?fetch']];
 for(const [id,path] of controls){
   activeCase=id;await page.goto(publicOrigin+path);
   if(path.includes('?fetch'))await check(page.locator('body')).toHaveAttribute('data-ready','yes');
   const detail=await traverse();results.push({id,status:'OBSERVED',...detail});console.log(id+' bfcache='+detail.effectiveBFCache);
 }
 if(!alternative){
   activeCase='CONTROL-CACHEABLE-OFFLINE';
   const detail=await traverse(publicOrigin+'/plain',{offline:true});results.push({id:activeCase,status:'OBSERVED',...detail});console.log(activeCase+' bfcache='+detail.effectiveBFCache);await context.setOffline(false);
 }

 env=await startEnvironment(folder);svc=await createService(env);const f=await svc.seedQueryOnlyFixture();baseline=svc.inspect();
 const readOnly={profiles:svc.profiles,call:async(token,method,path,body)=>{assert.equal(method,'GET');return svc.call(token,method,path,body);}};
 // Ephemeral test origin only. Do not stop or replace the available 4224 review lab.
 web=await serve(env,readOnly,0);
 async function loginAndOpen(){
   await page.goto(web.origin);if(await page.locator('#workspace').isVisible())await page.locator('#logout').click();
   await page.locator('#account').evaluate(el=>{const o=document.createElement('option');o.value='Q45';o.textContent='Auxiliar consulta DCOPY-45';el.append(o);});
   await page.locator('#account').selectOption('Q45');await page.locator('#enter').click();await check(page.locator('#workspace')).toBeVisible();
   await page.locator(`[data-job="${f.id}"]`).getByText('Consulta privada',{exact:true}).click();await check(page.locator('#privateRows')).toBeVisible();
 }
 let admission=true;
 if(alternative){
   activeCase='SPAI-BFCACHE-ADMISSION';await loginAndOpen();
   const detail=await traverse();admission=detail.effectiveBFCache;
   await shot('bfcache-admission');
   results.push({id:activeCase,status:'OBSERVED',...detail,final:await snapshot(),authorizationChanged:false,offlineApplied:false});
   console.log(activeCase+' bfcache='+admission);
 }
 if(admission){
 activeCase='SPAI-BFCACHE-REVOKED';await loginAndOpen();
 {
   const detail=await traverse(null,{beforeBack:()=>svc.changeProfile('Q45',{caps:['SUMMARY']})});
   // Security result is evaluated only after proof of actual BFCache restoration.
   let status='PENDIENTE_BFCACHE';
   if(detail.effectiveBFCache){await check(page.locator('#message')).toContainText(/no autorizada|Acceso denegado/);await check(page.locator('#privateRows')).toHaveCount(0);status='PASS';}
   await shot('bfcache-revoked');results.push({id:activeCase,status,...detail,final:await snapshot()});console.log(activeCase+' '+status);
 }
 await svc.changeProfile('Q45',{caps:['SUMMARY','QUERY']});
 activeCase='SPAI-BFCACHE-OFFLINE';await loginAndOpen();
 {
   const detail=await traverse(null,{offline:true});let status='PENDIENTE_BFCACHE';
   if(detail.effectiveBFCache){await check(page.locator('#message')).toContainText(/Sin conexión/);await check(page.locator('#privateRows')).toHaveCount(0);status='PASS';}
   await shot('bfcache-offline');results.push({id:activeCase,status,...detail,final:await snapshot().catch(()=>null)});console.log(activeCase+' '+status);
   await context.setOffline(false);
 }
 }else{
   for(const id of ['SPAI-BFCACHE-REVOKED','SPAI-BFCACHE-OFFLINE'])results.push({id,status:'PENDIENTE_ENTORNO_REPRODUCIBLE',executed:false,prerequisite:'SPAI-BFCACHE-ADMISSION',reason:'Application was not restored from BFCache; no permission change or offline scenario executed.'});
 }
 assert.equal(digest(baseline),digest(svc.inspect()),'Copies/jobs/effects changed');
 assert(!svc.trace.some(x=>x.method!=='GET'));assert(!network.some(x=>x.event==='request'&&x.method!=='GET'&&x.path!=='/api/login'));
}catch(e){finalError=e.stack;console.error(e.stack);process.exitCode=1;}
finally{
 try{reviewAfter=await fetch('http://127.0.0.1:4224/version',{signal:AbortSignal.timeout(5000)}).then(r=>r.json());assert.deepEqual(reviewAfter,reviewBefore);}catch(e){finalError??=e.stack;process.exitCode=1;}
 const report={sha,build,initialStatus,applicationReference,applicationFiles,at:new Date().toISOString(),command:'node tools/e2-r04/rat04-03-ui/bfcache-diagnostic.mjs '+args.join(' '),alternativeBrowser:alternative,executable,browser:version,headless:false,flags,attachNoDefaults:true,appFilesUnmodified:true,appCachePolicyUnchanged:true,syntheticLifecycleEvents:false,reviewLab:{before:reviewBefore,after:reviewAfter,actions:'GET /version only; process not stopped or replaced'},testOrigin:web?.origin,results,reasons,events,network,headers,screenshots,serverTrace:svc?.trace,copyStateUnchanged:baseline&&digest(baseline)===digest(svc.inspect()),mutatingCommands:svc?.trace.filter(x=>x.method!=='GET').length,error:finalError??null,notice:'DIAGNÓSTICO BFCache. Controles públicos sin datos no acreditan DCOPY-45. No aceptación humana ni cierre R04.'};
 writeFileSync(resolve(evidence,'results.json'),JSON.stringify(report,null,2));writeFileSync(resolve(evidence,'integrity.json'),JSON.stringify({sha,digest:digest(report)},null,2));
 console.log(JSON.stringify({evidence,sha,results:results.map(r=>({id:r.id,status:r.status,effectiveBFCache:r.effectiveBFCache})),error:finalError??null}));
 await browserCDP?.send('Browser.close').catch(()=>{});await browser?.close().catch(()=>{});if(browserProcess?.exitCode===null)browserProcess.kill();
 await web?.stop();if(control)await new Promise(ok=>control.close(ok));await env?.stop();
}
