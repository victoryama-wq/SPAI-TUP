// DCOPY-45 only. Headful browser, real lifecycle events, read-only fixture.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {resolve} from 'node:path';
import {startEnvironment,root,localRequire,sha,build,git} from './environment.mjs';
import {createService} from './service.mjs';
import {serve} from './server.mjs';
import {digest} from '../rat04-03-evaluator/evaluator.mjs';
const args=process.argv.slice(2),record=args[0]==='--record'?args[1]:null;
if(record&&!/^run-[\w-]+$/.test(record))throw Error('OUTPUT_NAME_REQUIRED');
const initialStatus=git(['status','--porcelain']);if(record&&initialStatus)throw Error('CLEAN_SHA_REQUIRED');
const folder=resolve(root,'.local/dcopy45/'+Date.now());mkdirSync(folder,{recursive:true});
const evidence=record?resolve(root,'docs/evidence/rat04-03-ui',record):resolve(folder,'diagnostic');mkdirSync(evidence,{recursive:!record});
const env=await startEnvironment(folder);let web,browser,browserProcess,browserCDP;
const results=[],screenshots=[],lifecycle=[],network=[],bfcacheReasons=[],browserEvents=[];
try{
 const svc=await createService(env),f=await svc.seedQueryOnlyFixture();
 // Browser cannot authorize, confirm or execute even accidentally in this runner.
 let gate=null;
 function holdNextQuery(phase){let entered,release;const started=new Promise(ok=>entered=ok),wait=new Promise(ok=>release=ok);const current={phase,entered,wait};gate=current;return {
   async waitStarted(){let timer;try{await Promise.race([started,new Promise((_,no)=>timer=setTimeout(()=>no(Error('EXPECTED_QUERY_NOT_STARTED')),8000))]);}finally{clearTimeout(timer);}},
   release(){if(gate===current)gate=null;release();}
 };}
 const readOnly={profiles:svc.profiles,call:async(token,method,path,body)=>{
   assert.equal(method,'GET','DCOPY-45 permits reads only');const hold=path.endsWith('/query')?gate:null;if(hold)gate=null;
   if(hold?.phase==='before'){hold.entered();await hold.wait;}
   const value=await svc.call(token,method,path,body);
   if(hold?.phase==='after'){hold.entered();await hold.wait;}
   return value;
 }};
 web=await serve(env,readOnly,4224);
 const {chromium,expect}=localRequire('@playwright/test'),check=expect.configure({timeout:8000});
 // Attach without Playwright's per-session focus/visibility override. Turning it
 // off in a second CDP session does not remove the first session's override.
 const profile=resolve(folder,'browser-profile');mkdirSync(profile);
 browserProcess=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--user-data-dir='+profile,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--window-size=1380,920','--disable-backgrounding-occluded-windows','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost','about:blank'],{windowsHide:false,stdio:'ignore'});
 const portFile=resolve(profile,'DevToolsActivePort');
 for(let i=0;i<100&&!existsSync(portFile);i++)await delay(100);
 assert(existsSync(portFile),'Browser debugging endpoint unavailable');
 const [port,ws]=readFileSync(portFile,'utf8').trim().split(/\r?\n/);
 browser=await chromium.connectOverCDP('ws://127.0.0.1:'+port+ws,{noDefaults:true});
 const context=browser.contexts()[0];
 browserCDP=await browser.newBrowserCDPSession();
 await context.addInitScript(()=>{
   window.__dcopyEvents=[];window.__dcopyDocument=crypto.randomUUID();
   const record=e=>{const v={event:e.type,trusted:e.isTrusted,persisted:e.persisted??null,hidden:document.hidden,online:navigator.onLine,at:Date.now(),documentId:window.__dcopyDocument,privateRows:document.querySelectorAll('#privateRows').length};window.__dcopyEvents.push(v);console.debug('DCOPY45-LIFECYCLE '+JSON.stringify(v));};
   for(const name of ['pageshow','pagehide','online','offline'])window.addEventListener(name,record);
   document.addEventListener('visibilitychange',record);
 });
 const page=context.pages()[0]||await context.newPage(),cdp=await context.newCDPSession(page);
 await cdp.send('Page.enable');cdp.on('Page.backForwardCacheNotUsed',e=>bfcacheReasons.push(e));
 const browserVersion=await cdp.send('Browser.getVersion');
 page.on('console',m=>{if(m.text().startsWith('DCOPY45-LIFECYCLE '))browserEvents.push(JSON.parse(m.text().slice(18)));});
 page.on('request',r=>{if(r.url().startsWith(web.origin+'/api/'))network.push({event:'request',method:r.method(),path:new URL(r.url()).pathname,at:Date.now()});});
 page.on('response',r=>{if(r.url().startsWith(web.origin+'/api/'))network.push({event:'response',status:r.status(),path:new URL(r.url()).pathname,at:Date.now()});});
 async function shot(name){await page.screenshot({path:resolve(evidence,name+'.png'),fullPage:true});screenshots.push(name+'.png');}
 async function events(label){const data=await page.evaluate(()=>({documentId:window.__dcopyDocument,events:window.__dcopyEvents,navigation:performance.getEntriesByType('navigation').map(n=>({type:n.type,notRestoredReasons:n.notRestoredReasons?.toJSON?.()??null}))}));lifecycle.push({label,...data});return data;}
 async function login(){await page.bringToFront();await page.goto(web.origin);if(await page.locator('#workspace').isVisible())await page.locator('#logout').click();await page.locator('#account').evaluate((el)=>{const o=document.createElement('option');o.value='Q45';o.textContent='Auxiliar consulta DCOPY-45';el.append(o);});await page.locator('#account').selectOption('Q45');await shot('45-login');await page.locator('#enter').click();await check(page.locator('#workspace')).toBeVisible();}
 const row=()=>page.locator(`[data-job="${f.id}"]`);
 async function open(){if(await page.locator('#modal').isVisible())await page.locator('#close').click();await row().getByText('Consulta privada',{exact:true}).click();await check(page.locator('#privateRows')).toBeVisible();}
 async function test(id,fn){try{const detail=await fn();const status=detail?.pending?'PENDIENTE_BFCACHE':'PASS';results.push({id,status,detail});console.log(status+' '+id);}catch(e){results.push({id,status:'FAIL',error:e.stack});console.log('FAIL '+id+' '+e.message);await shot(id+'-failure').catch(()=>{});}}
 const baseline=svc.inspect();
 await login();
 let other=await context.newPage();await other.goto('about:blank');await page.bringToFront();
 const otherCDP=await context.newCDPSession(other);
 console.log(JSON.stringify({pageWindow:await cdp.send('Browser.getWindowForTarget'),otherWindow:await otherCDP.send('Browser.getWindowForTarget'),browser:browserVersion.product}));
 async function hide(){if(other.isClosed())other=await context.newPage();await other.bringToFront();await check.poll(()=>page.evaluate(()=>document.hidden)).toBe(true);await check(page.locator('#privateRows')).toHaveCount(0);const log=await events('hidden');assert(log.events.some(e=>e.event==='visibilitychange'&&e.hidden&&e.trusted),'Real trusted hidden event required');}
 async function returnAndObserve(){await page.bringToFront();await check.poll(()=>page.evaluate(()=>document.hidden)).toBe(false);}
 await test('DCOPY-45-HIDDEN-REVOKED',async()=>{
   await open();await hide();await svc.changeProfile('Q45',{caps:['SUMMARY']});
   await returnAndObserve();await check(page.locator('#message')).toContainText(/no autorizada|Acceso denegado/);await check(page.locator('#privateRows')).toHaveCount(0);await events('returned-revoked');await shot('45-hidden-revoked');
   return {hidden:true,revokedBeforeReturn:true,privateContentAbsent:true};
 });
 await svc.changeProfile('Q45',{caps:['SUMMARY','QUERY'],until:Date.now()+86400000});
 await test('DCOPY-45-HIDDEN-EXPIRED',async()=>{
   await open();await hide();await svc.changeProfile('Q45',{until:Date.now()-1});
   await returnAndObserve();await check(page.locator('#message')).toContainText(/no autorizada|Acceso denegado/);await check(page.locator('#privateRows')).toHaveCount(0);await events('returned-expired');await shot('45-hidden-expired');
   return {hidden:true,serverAuthorizationExpiredBeforeReturn:true,privateContentAbsent:true};
 });
 await svc.changeProfile('Q45',{caps:['SUMMARY','QUERY'],until:Date.now()+86400000});
 await test('DCOPY-45-HIDDEN-VALID',async()=>{
   await open();await hide();const count=network.length;
   const held=holdNextQuery('before');
   try{await returnAndObserve();await held.waitStarted();await check(page.locator('#message')).toContainText('Validando autorización');await check(page.locator('#privateRows')).toHaveCount(0);await shot('45-validating-no-content');}finally{held.release();}
   await check(page.locator('#privateRows')).toBeVisible();assert(network.slice(count).some(x=>x.event==='response'&&x.status===200&&x.path.endsWith('/query')));await events('returned-valid');await shot('45-hidden-valid');
   return {validationVisible:true,noContentWhileValidating:true,newAuthorizedRead:true};
 });
 await test('DCOPY-45-RETURN-OFFLINE',async()=>{
   await open();await hide();await context.setOffline(true);const count=network.length;
   await returnAndObserve();await check(page.locator('#privateRows')).toHaveCount(0);await check(page.locator('#message')).toContainText(/Sin conexión/);await events('returned-offline');await shot('45-offline-return');
   assert(!network.slice(count).some(x=>x.event==='response'&&x.path.endsWith('/query')&&x.status===200));
   await context.setOffline(false);await check(page.locator('#privateRows')).toBeVisible();await shot('45-reconnected-validated');return {offlineReturn:true,recoveredWithFreshRead:true};
 });
 await context.setOffline(false);
 await test('DCOPY-45-REGRESSION-LATE-RESPONSE',async()=>{
   await open();await hide();const held=holdNextQuery('after');
   try{await returnAndObserve();await held.waitStarted();await hide();await svc.changeProfile('Q45',{caps:['SUMMARY']});}finally{held.release();}
   await returnAndObserve();await check(page.locator('#message')).toContainText(/no autorizada|Acceso denegado/);await check(page.locator('#privateRows')).toHaveCount(0);await shot('45-late-response-discarded');
   return {staleAuthorizedResponseDiscarded:true,newReadDenied:true};
 });
 await svc.changeProfile('Q45',{caps:['SUMMARY','QUERY'],until:Date.now()+86400000});
 await test('DCOPY-45-REGRESSION-CANCEL',async()=>{
   await open();await page.locator('#close').click();const count=network.length;await hide();await returnAndObserve();await check(page.locator('#privateRows')).toHaveCount(0);
   assert(!network.slice(count).some(x=>x.path.endsWith('/query')));return {explicitCloseDoesNotReopen:true};
 });
 await test('DCOPY-45-HISTORY-REVOKED',async()=>{
   await open();const before=await events('before-history');await page.goto('about:blank');await svc.changeProfile('Q45',{caps:['SUMMARY']});
   await page.goBack({waitUntil:'commit'});await check(page.locator('#workspace')).toBeVisible();await check(page.locator('#privateRows')).toHaveCount(0);
   const after=await events('history-back-revoked');await shot('45-history-back-revoked');
   const restored=after.documentId===before.documentId&&after.events.some(e=>e.event==='pageshow'&&e.persisted===true&&e.trusted);
   await page.goForward({waitUntil:'commit'});assert.equal(page.url(),'about:blank');
   await page.goBack({waitUntil:'commit'});await check(page.locator('#privateRows')).toHaveCount(0);await events('history-second-back-revoked');
   return {effectiveBFCache:restored,previousDocumentId:before.documentId,returnedDocumentId:after.documentId,pending:restored?null:'Actual BFCache restore not observed; navigation or reload does not substitute.'};
 });
 await svc.changeProfile('Q45',{caps:['SUMMARY','QUERY'],until:Date.now()+86400000});
 await test('DCOPY-45-HISTORY-OFFLINE',async()=>{
   await login();await open();const before=await events('before-offline-history');await page.goto('about:blank');await context.setOffline(true);
   let error=null;try{await page.goBack({waitUntil:'commit'});}catch(e){error=e.message;}
   const after=await events('offline-history-return').catch(()=>null);assert.equal(await page.locator('#privateRows').count(),0);await shot('45-history-offline');
   const restored=after?.documentId===before.documentId&&after?.events.some(e=>e.event==='pageshow'&&e.persisted===true&&e.trusted);
   await context.setOffline(false);if(restored)await check(page.locator('#privateRows')).toBeVisible();
   return {effectiveBFCache:!!restored,error,pending:restored?null:'No actual BFCache return while offline.'};
 });
 const unchanged=digest(baseline)===digest(svc.inspect());assert(unchanged,'Query tests must not mutate copies/jobs/effects');assert(!svc.trace.some(t=>t.method==='POST'));
 assert(!network.some(t=>t.event==='request'&&t.method!=='GET'&&t.path!=='/api/login'),'No authorization, confirmation or simulation command may be attempted');
 const storage=await page.evaluate(()=>({local:Object.keys(localStorage),session:Object.keys(sessionStorage)})).catch(()=>null);
 const report={sha,build,initialStatus,branch:git(['branch','--show-current']),at:new Date().toISOString(),command:'node tools/e2-r04/rat04-03-ui/browser45.mjs '+args.join(' '),origin:web.origin,browser:browserVersion,headless:false,browserFlags:browserProcess.spawnargs.slice(1),attachNoDefaults:true,focusOrVisibilityEmulation:false,serverCachePolicyUnchanged:true,realLifecycleOnly:true,results,lifecycle,browserEvents,network,bfcacheReasons,screenshots,storage,serverTrace:svc.trace,copyStateUnchanged:unchanged,mutatingCommands:0,notice:'SIMULACIÓN SIN BORRADO REAL. Sólo DCOPY-45. Sin aceptación humana ni cierre R04.'};
 writeFileSync(resolve(evidence,'results.json'),JSON.stringify(report,null,2));writeFileSync(resolve(evidence,'integrity.json'),JSON.stringify({sha,digest:digest(report)},null,2));
 console.log(JSON.stringify({sha,build,evidence,results:results.map(r=>({id:r.id,status:r.status,detail:r.detail})),mutatingCommands:0}));
 if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
}finally{await browserCDP?.send('Browser.close').catch(()=>{});await browser?.close();if(browserProcess?.exitCode===null)browserProcess.kill();await web?.stop();await env.stop();}
