// New bridge interactions only. Browser requests for 4225 are fulfilled from
// this candidate on disk; the real listener and its data are never contacted.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {chromium,expect} from '@playwright/test';
import {startEnvironment,root} from '../rat04-03-ui/environment.mjs';
import {initializeControl,createService} from '../rat04-03-integration/service.mjs';
import {spaiCopySession} from '../unified/copy-session.mjs';
import {persistentCoordination} from './persistent-bridge.mjs';
const require=createRequire(resolve(root,'functions/package.json')),P=require('./security/policy'),C=require('./r04/copy-coordination');
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const build=resolve(root,'.local/copy-bridge-build/browser'),origin='http://127.0.0.1:4225';
await mkdir(join(root,'.local/copy-bridge-browser'),{recursive:true});const folder=await mkdtemp(join(root,'.local/copy-bridge-browser/run-'));
const run='fixture-copy-browser-'+randomUUID(),scenario='fixture-browser',actor={uid:'demo-sistemas'};
const results=[],calls=[],blocked=[],consoleErrors=[];let env,app,db,browser,page,service,version,ticket,parent,archive,firstJob,fatal;
const archivePath='recuperacion_asignaciones/browser-archive',hash=b=>createHash('sha256').update(b).digest('hex');
const effects=()=>service.lab.store.db.prepare('SELECT * FROM objects').all().reduce((n,o)=>n+o.effects,0);
const jobs=()=>Object.values(service.lab.store.read().jobs);
const writes=()=>calls.filter(c=>c.method==='POST').length;
async function shot(name){await page.screenshot({path:join(folder,name+'.png'),fullPage:true});}
async function check(id,fn){try{results.push({id,status:'PASS_LOCAL_SIMULADO',observed:await fn()});}
 catch(e){results.push({id,status:'FAIL',error:e.stack});await shot(id+'-failure').catch(()=>{});await writeFile(join(folder,id+'-failure.txt'),await page.locator('body').innerText()).catch(()=>{});throw e;}
 finally{console.log(JSON.stringify(results.at(-1)));}}
