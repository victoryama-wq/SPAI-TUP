// Consolidation-only navigation. Never execute/replay accepted business operations.
// cycleContext is the existing automatic control refresh (not a pure read).
// It is blocked by this harness, along with all mutation callables. This run
// cannot certify contextReady or mutation controls. It does not change the app.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {localRequire,root} from '../rat04-03-ui/environment.mjs';
const {chromium,expect}=localRequire('@playwright/test');
const origin='http://127.0.0.1:4225',job='persistent-job-e73a73b15b2c6722';
const version=await(await fetch(origin+'/version')).json();
const output=resolve(root,'docs/evidence/r04-unified',version.sha.slice(0,12),new Date().toISOString().replace(/[:.]/g,'-'));mkdirSync(output,{recursive:true});
const results=[],errors=[],blocked=[],calls=[],prevented=[];
const result=(id,detail)=>results.push({id,status:'PASS',detail});
const report={version,results,errors,blocked,calls,prevented,notice:'Read-only navigation; cycleContext prevented by harness, so context verification/academic commands not retested. No seed, restore, authorization, execution or confirmation.'};
let browser;
try{
  assert.equal(version.production,false);assert.equal(version.realDestruction,false);
  const home=await fetch(origin);assert.match(await home.text(),/app-root|spai-root/);assert.match(home.headers.get('cache-control'),/no-store/);
  for(const path of ['/control-simulado.sqlite','/src/main.ts','/functions/index.js'])assert.equal((await fetch(origin+path)).status,404);
  result('UN-01','Full SPAI compiled entry point; no-store; source/control files not served.');
  async function token(id){const r=await fetch(origin+'/api/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({id})});assert.equal(r.status,200);return(await r.json()).token;}
  async function query(t,path){return fetch(origin+'/api'+path,{headers:{Authorization:'Bearer '+t}});}
  const ag=await token('AG'),ac=await token('AC'),n=await token('N');
  const jobs=await(await query(ag,'/jobs')).json(),selected=jobs.find(j=>j.jobId===job);
  assert.equal(selected.state,'COMPLETADO_VERIFICADO_SIMULADO');assert.equal(selected.progress,1);assert.equal(selected.total,1);
  assert.equal((await query(ag,'/jobs/'+job+'/detail')).status,200);
  assert.equal((await query(ac,'/jobs')).status,200);
  const denied=await query(ac,'/jobs/'+job+'/detail');assert.equal(denied.status,403);assert.match((await denied.json()).code,/CAPABILITY_REQUIRED/);
  assert.equal((await query(n,'/jobs')).status,403);
  result('UN-02','Original accepted job/1-of-1 result conserved. AG detail allowed, AC summary allowed/detail denied, Coordination denied by authenticated API. Not a new Rules suite.');
  browser=await chromium.launch({channel:'msedge',headless:true});report.browser=browser.version();
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(!['http:','https:'].includes(url.protocol))return route.continue();
    if(url.hostname!=='127.0.0.1'||![4225,61099,60080,57001,61199].includes(Number(url.port))){blocked.push({url:url.origin+url.pathname});return route.abort();}
    if(url.port==='4225'&&url.pathname.startsWith('/api/')&&req.method()!=='GET'&&url.pathname!=='/api/login'){
      blocked.push({path:url.pathname,method:req.method()});return route.abort();
    }
    if(url.port==='57001'){
      const name=url.pathname.split('/').pop();
      if(name==='cycleContext'){prevented.push({path:url.pathname,reason:'Existing callable writes derived context; not permitted in this preservation check'});return route.abort();}
      if(!['r04Requests','r04RecoveryList'].includes(name)||req.postData()!=='{"data":{}}'){
        blocked.push({path:url.pathname,method:req.method(),reason:'Non-allowlisted callable'});return route.abort();
      }
      calls.push({path:url.pathname,method:req.method(),data:req.postData()});
    }
    return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);await page.locator('#demo-account').selectOption('demo.sistemas@tecplayacar.edu.mx');
  await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();
  await expect(page.locator('#demo-account')).toHaveCount(0,{timeout:30000});
  await expect(page.getByRole('link',{name:'Bitacora',exact:true})).toBeVisible({timeout:20000});
  await page.screenshot({path:resolve(output,'01-spai.png'),fullPage:false});
  result('UN-03','Sistemas DEMO signs in to complete SPAI at 4225 using existing academic emulators.');
  for(const path of ['/asignaciones','/moodle','/bitacora','/bitacora/recuperacion']){
    await page.goto(origin+path);await expect(page.locator('#demo-account')).toHaveCount(0);await page.waitForTimeout(1600);
    assert.equal(new URL(page.url()).pathname,path);
    assert.ok((await page.locator('#main-content').innerText()).length>100);
    if(path==='/bitacora')await expect(page.getByText('Movimientos recientes',{exact:true})).toBeVisible();
  }
  await expect(page.getByRole('link',{name:/SIMULACIÓN DE COPIAS/i})).toBeVisible();
  await page.screenshot({path:resolve(output,'02-recuperacion.png'),fullPage:false});
  result('UN-04','Assignment, Moodle, audit and recovery routes load at the same origin, including access to the preserved simulator. No business commands run.');
  await page.getByRole('link',{name:/SIMULACIÓN DE COPIAS/i}).click();
  const frame=page.frameLocator('iframe');await frame.locator('#enter').click();
  await expect(frame.locator('[data-job="'+job+'"]')).toContainText('COMPLETADO_VERIFICADO_SIMULADO',{timeout:20000});
  await expect(frame.locator('[data-job="'+job+'"]')).toContainText('1 / 1');
  await page.screenshot({path:resolve(output,'03-ensayo.png'),fullPage:false});
  await frame.getByRole('button',{name:'Ver detalle',exact:true}).click();
  await expect(frame.locator('#modal')).toBeVisible();
  await page.screenshot({path:resolve(output,'04-detalle.png'),fullPage:false});
  await frame.getByRole('button',{name:'Cancelar',exact:true}).click();
  await page.reload();await expect(page.frameLocator('iframe').locator('[data-job="'+job+'"]')).toContainText('1 / 1',{timeout:20000});
  result('UN-05','Embedded original lab reads the same completed job and detail. Outer SPAI reload retains job without repeat execution. Lab uses its own fictional identity/capabilities.');
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
  result('UN-06','No external network request, execution request or uncaught application error observed.');
}catch(e){report.failure=String(e.stack||e);process.exitCode=1;}
finally{await browser?.close();writeFileSync(resolve(output,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));}
