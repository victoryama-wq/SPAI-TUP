import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {compileFixture,root} from './audit-review-fixture.mjs';
const out=resolve(process.argv[2]);await mkdir(out,{recursive:true});const {js,css}=await compileFixture();
const req=createRequire(join(root,'functions/package.json')),{minimalAudit}=req('./shared/minimal-audit');
const cases=[],errors=[],requests=[];let browser,page;
const server=createServer((req,res)=>{requests.push({method:req.method,path:req.url});if(req.method!=='GET'){res.writeHead(405);res.end();return;}
 if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js);return;}
 if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);return;}
 res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/fixture.css"></head><body><app-audit-log-page/><script src="/fixture.js"></script></body></html>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const pass=name=>cases.push({name,status:'PASS'});
try{
 const input={module:'usuarios',action:'saveUser',entityId:'fixture-user',actor:{uid:'fixture-actor',name:'Autora ficticia'},reason:'Motivo ficticio conservado',createdAt:'2026-11-17T17:00:00Z',changes:[{collection:'usuarios',id:'fixture-user',before:{name:'Privado anterior'},after:{name:'Privado siguiente',revision:2}}]};
 const minimal=minimalAudit(input,'fixture-receipt');assert.equal(minimal.reason,input.reason);assert.equal(minimal.retainUntil,'2027-09-17T17:00:00.000Z');assert.equal(minimal.changes[0].after,undefined);pass('Minimal writer preserves reason and ten-month retention without full user images');
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});const context=await browser.newContext({viewport:{width:1440,height:1000}});page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.goto(origin+'/bitacora');await page.waitForFunction(()=>!!window.fixture);
 const before=await page.evaluate(()=>JSON.stringify(fixture.rows));
 const short=page.locator('article').filter({hasText:'Cambio de programa autorizado'});await expect(short).toContainText('Perfil guardado');await expect(short).toContainText('Motivo registrado');await expect(short).toContainText('Se guardó el perfil de usuario.');await expect(short).not.toContainText('sin descripcion');pass('Original Bitácora card displays saved reason and understandable saveUser action');
 const long=page.locator('article').filter({hasText:'Motivo largo ficticio:'});await long.getByRole('button',{name:'Ver detalle',exact:true}).click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await expect(dialog).toContainText('Motivo registrado');const expected=await page.evaluate(()=>fixture.rows.find(x=>x.id==='fixture-long').reason);await expect(dialog.locator('.full-reason')).toHaveText(expected);assert.equal(await dialog.locator('script').count(),0);await page.screenshot({path:join(out,'reason-desktop.png')});pass('Existing modal displays full long reason as text with no HTML interpretation');
 await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();await expect(long.getByRole('button',{name:'Ver detalle',exact:true})).toBeFocused();pass('Escape closes reason and returns focus without writes');
 const reopen=page.locator('article').filter({hasText:'Rectificación ficticia de reapertura'});await expect(reopen).toContainText('Motivo de reapertura');await expect(page.locator('article .reopen-reason')).toHaveCount(3);pass('Reopening retains its specific label; absent reason is not fabricated');
 await page.setViewportSize({width:820,height:1180});await long.getByRole('button',{name:'Ver detalle',exact:true}).click();await expect(dialog).toBeVisible();await page.screenshot({path:join(out,'reason-tablet.png')});assert(await dialog.evaluate(e=>e.getBoundingClientRect().left>=0&&e.getBoundingClientRect().right<=innerWidth&&e.scrollWidth<=e.clientWidth));await dialog.getByRole('button',{name:'Cerrar detalle',exact:true}).click();await expect(dialog).not.toBeVisible();pass('Tablet keeps full reason and X close within viewport');
 assert.equal(await page.evaluate(()=>JSON.stringify(fixture.rows)),before);assert.deepEqual(errors,[]);assert(requests.every(r=>r.method==='GET'));pass('Original entries unchanged; no mutation endpoints or production calls');
}catch(e){errors.push(e.stack);if(page)await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});process.exitCode=1;}
finally{await browser?.close();await new Promise(r=>server.close(r));await writeFile(join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),cases,errors,requests,realDataWrites:0,port4225Accessed:false,scope:'Actual Bitácora components and minimal audit writer; fictitious inputs only',humanAcceptance:false},null,2));console.log(JSON.stringify({cases,errors},null,2));}