async function confirm(name){const d=page.getByRole('dialog');await d.getByLabel('MOTIVO O EVIDENCIA DEL PASO').fill('Ensayo aislado de coordinación y lectura interrumpida');await d.getByRole('checkbox',{name:/Confirmo la acción/}).check();await d.getByRole('button',{name,exact:true}).click();}
async function prepare(label){await page.getByRole('button',{name:'Preparar selección',exact:true}).click();
 const d=page.getByRole('dialog');await d.locator('.copy-option').filter({hasText:label}).getByRole('checkbox').check();await d.getByRole('button',{name:'Preparar selección',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Autorizar trabajo simulado',exact:true})).toBeVisible();await confirm('Autorizar simulación');await expect(page.locator('dialog[open]')).toHaveCount(0);}
try{
 env=await startEnvironment(join(folder,'emulators'),{projectId:'demo-spai-tup'});
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+env.ports.fsPort;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:env.project},'bridge-browser');db=getFirestore(app);
 const p={authUid:actor.uid,name:'Sistemas DEMO',email:'demo.sistemas@tecplayacar.edu.mx',role:'Sistemas',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2,status:'Activo',revision:1,assignedPrograms:['*'],scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
 const a=P.effective(p,null);Object.assign(p,{permissions:a.permissions,basePermissions:a.permissions,capabilities:a.capabilities,baseCapabilities:a.capabilities,baseScope:a.scope,scope:a.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,a.permissions[k]!=='NONE']))});
 await env.auth.createUser({uid:actor.uid,email:p.email,displayName:p.name,password:'Demo-only-2026!'});await db.doc('usuarios/'+actor.uid).set(p);
 archive={schemaVersion:1,assignmentId:'browser-assignment',originalPath:'asignaciones/browser-assignment',generation:'original-g-9',revision:1,state:'RECOVERABLE',deletedAt:new Date(Date.now()-86400000).toISOString(),snapshot:{cycle:'27-1',program:'SALUD',status:'EN_REVISION',revision:1,moodleId:'BRIDGE-BROWSER'},deletedByUid:actor.uid,deletedByName:p.name,deletedReason:'Fixture nuevo, no pertenece a la demo'};
 await db.doc(archivePath).set(archive);
 const rules=await readFile(join(root,'firestore.rules'),'utf8');const rr=await fetch(`http://127.0.0.1:${env.ports.fsPort}/emulator/v1/projects/${env.project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});assert.equal(rr.status,200);
 initializeControl(run,scenario);service=await createService(spaiCopySession(env.auth,uid=>env.get('usuarios/'+uid)),{run,scenario,coordinationFactory:persistentCoordination(db)});
 parent=(await service.coordination.coordinator.inventory(actor)).copies[0];
 const marker={schema:1,kind:'RESTORE_DERIVATIVE',generation:'derivada-g-7',storageGeneration:'almacen-g-3',contentHash:C.hash('fixture-browser'),locationId:C.hash('fixture-browser-location'),mode:'SIMULATED_MARKER',available:true,verified:true,parentCopyId:parent.copyId,parentBindingHash:parent.bindingHash};
 service.lab.store.transaction(s=>s.integration.derivedMarkers={derivada:marker});
 await service.coordination.coordinator.registerDerived(actor,{copyId:'derivada',parentCopyId:parent.copyId,expectedParentHash:parent.bindingHash});
 browser=await chromium.launch({channel:'msedge',headless:true});version=browser.version();
 const context=await browser.newContext({viewport:{width:1600,height:1050},serviceWorkers:'block',acceptDownloads:false});await context.grantPermissions(['local-network-access'],{origin});
 await context.route('**/*',async route=>{
  const q=route.request(),u=new URL(q.url());if(u.hostname!=='127.0.0.1'){blocked.push(u.origin);return route.abort();}
  if([env.ports.authPort,env.ports.fsPort,env.ports.wsPort].includes(+u.port))return route.continue();
  if(u.port==='57001'){
   const name=u.pathname.split('/').at(-1);if(!['r04RecoveryList','cycleContext','syncUserProfileByEmail'].includes(name))return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{status:'FAILED_PRECONDITION',message:'Unrelated panel excluded'}})});
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:name==='r04RecoveryList'?{records:[]}:name==='cycleContext'?{cycles:[],operational:null}:{synced:false}})});
  }
  if(u.origin!==origin){blocked.push(u.origin);return route.abort();}
  if(u.pathname.startsWith('/api/')){
   const call={path:u.pathname.slice(4),method:q.method()};calls.push(call);
   try{const token=q.headers().authorization?.replace(/^Bearer /,''),data=await service.call(token,q.method(),call.path,q.postData()?q.postDataJSON():{});call.state=data.state;
    return route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify(data)});
   }catch(e){call.error=e.message;return route.fulfill({status:e.status||409,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({code:e.message})});}
  }
  let file=resolve(build,'.'+u.pathname);if(!file.startsWith(build))return route.abort();let bytes;
  try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
  if(file.endsWith('.js'))bytes=Buffer.from(bytes.toString().replace('auth: 61099, firestore: 60080',`auth: ${env.ports.authPort}, firestore: ${env.ports.fsPort}`));
  const type={'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'}[extname(file)]||'application/octet-stream';
  return route.fulfill({status:200,contentType:type,headers:{'Cache-Control':'no-store'},body:bytes});
 });
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>consoleErrors.push(e.message));
 await page.goto(origin+'/bitacora/recuperacion?seccion=copias');await page.getByLabel('Cuenta ficticia del emulador').selectOption(p.email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();await expect(page.locator('nav')).toBeVisible();await expect(page.getByRole('heading',{name:'Control de copias',exact:true})).toBeVisible();
 await check('BRIDGE-UI-01',async()=>{
  await page.getByRole('button',{name:'Preparar selección',exact:true}).click();const d=page.getByRole('dialog');await expect(d.locator('input:checked')).toHaveCount(0);
  await expect(d).toContainText('derivada-g-7');await expect(d).toContainText('almacen-g-3');await d.locator('.copy-option').filter({hasText:'derivada'}).getByRole('checkbox').check();await d.getByRole('button',{name:'Preparar selección',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Autorizar trabajo simulado',exact:true})).toBeVisible();await expect(d).toContainText('derivada-g-7');await expect(d.getByRole('button',{name:'Autorizar simulación',exact:true})).toBeDisabled();await shot('01-exact-generation');await confirm('Autorizar simulación');
  await expect(page.locator('.copy-control .status')).toHaveText('Autorizado');firstJob=jobs()[0];
  // Legacy interrupted reader: its original record has no expiry. Do not invent
  // a deadline; an explicit authorized cancellation is the supported recovery.
  ticket={ticketId:randomUUID(),copyId:parent.copyId,actorId:actor.uid,epoch:0,state:'OPEN'};await db.doc('r04_copy_readers/'+ticket.ticketId).set(ticket);
  await page.getByRole('button',{name:'Ejecutar simulación',exact:true}).click();await confirm('Confirmar simulación');await expect(d).toContainText('Hay una lectura en curso');assert.equal(effects(),0);await d.locator('footer').getByRole('button',{name:'Cancelar',exact:true}).click();
  await page.getByRole('button',{name:'Ver detalle',exact:true}).click();await expect(d).toContainText(ticket.ticketId);await shot('01-blocked-reader');
  return {jobId:firstJob.id,manifest:firstJob.planHash,sourceGeneration:'derivada-g-7',interruptedReader:ticket.ticketId,effects:0};
 });
 await check('BRIDGE-UI-02',async()=>{
  const d=page.getByRole('dialog');await d.getByRole('button',{name:'Invalidar lectura',exact:true}).click();await expect(d.getByRole('button',{name:'Invalidar permiso de lectura',exact:true})).toBeDisabled();await expect(d).toContainText('Una respuesta tardía será rechazada');await confirm('Invalidar permiso de lectura');await expect(page.locator('dialog[open]')).toHaveCount(0);
  assert.equal((await db.doc('r04_copy_readers/'+ticket.ticketId).get()).data().state,'CANCELLED');await assert.rejects(db.runTransaction(tx=>C.finishRead(tx,db,ticket)),/COPY_ACCESS_CLOSED|COPY_READ_INVALIDATED/);assert.equal(effects(),0);
  await page.getByRole('button',{name:'Reanudar',exact:true}).click();await confirm('Reanudar simulación');await expect(page.getByRole('button',{name:'Verificar evidencia',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Verificar evidencia',exact:true}).click();await confirm('Verificar evidencia');await expect(page.locator('.copy-control .status')).toHaveText('Completado y verificado · Simulado');
  assert.equal(jobs()[0].id,firstJob.id);assert.equal(jobs()[0].planHash,firstJob.planHash);assert.equal(effects(),1);assert.equal((await db.doc('r04_copy_jobs/'+firstJob.id).get()).data().state,'COMPLETED_SIMULATED');assert.deepEqual((await db.doc(archivePath).get()).data(),archive);
  const before=writes();await page.reload();await expect(page.locator('.copy-control .status')).toHaveText('Completado y verificado · Simulado');assert.equal(writes(),before);await shot('02-same-persistent-job');
  return {sameJob:firstJob.id,reloadCommands:0,effects:1,sourceArchiveUnchanged:true,mirrorState:'COMPLETED_SIMULATED'};
 });
 await check('BRIDGE-UI-03',async()=>{
  service.lab.store.transaction(s=>s.integration.derivedMarkers.segunda={...marker,locationId:C.hash('second-marker')});await service.coordination.coordinator.registerDerived(actor,{copyId:'segunda',parentCopyId:parent.copyId,expectedParentHash:parent.bindingHash});
  await page.getByRole('button',{name:'Actualizar listado',exact:true}).click();await expect(page.getByRole('button',{name:'Preparar selección',exact:true})).toBeEnabled();await prepare('segunda');
  const second=jobs().find(j=>j.id!==firstJob.id);assert.ok(second);
  await db.doc(archivePath).update({revision:2});const before=writes();await page.getByRole('button',{name:'Actualizar listado',exact:true}).click();
  await expect(page.locator('.copy-control .error')).toContainText('El origen o sus copias cambiaron');await expect(page.locator('.copy-control table')).toContainText(second.id);assert.equal(writes(),before);assert.equal(jobs().length,2);
  await page.getByRole('button',{name:'Preparar selección',exact:true}).click();await expect(page.getByRole('dialog').getByRole('button',{name:'Preparar selección',exact:true})).toBeDisabled();await page.getByRole('dialog').locator('footer').getByRole('button',{name:'Cancelar',exact:true}).click();await shot('03-census-change-keeps-job');
  return {originalJobVisible:second.id,censusChanged:true,newSelectionBlocked:true,noAutomaticCommand:true};
 });
}catch(e){fatal=e.stack;console.error(fatal);}finally{
 if(page)await shot('final').catch(()=>{});await browser?.close();service?.close();if(app)await deleteApp(app);if(env){await writeFile(join(folder,'emulator.log'),env.log());await env.stop();}
 const report={at:new Date().toISOString(),candidate:root,baseSha:'347097660b6d31d71a7c18807930e679a23751ad',uncommittedSnapshot:true,browser:'Edge '+version,run,scenario,build,buildEntrySha256:hash(await readFile(join(build,'main.js'))),results,calls,blocked,consoleErrors,fatal:fatal??null,
  isolation:'No frontend listener. Requests to 4225 fulfilled from candidate files in disposable headless browser. Only owned emulator Auth/Firestore permitted. Unrelated Functions panels are read-only stand-ins.',live4225Contacted:false,realDestruction:false};
 await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({folder,results:results.map(({id,status})=>({id,status})),fatal:fatal??null}));if(fatal||results.length!==3)process.exitCode=1;
}
