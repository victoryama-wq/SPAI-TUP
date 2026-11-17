// Live 4225 smoke check: read-only application requests. No business confirmation.
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=process.cwd(),base='http://127.0.0.1:4225',folder=resolve(root,'.local/native-copy-live-read');await mkdir(folder,{recursive:true});
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
const browser=await chromium.launch({channel:'msedge',headless:true});const results=[],blocked=[],calls=[];
try{for(const [index,email] of ['demo.sistemas@tecplayacar.edu.mx','demo.auxiliar@tecplayacar.edu.mx'].entries()){
const context=await browser.newContext({viewport:{width:1650,height:1050},acceptDownloads:false,serviceWorkers:'block'});
await context.route('**/*',route=>{const request=route.request(),url=new URL(request.url());
if(url.hostname!=='127.0.0.1'||![4225,60080,61099,57001,61199].includes(+url.port)){blocked.push({origin:url.origin,reason:'outside-local'});return route.abort();}
if(url.port==='4225'&&url.pathname.startsWith('/api/')){calls.push({path:url.pathname,method:request.method()});if(request.method()!=='GET'){blocked.push({path:url.pathname,reason:'business-write'});return route.abort();}}
if(url.port==='57001'&&request.method()==='POST'){
const name=url.pathname.split('/').at(-1),data=request.postDataJSON()?.data;
const read=['cycleContext','r04RecoveryList'].includes(name)||(name==='rat04RetiredCycleQuery'&&data?.action==='list');
if(!read){blocked.push({name,action:data?.action,reason:'unrelated-function'});return route.abort();}}
return route.continue();});
const page=await context.newPage();page.setDefaultTimeout(18000);
await page.goto(base);await page.getByLabel('Cuenta ficticia del emulador').selectOption(email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();await expect(page.locator('nav')).toBeVisible();
await page.goto(base+'/bitacora/recuperacion/ensayo');await expect(page).toHaveURL(/seccion=copias/);
await expect(page.getByRole('heading',{name:'Control de copias',exact:true})).toBeVisible();
await expect(page.locator('iframe')).toHaveCount(0);await expect(page.getByLabel('Cuenta ficticia del emulador')).toHaveCount(0);
await expect(page.locator('.copy-control')).toContainText('persistent-job-e73a73b15b2c6722');
await expect(page.locator('.copy-control .status')).toHaveText('Completado y verificado · Simulado');
await page.getByRole('button',{name:'Ver detalle',exact:true}).click();await expect(page.getByRole('dialog',{name:'Detalle del trabajo'})).toContainText('Constancia SIMULADA');
await page.screenshot({path:join(folder,index+'-native-detail.png'),fullPage:true});await page.getByRole('dialog',{name:'Detalle del trabajo'}).locator('footer').getByRole('button',{name:'Cerrar',exact:true}).click();
await page.getByRole('button',{name:'Preparar selección',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('Contenido ficticio ya retirado');await expect(page.getByRole('dialog').getByRole('button',{name:'Preparar selección',exact:true})).toBeDisabled();
await page.getByRole('button',{name:'Cancelar',exact:true}).click();await page.reload();await expect(page.locator('.copy-control')).toContainText('persistent-job-e73a73b15b2c6722');
await page.getByRole('button',{name:'Asignaciones eliminadas',exact:true}).click();await expect(page.locator('body')).toContainText('test-mw5iokh6-pendiente');
await page.getByRole('button',{name:'Ciclos retirados',exact:true}).click();await expect(page.locator('body')).toContainText('26-3');
await page.getByRole('button',{name:'Control de copias',exact:true}).click();await expect(page.locator('.copy-control .status')).toHaveText('Completado y verificado · Simulado');
await page.screenshot({path:join(folder,index+'-native-overview.png'),fullPage:true});
results.push({account:index===0?'Sistemas':'Sistemas 2',status:'PASS_READ_ONLY',sameJob:'persistent-job-e73a73b15b2c6722',noIframe:true,noSecondLogin:true,tabsPreserved:true,reloadCommands:0});await context.close();}
assert.equal(calls.filter(c=>c.method!=='GET').length,0);assert.equal(blocked.length,0);
}catch(e){results.push({status:'FAIL',error:e.stack});process.exitCode=1;}
finally{const version=browser.version();await browser.close();const result={at:new Date().toISOString(),browser:'Edge '+version,compilation:meta.compilation,applicationFingerprint:meta.codeIdentity.applicationFingerprint,results,calls,blocked,realDestruction:false};await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
