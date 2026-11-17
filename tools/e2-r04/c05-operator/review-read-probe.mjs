// Read-only regression for the two existing fictional Systems review accounts.
// No academic mutations, seeds, new listeners or external connections.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {sourceVersion} from '../../release-review/source-version.mjs';

const root=process.cwd(),base='http://127.0.0.1:4225';
const out=resolve(root,'.local/l03-read-probe/'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const results=[],browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const [index,email] of ['sistemas.l03@example.invalid','auxiliar.l03@example.invalid'].entries()){
  const context=await browser.newContext({viewport:{width:1480,height:1000},acceptDownloads:false});
  const errors=[],blocked=[],commands=[];
  await context.route('**/*',route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='127.0.0.1'||![4225,24080,25099,21001,25199].includes(+u.port)){blocked.push(u.origin);return route.abort();}
   if(+u.port===21001&&req.method()==='POST'){
    const name=u.pathname.split('/').at(-1),data=req.postDataJSON()?.data;
    commands.push({name,action:data?.action});
    if(!['cycleContext','securityDirectory'].includes(name)&&!(name==='c05RetirementOperator'&&['list','status'].includes(data?.action)))return route.abort();
   }
   return route.continue();
  });
  const page=await context.newPage();page.setDefaultTimeout(20000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(base);
  await page.getByLabel('Cuenta ficticia del emulador').selectOption(email);
  await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();
  await expect(page.locator('nav')).toBeVisible();
  for(const path of ['/bitacora','/docentes']){
   await page.goto(base+path);
   await expect(page.locator('nav')).toBeVisible();
   await page.waitForTimeout(2500);
   const text=await page.locator('body').innerText();
   await page.screenshot({path:resolve(out,`${index+1}-${path.slice(1)}.png`),fullPage:true});
   await writeFile(resolve(out,`${index+1}-${path.slice(1)}.txt`),text);
   const denied=/Acceso denegado o revocado/.test(text);
   const loading=/Cargando datos autorizados/.test(text);
   results.push({email,path,denied,loading,errors:[...errors],blocked:[...blocked],commands:[...commands]});
   if(!process.argv.includes('--diagnose')){
    assert.equal(denied,false);assert.equal(loading,false);assert.equal(errors.length,0,JSON.stringify(errors));
    if(path==='/docentes')await expect(page.locator('tbody')).toContainText('Docente ficticio');
    else await expect(page.locator('body')).toContainText(/unifySystems/i);
   }
  }
  await context.close();
 }
}finally{
 await browser.close();
 await writeFile(resolve(out,'results.json'),JSON.stringify({version:sourceVersion(root),browser:'Microsoft Edge headless, Playwright',mode:process.argv.includes('--diagnose')?'diagnosis':'regression',results},null,2));
 console.log(JSON.stringify({out,results:results.map(({email,path,denied,loading,errors,blocked})=>({email,path,denied,loading,errorCount:errors.length,errors:[...new Set(errors)].map(e=>e.split('\n')[0]),blocked}))}));
}
