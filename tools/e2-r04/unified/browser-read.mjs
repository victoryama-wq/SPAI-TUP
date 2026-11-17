// Integrated visibility check only. Never confirms an academic/lab command.
import {chromium,expect} from '@playwright/test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=process.cwd(),base='http://127.0.0.1:4225';
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
const folder=join(meta.folder,'browser-check');await mkdir(folder,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const results=[],blocked=[];const readFunctions=new Set(['syncUserProfileByEmail','cycleContext','securityDirectory','r04RecoveryList','r04RecoveryDetail','r04Requests']);
try{
 for(const [idx,email] of ['demo.sistemas@tecplayacar.edu.mx','demo.auxiliar@tecplayacar.edu.mx'].entries()){
  const ctx=await browser.newContext({viewport:{width:1650,height:1000},acceptDownloads:false});
  await ctx.route('**/*',route=>{
   const q=route.request(),u=new URL(q.url());
   if(!['http:','ws:'].includes(u.protocol)||u.hostname!=='127.0.0.1'||![4225,60080,61099,57001,61199].includes(+u.port)){blocked.push({origin:u.origin,reason:'external'});return route.abort();}
   if(u.port==='57001'&&q.method()==='POST'){
    const name=u.pathname.split('/').at(-1),data=q.postDataJSON()?.data;
    const read=readFunctions.has(name)||name==='rat04RetiredCycleQuery'&&['list','check','page'].includes(data?.action)||name==='c05RetirementOperator'&&['list','status'].includes(data?.action)||name==='c05ReconcileEffect'&&['list','inspect','auditDetail'].includes(data?.action)||name==='r03Command'&&['listRequests','getRequest'].includes(data?.action);
    if(!read){blocked.push({name,action:data?.action,reason:'command-not-allowed-in-read-check'});return route.abort();}
   }
   if(u.port==='4225'&&u.pathname.startsWith('/api/')&&q.method()!=='GET'&&u.pathname!=='/api/login'){blocked.push({path:u.pathname,reason:'simulated-write-denied'});return route.abort();}
   return route.continue();
  });
  const page=await ctx.newPage();page.setDefaultTimeout(20000);const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);await page.getByLabel('Cuenta ficticia del emulador').selectOption(email);
  await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();await expect(page.locator('nav')).toBeVisible();
  const paths=idx===0?['/usuarios','/docentes','/asignaciones','/solicitudes','/moodle','/bitacora','/bitacora/recuperacion','/ciclos/retiro-local','/bitacora/recuperacion/ensayo']:['/bitacora','/docentes','/bitacora/recuperacion'];
  for(const path of paths){
   await page.goto(base+path);await expect(page.locator('nav')).toBeVisible();await page.waitForTimeout(1700);
   const body=await page.locator('body').innerText();
   const denied=/Acceso denegado o revocado|No tienes autorización vigente/.test(body);
   const name=`${idx}-${path.slice(1).replaceAll('/','-')}`;
   await page.screenshot({path:join(folder,name+'.png'),fullPage:true});await writeFile(join(folder,name+'.txt'),body);
   results.push({account:idx+1,path,denied,pageErrors:[...errors],status:!denied&&!errors.length?'PASS':'FAIL'});
   if(path==='/bitacora/recuperacion'){
    await expect(page.getByRole('heading',{name:'Recuperación privada',exact:true})).toBeVisible();
    await expect(page.locator('body')).toContainText('test-mw5iokh6-pendiente');
    await page.getByRole('button',{name:'Ciclos retirados',exact:true}).click();await expect(page.locator('body')).toContainText('26-3');
    await page.screenshot({path:join(folder,name+'-ciclos.png'),fullPage:true});
    results.push({account:idx+1,path:path+' [Ciclos retirados]',status:'PASS',observed:'26-3 listed; no new opening or write'});
   }
   if(path.endsWith('/ensayo')){
    const frame=page.frameLocator('iframe');await frame.locator('#account').selectOption('AG');
    await frame.getByRole('button',{name:/Ingresar/}).click();
    await expect(frame.locator('body')).toContainText('persistent-job-e73a73b15b2c6722');
    await expect(frame.locator('body')).toContainText('COMPLETADO_VERIFICADO_SIMULADO');
    await page.screenshot({path:join(folder,name+'-job.png'),fullPage:true});
    results.push({account:idx+1,path:path+' [Original job]',status:'PASS',observed:'Completed 1/1; no command executed'});
   }
  }
  await ctx.close();
 }
}catch(e){results.push({status:'FAIL',observed:e.message});}
finally{const version=browser.version();await browser.close();await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),browser:'Edge '+version,compilation:meta.compilation,applicationFingerprint:meta.codeIdentity.applicationFingerprint,results,blocked},null,2));console.log(JSON.stringify({results,blocked}));}
