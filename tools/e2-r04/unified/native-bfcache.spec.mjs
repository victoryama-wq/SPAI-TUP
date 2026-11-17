// Only the two pending DCOPY-45 variants, after a native admission precondition.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {compileFixture,root} from './audit-review-fixture.mjs';
const out=resolve(process.argv[2]);await mkdir(out,{recursive:true});const {js,css}=await compileFixture();
const sha=b=>createHash('sha256').update(b).digest('hex');
const sourcePaths=['src/app/features/audit/pages/audit-log-page.component.ts','src/app/features/audit/pages/audit-log-page.component.html','src/app/features/audit/pages/assignment-recovery-page.component.ts','src/app/features/audit/pages/retired-cycle-query.component.ts','src/app/features/audit/pages/retired-cycle-query.component.html'];
const sources=await Promise.all(sourcePaths.map(async path=>({path,sha256:sha(await readFile(join(root,path)))})));
const calls=[],events=[],reasons=[],cases=[],errors=[],external=[];let revoked=false,browser,context,page,activeCase='ADMISSION';
const cycle={id:'fixture-private-cycle',code:'29-1',selectionBinding:'a'.repeat(64)},privateMarker='GRUPO PRIVADO FICTICIO BF45';
const openedAt=new Date().toISOString(),expiresAt=new Date(Date.now()+86400000).toISOString();
const stateBefore=sha(JSON.stringify({cycle,privateMarker,openedAt,expiresAt}));
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-cache');res.setHeader('Cross-Origin-Opener-Policy','same-origin-allow-popups');
 if(req.url==='/fixture/read'){
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');let body='';for await(const c of req)body+=c;
  const data=JSON.parse(body),event={case:activeCase,action:data.action,at:new Date().toISOString(),authorized:!revoked};calls.push(event);
  if(!['list','open','check','page'].includes(data.action)){res.writeHead(405);res.end('{}');return;}
  if(revoked){res.writeHead(403);res.end(JSON.stringify({code:'functions/permission-denied',message:'Fixture permission revoked'}));return;}
  res.end(JSON.stringify(data.action==='list'?{cycles:[cycle]}:{cycle,openedAt,expiresAt,serverAt:new Date().toISOString(),section:'groups',rows:[{id:'fixture-row',name:privateMarker,program:'FICT'}],offset:0,next:null,total:1}));return;
 }
 if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js);return;}
 if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);return;}
 res.setHeader('Content-Type','text/html');
 res.end(req.url==='/away'?'<html><title>Destino local sin datos</title><body>Destino de navegación</body></html>':'<!doctype html><html><head><title>SPAI R04: comprobación local</title><link rel="stylesheet" href="/fixture.css"></head><body><app-audit-log-page></app-audit-log-page><script src="/fixture.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port,source=origin+'/bitacora/recuperacion?seccion=ciclos',away='http://localhost:'+server.address().port+'/away';
try{
 // Remove only the automation default that globally disables BFCache. No cache
 // policy, eligibility feature, permission or security flag is weakened.
 browser=await chromium.launch({channel:'msedge',headless:true,ignoreDefaultArgs:['--disable-back-forward-cache'],args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
 context=await browser.newContext({viewport:{width:1366,height:950},serviceWorkers:'block'});
 await context.addInitScript(()=>{window.__bfDoc=crypto.randomUUID();window.__bfEvents=[];const log=e=>{const table=document.querySelector('spai-retired-cycle-query table');const item={type:e.type,persisted:e.persisted??null,trusted:e.isTrusted,hidden:document.hidden,online:navigator.onLine,documentId:window.__bfDoc,privateRows:table?.querySelectorAll('tbody tr').length??0,at:Date.now()};window.__bfEvents.push(item);console.debug('BF45 '+JSON.stringify(item));};window.addEventListener('pageshow',log);window.addEventListener('pagehide',log);document.addEventListener('visibilitychange',log);});
 page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(!['127.0.0.1','localhost'].includes(new URL(r.url()).hostname))external.push(r.url());});page.on('console',m=>{if(m.text().startsWith('BF45 '))events.push({case:activeCase,...JSON.parse(m.text().slice(5))});});
 const cdp=await context.newCDPSession(page);await cdp.send('Page.enable');cdp.on('Page.backForwardCacheNotUsed',e=>reasons.push({case:activeCase,...e}));
 const snapshot=()=>page.evaluate(()=>({documentId:window.__bfDoc,events:window.__bfEvents,privateRows:document.querySelectorAll('spai-retired-cycle-query tbody tr').length,text:document.querySelector('spai-retired-cycle-query')?.textContent,online:navigator.onLine}));
 const prepare=async()=>{await page.goto(source);await expect(page.getByRole('button',{name:'Abrir consulta privada',exact:true})).toBeVisible();await page.getByRole('button',{name:'Abrir consulta privada',exact:true}).click();await expect(page.getByRole('table',{name:'Grupos del ciclo retirado'})).toContainText(privateMarker);};
 const traverse=async beforeBack=>{const before=await snapshot();await page.goto(away);if(beforeBack)await beforeBack();await page.goBack({waitUntil:'commit'}).catch(e=>{if(!e.message.includes('net::ERR_INTERNET_DISCONNECTED'))throw e;});await page.waitForTimeout(200);const after=await snapshot();const effective=before.documentId===after.documentId&&after.events.some(e=>e.type==='pageshow'&&e.persisted===true&&e.trusted);return {before,after,effective};};
 await prepare();await page.screenshot({path:join(out,'admission-before.png')});const admission=await traverse();cases.push({id:'SPAI-BFCACHE-ADMISSION',status:admission.effective?'OBSERVED':'PENDING',...admission});
 if(!admission.effective){for(const id of ['DCOPY-45-HISTORY-REVOKED','DCOPY-45-HISTORY-OFFLINE'])cases.push({id,status:'PENDIENTE_ENTORNO_REPRODUCIBLE',executed:false});}
 else{
  activeCase='DCOPY-45-HISTORY-REVOKED';await prepare();const revokedResult=await traverse(()=>{revoked=true;});assert(revokedResult.effective,'No native restore for revoked case');await expect(page.locator('spai-retired-cycle-query')).toContainText('No tienes autorización vigente');await expect(page.locator('spai-retired-cycle-query table')).toHaveCount(0);assert(!revokedResult.after.events.filter(e=>e.type==='pageshow'&&e.persisted).some(e=>e.privateRows>0),'Old private DOM at native pageshow');assert(calls.some(c=>c.case===activeCase&&!c.authorized));await page.screenshot({path:join(out,'revoked.png')});cases.push({id:activeCase,status:'PASS',...revokedResult,final:await snapshot()});
  revoked=false;activeCase='DCOPY-45-HISTORY-OFFLINE';await prepare();const offlineResult=await traverse(()=>context.setOffline(true));assert(offlineResult.effective,'No native restore for offline case');assert.equal(offlineResult.after.online,false);await expect(page.locator('spai-retired-cycle-query table')).toHaveCount(0);assert(!offlineResult.after.events.filter(e=>e.type==='pageshow'&&e.persisted).some(e=>e.privateRows>0),'Old private DOM at offline pageshow');await page.screenshot({path:join(out,'offline.png')});const offlineSnapshot=await snapshot();await context.setOffline(false);await page.getByRole('button',{name:'Volver a verificar acceso',exact:true}).click();await expect(page.getByRole('button',{name:'Abrir consulta privada',exact:true})).toBeVisible();await page.getByRole('button',{name:'Abrir consulta privada',exact:true}).click();await expect(page.getByRole('table')).toContainText(privateMarker);cases.push({id:activeCase,status:'PASS',...offlineResult,offlineSnapshot,recoveredOnlyAfterNewRead:true});
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
}catch(e){errors.push(e.stack);if(page)await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});process.exitCode=1;}
finally{
 const version=browser?.version();await browser?.close();await new Promise(r=>server.close(r));
 const result={at:new Date().toISOString(),browser:version,headless:true,source,headerPolicy:{document:'no-cache',privateResponses:'no-store',coop:'same-origin-allow-popups',source:'Read from institutional Hosting on 2026-11-17; no production changes'},realNativeEvents:true,syntheticEvents:false,scope:'Actual Bitácora/Recuperación privada Angular components, mocked account and provider. Real browser cache; not a production-provider eligibility proof.',sources,cases,events,reasons,calls,errors,external,fixtureDataUnchanged:stateBefore===sha(JSON.stringify({cycle,privateMarker,openedAt,expiresAt})),realDataWrites:0,port4225Accessed:false,acceptedSuitesRepeated:false,humanAcceptance:false};await writeFile(join(out,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({cases:cases.map(({id,status,effective})=>({id,status,effective})),errors,reasons},null,2));
}
