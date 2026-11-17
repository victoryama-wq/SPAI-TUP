// DCOPY-47: ordinary SPAI consumers of captured before/after server data.
// No job re-execution. Owned emulators and browser interception, no demo socket.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {chromium,expect} from '@playwright/test';
import {startEnvironment,root} from '../rat04-03-ui/environment.mjs';
const req=createRequire(resolve(root,'functions/package.json')),P=req('./security/policy'),{createCycleService}=req('./cycles/service');
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const source=resolve(root,'.local/copy-closure/run-fAAreB/results.json'),sourceBytes=await readFile(source),evidence=JSON.parse(sourceBytes);
const recorded=evidence.cases.find(c=>c.id==='CLOSE-47-CYCLES');assert.equal(recorded.status,'PASS_LOCAL');
const snapshots={before:recorded.observed.before,after:recorded.observed.afterSimulation};assert.deepEqual(snapshots.before,snapshots.after);
const hash=b=>createHash('sha256').update(b).digest('hex'),build=resolve(root,'.local/copy-closure-build/browser'),origin='http://127.0.0.1:4225';
await mkdir(join(root,'.local/cycle-closure-browser'),{recursive:true});const folder=await mkdtemp(join(root,'.local/cycle-closure-browser/run-'));
let env,app,db,browser,context,page,fatal,version;const calls=[],blocked=[],errors=[],results=[];
try{
 env=await startEnvironment(join(folder,'emulators'),{projectId:'demo-spai-tup'});process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+env.ports.fsPort;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:env.project},'cycle-closure-ui-'+randomUUID());db=getFirestore(app);
 const p={authUid:'demo-sistemas',name:'Sistemas DEMO',email:'demo.sistemas@tecplayacar.edu.mx',baseRole:'ADMIN_GENERAL',role:'Sistemas',permissionSchemaVersion:2,status:'Activo',revision:1,scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
 const a=P.effective(p,null);Object.assign(p,{permissions:a.permissions,basePermissions:a.permissions,capabilities:a.capabilities,baseCapabilities:a.capabilities,baseScope:a.scope,scope:a.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,a.permissions[k]!=='NONE']))});
 await env.auth.createUser({uid:p.authUid,email:p.email,displayName:p.name,password:'Demo-only-2026!'});await db.doc('usuarios/'+p.authUid).set(p);
 const cycles=createCycleService(db);
 const rr=await fetch(`http://127.0.0.1:${env.ports.fsPort}/emulator/v1/projects/${env.project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:await readFile(join(root,'firestore.rules'),'utf8')}]}})});assert.equal(rr.status,200);
 browser=await chromium.launch({channel:'msedge',headless:true});version=browser.version();context=await browser.newContext({viewport:{width:1550,height:1100},serviceWorkers:'block',acceptDownloads:false});await context.grantPermissions(['local-network-access'],{origin});await context.tracing.start({screenshots:true,snapshots:true});
 await context.route('**/*',async route=>{try{
  const q=route.request(),u=new URL(q.url());if(u.hostname!=='127.0.0.1'){blocked.push(u.origin);return route.abort();}
  if([env.ports.authPort,env.ports.fsPort,env.ports.wsPort].includes(+u.port))return route.continue();
  if(u.port==='57001'){
   const name=u.pathname.split('/').at(-1);calls.push(name);let result;
   if(name==='cycleContext'){const auth=await env.auth.verifyIdToken(q.headers().authorization?.replace(/^Bearer /,''));result=await cycles.inspect(auth);}
   else if(name==='syncUserProfileByEmail')result={synced:false};else return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{status:'FAILED_PRECONDITION',message:'Unrelated call excluded from cycle consumer test'}})});
   return route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({result})});
  }
  if(u.origin!==origin){blocked.push(u.origin);return route.abort();}
  let file=resolve(build,'.'+u.pathname),bytes;if(!file.startsWith(build))return route.abort();
  try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
  if(file.endsWith('.js'))bytes=Buffer.from(bytes.toString().replace('auth: 61099, firestore: 60080',`auth: ${env.ports.authPort}, firestore: ${env.ports.fsPort}`));
  return route.fulfill({status:200,contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'})[extname(file)]||'application/octet-stream',headers:{'Cache-Control':'no-store'},body:bytes});
 }catch(e){errors.push(e.message);await route.abort().catch(()=>{});}});
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 for(const [phase,rows] of Object.entries(snapshots)){
  // Rendering-only required metadata, equal in both phases. IDs, codes and
  // statuses remain exactly those persisted by the separate backend test.
  await Promise.all(rows.map(({id,data},i)=>db.doc('ciclos/'+id).set({label:'Fixture '+data.code,notes:'Sólo consumidor de snapshot',createdAt:`2026-09-0${i+1}T10:00:00.000Z`,captureStartedAt:null,captureClosedAt:null,closedAt:null,...data})));
  await page.goto(origin+'/ciclos');if(phase==='before'){await page.getByLabel('Cuenta ficticia del emulador').selectOption(p.email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();}
  await expect(page.getByRole('region',{name:'Tabla de ciclos'}).locator('tbody tr')).toHaveCount(2);
  const understood=page.getByRole('button',{name:/^Entendido$/i});await expect(understood).toBeVisible();await understood.click();
  const table=page.getByRole('region',{name:'Tabla de ciclos'});await expect(table).toContainText('27-1');await expect(table).toContainText('27-2');await expect(table).not.toContainText('26-3');
  await expect(page.getByRole('button',{name:'Nuevo ciclo',exact:true})).toBeDisabled();await page.screenshot({path:join(folder,phase+'-ordinary-table.png'),fullPage:true});
  const firstCells=await table.locator('tbody tr td:first-child').allTextContents();
  await page.getByRole('link',{name:'Asignaciones',exact:true}).click();const select=page.getByLabel('Ciclo de consulta',{exact:true});await expect(select).toBeEnabled();
  const options=await select.locator('option').allTextContents();assert.equal(options.length,2);assert.ok(options.some(x=>x.includes('27-1'))&&options.some(x=>x.includes('27-2')));assert.ok(options.every(x=>!x.includes('26-3')));
  await page.screenshot({path:join(folder,phase+'-ordinary-selector.png'),fullPage:true});results.push({phase,tableRows:2,codes:firstCells,options,newCycleDisabled:true});
 }
 assert.deepEqual(results[0].codes,results[1].codes);assert.deepEqual(results[0].options,results[1].options);assert.ok(!calls.includes('cycleCommand'));
}catch(e){fatal=e.stack;await page?.screenshot({path:join(folder,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(join(folder,'failure.txt'),await page?.locator('body').innerText()||'').catch(()=>{});}finally{
 if(context)await context.tracing.stop({path:join(folder,'trace.zip')}).catch(()=>{});await browser?.close();if(app)await deleteApp(app);if(env){await writeFile(join(folder,'emulator.log'),env.log());await env.stop();}
 const report={id:'CLOSE-UI-47-CONSUMERS',status:fatal?'FAIL':'PASS_PRESENTATION_LOCAL',at:new Date().toISOString(),browser:'Edge '+version,sourceSha256:hash(sourceBytes),build,mainSha256:hash(await readFile(join(build,'main.js'))),results,calls,blocked,errors,fatal:fatal??null,live4225Contacted:false,newFrontendPort:false,realDestruction:false,limitation:'Native SPAI + authenticated emulator read/Rules + actual cycleContext over captured equal before/after snapshots; no repeat of simulated execution or owner journey. Backend mutation and third-cycle rejection evidenced separately.'};
 await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({folder,status:report.status,results,fatal:report.fatal}));if(fatal)process.exitCode=1;
}
