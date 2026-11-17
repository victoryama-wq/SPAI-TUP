// Directed L04 browser checks. No listener at 4225: candidate assets are fulfilled
// inside this disposable browser. Only this run's loopback emulators are reachable.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {chromium,expect} from '@playwright/test';
import {startEnvironment,root} from '../rat04-03-ui/environment.mjs';
const require=createRequire(resolve(root,'functions/package.json'));
const P=require('./security/policy'),C=require('./r04/copy-coordination'),{createR04Service}=require('./r04/service');
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const baseline=process.argv.includes('--baseline'),build=resolve(root,baseline?'.local/copy-bridge-build/browser':'.local/visible-copy-build/browser');
const origin='http://127.0.0.1:4225',actor={uid:'demo-sistemas'},id='visible-archive',path='recuperacion_asignaciones/'+id,canary='CONTENIDO-PRIVADO-L04-ORIGINAL';
await mkdir(join(root,'.local/visible-copy-browser'),{recursive:true});const folder=await mkdtemp(join(root,'.local/visible-copy-browser/run-'));
const results=[],sequence=[],blocked=[],errors=[],requests=[],held=[];let env,app,db,browser,context,page,recovery,coordinator,profile,archive,version,fatal,nextHold,releaseHook;
const hash=b=>createHash('sha256').update(b).digest('hex'),mark=(event,data={})=>sequence.push({at:new Date().toISOString(),event,...data});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
const only=process.argv.find(a=>a.startsWith('--case='))?.slice(7);
async function shot(name){await page.screenshot({path:join(folder,name+'.png'),fullPage:true});}
async function check(name,fn){if(only&&name!==only)return;try{results.push({id:name,status:'PASS_LOCAL',observed:await fn()});}
 catch(e){results.push({id:name,status:'FAIL',error:e.stack});await shot(name+'-failure').catch(()=>{});throw e;}
 finally{console.log(JSON.stringify(results.at(-1)));}}
function holdResponse(name){const h={name,entered:deferred(),release:deferred()};held.push(h);nextHold=h;return h;}
async function reserve(label){await coordinator.inventory(actor);const jobId='fixture-visible-'+label+'-'+randomUUID();
 const manifestHash=C.hash({id,jobId});await coordinator.prepare(actor,{jobId,manifestHash,copyIds:[C.copyIdForArchive(id)]});
 await coordinator.reserve(actor,{jobId,manifestHash,confirmed:true,reason:'Reserva ficticia para probar invalidación visible'});mark('reservation-committed',{jobId});return jobId;}
async function cancel(jobId){await coordinator.cancelBeforeDispatch(actor,jobId);mark('reservation-cancelled-no-dispatch',{jobId});}
const modal=()=>page.locator('dialog.recovery-dialog[open]');
async function retry(){await modal().getByRole('button',{name:'Reintentar consulta privada'}).click();await expect(modal()).toContainText(canary);}
try{
 env=await startEnvironment(join(folder,'emulators'),{projectId:'demo-spai-tup'});
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+env.ports.fsPort;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:env.project},'visible-'+randomUUID());db=getFirestore(app);
 profile={authUid:actor.uid,name:'Sistemas DEMO',email:'demo.sistemas@tecplayacar.edu.mx',role:'Sistemas',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2,status:'Activo',revision:1,scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
 const a=P.effective(profile,null);Object.assign(profile,{permissions:a.permissions,basePermissions:a.permissions,capabilities:a.capabilities,baseCapabilities:a.capabilities,baseScope:a.scope,scope:a.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,a.permissions[k]!=='NONE']))});
 await env.auth.createUser({uid:actor.uid,email:profile.email,displayName:profile.name,password:'Demo-only-2026!'});await db.doc('usuarios/'+actor.uid).set(profile);
 archive={schemaVersion:1,assignmentId:'visible-assignment',originalPath:'asignaciones/visible-assignment',generation:'visible-g-1',revision:1,state:'RECOVERABLE',deletedAt:new Date(Date.now()-86400000).toISOString(),snapshot:{cycle:'27-1',program:'SALUD',status:'EN_REVISION',revision:1,moodleId:'VISIBLE-L04',subjectName:'Copia ficticia L04',group:'27-1 SALUD 11 01',teacherName:canary},deletedByUid:actor.uid,deletedByName:profile.name,deletedReason:'Fixture exclusivo de esta ejecución'};
 await db.doc(path).set(archive);coordinator=C.createCopyCoordinator(db);
 recovery=createR04Service(db,{beforeReadRelease:async()=>{if(releaseHook){const h=releaseHook;releaseHook=null;h.entered.resolve();await h.release.promise;}}});
 const rulesResponse=await fetch(`http://127.0.0.1:${env.ports.fsPort}/emulator/v1/projects/${env.project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:await readFile(join(root,'firestore.rules'),'utf8')}]}})});assert.equal(rulesResponse.status,200);
 browser=await chromium.launch({channel:'msedge',headless:true});version=browser.version();
 context=await browser.newContext({viewport:{width:1500,height:1000},serviceWorkers:'block',acceptDownloads:false});await context.grantPermissions(['local-network-access'],{origin});await context.tracing.start({screenshots:true,snapshots:true});
 await context.route('**/*',async route=>{
  const q=route.request(),u=new URL(q.url());if(u.hostname!=='127.0.0.1'){blocked.push(u.origin);return route.abort();}
  if([env.ports.authPort,env.ports.fsPort,env.ports.wsPort].includes(+u.port))return route.continue();
  if(u.port==='57001'){
   const name=u.pathname.split('/').at(-1),r={name,at:new Date().toISOString()};requests.push(r);
   try{
    const token=q.headers().authorization?.replace(/^Bearer /,''),auth=token?await env.auth.verifyIdToken(token):null,b=q.postDataJSON()?.data??{};
    let result;
    if(name==='r04RecoveryList')result=await recovery.recoveryList(auth);
    else if(name==='r04RecoveryDetail')result=await recovery.recoveryDetail(auth,b);
    else if(name==='r04RecoveryAccess')result=await recovery.recoveryAccess(auth,b);
    else if(name==='cycleContext')result={cycles:[],operational:null};
    else if(name==='syncUserProfileByEmail')result={synced:false};
    else throw Error('UNRELATED_CALL_EXCLUDED');
    r.validatedAt=new Date().toISOString();mark('server-read-valid',{name});
    if(nextHold?.name===name){const h=nextHold;nextHold=null;h.result=result;h.entered.resolve();mark('response-held',{name});await h.release.promise;mark('old-response-released',{name});}
    await route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({result})});
   }catch(e){r.error=e.message;mark('server-read-rejected',{name,error:e.message});await route.fulfill({status:400,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({error:{status:String(e.code||'failed-precondition').toUpperCase().replaceAll('-','_'),message:e.message}})}).catch(()=>{});}
   return;
  }
  if(u.origin!==origin){blocked.push(u.origin);return route.abort();}
  let file=resolve(build,'.'+u.pathname),bytes;if(!file.startsWith(build))return route.abort();
  try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
  if(file.endsWith('.js'))bytes=Buffer.from(bytes.toString().replace('auth: 61099, firestore: 60080',`auth: ${env.ports.authPort}, firestore: ${env.ports.fsPort}`));
  return route.fulfill({status:200,contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'})[extname(file)]||'application/octet-stream',headers:{'Cache-Control':'no-store'},body:bytes});
 });
 page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(['error','warning'].includes(m.type()))mark('browser-console',{kind:m.type(),message:m.text().replace(/Bearer\s+\S+/g,'Bearer [REDACTED]')});});
 await page.goto(origin+'/bitacora/recuperacion');await page.getByLabel('Cuenta ficticia del emulador').selectOption(profile.email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();
 await expect(page.getByRole('table',{name:'Asignaciones eliminadas'})).toContainText('VISIBLE-L04');
 await page.getByRole('button',{name:'Ver detalle de asignación eliminada'}).click();await expect(modal()).toContainText(canary);mark('modal-content-visible');await shot('01-before-reservation');
 await page.evaluate(secret=>{window.__visibleTimeline=[];let previous='';setInterval(()=>{const host=document.querySelector('spai-assignment-recovery'),c=host?window.ng?.getComponent?.(host):undefined,m=document.querySelector('dialog.recovery-dialog[open]');const value={open:!!m,online:navigator.onLine,privateVisible:!!m&&m.innerText.includes(secret),owner:c?.viewOwner,selected:c?.selected?.()?.id,session:c?.session?.session?.()?.authUid};const key=JSON.stringify(value);if(key!==previous){previous=key;window.__visibleTimeline.push({at:new Date().toISOString(),...value});}},25);},canary);
 await check('L04-VIS-01',async()=>{
  const start=Date.now(),jobId=await reserve('visible');await expect(modal()).not.toContainText(canary,{timeout:9000});
  await expect(modal().getByRole('alert')).toContainText(/reserva|bloqueada/i);assert.equal(await modal().count(),1);mark('modal-invalidated-without-interaction',{elapsedMs:Date.now()-start});await shot('02-reservation-blocked');
  await cancel(jobId);await expect(modal()).not.toContainText(canary);return{jobId,automaticInvalidation:true,modalRemainedOpen:true};
 });
 if(!baseline){
 await check('L04-VIS-02',async()=>{
  await retry();const h=holdResponse('r04RecoveryDetail');await modal().getByRole('button',{name:'Cerrar',exact:true}).click();
  await page.getByRole('button',{name:'Ver detalle de asignación eliminada'}).click();await h.entered.promise;
  const jobId=await reserve('delayed');h.release.resolve();await expect(modal().getByRole('alert')).toContainText(/reserva|bloqueada/i);await expect(modal()).not.toContainText(canary);await shot('03-delayed-content-rejected');
  await cancel(jobId);return{jobId,heldResponseWasAuthorizedBeforeReservation:true,oldContentNotRendered:true};
 });
 await check('L04-VIS-03',async()=>{
  await retry();mark('fresh-detail-after-reservation');const old=await recovery.recoveryDetail(actor,{targetId:id});
  await db.doc(path).update({generation:'visible-g-2',revision:2});
  await assert.rejects(recovery.recoveryAccess(actor,{targetId:id,readAccess:old.readAccess}),/COPY_VIEW_CHANGED/);
  await expect(modal().getByRole('alert')).toContainText(/cambi[oó]|vigencia/i);await expect(modal()).not.toContainText(canary);await shot('04-generation-invalidated');
  await retry();const d=await recovery.recoveryDetail(actor,{targetId:id});assert.equal(d.record.generation,'visible-g-2');await recovery.recoveryAccess(actor,{targetId:id,readAccess:d.readAccess});
  mark('fresh-generation-validated');return{oldGenerationRejected:true,newGeneration:'visible-g-2',freshAuthorization:true};
 });
 await check('L04-VIS-04',async()=>{
  const h=holdResponse('r04RecoveryAccess');await h.entered.promise;mark('offline-during-revalidation');await context.setOffline(true);
  await expect(modal()).not.toContainText(canary);await expect(modal().getByRole('alert')).toContainText(/conexión|revalidar/i);await shot('05-offline-cleared');
  await context.setOffline(false);h.release.resolve();await expect(modal().getByRole('button',{name:'Reintentar consulta privada'})).toBeVisible();await expect(modal()).not.toContainText(canary);
  await retry();await shot('06-fresh-query-online');return{realBrowserOffline:true,lateAccessReplyDidNotResurrectContent:true,manualQueryRevalidated:true};
 });
 await check('L04-VIS-05',async()=>{
  const h=holdResponse('r04RecoveryAccess');await h.entered.promise;await expect(modal()).toContainText(canary);await shot('07-revalidating-within-confirmed-interval');
  await expect(modal().getByRole('alert')).toContainText(/revalidar/i,{timeout:8000});await expect(modal()).not.toContainText(canary);h.release.resolve();await expect(modal()).not.toContainText(canary);await retry();
  const binding=await recovery.recoveryDetail(actor,{targetId:id});await db.doc('usuarios/'+actor.uid).update({status:'Inactivo'});
  await assert.rejects(recovery.recoveryAccess(actor,{targetId:id,readAccess:binding.readAccess}));
  // A genuine authority change intentionally tears down the route. Unlike an
  // unchanged reconnect, it must not preserve the former private modal.
  await expect(modal()).toHaveCount(0);await expect(page.locator('body')).not.toContainText(canary);await shot('08-revoked-cleared');
  await db.doc('usuarios/'+actor.uid).update({status:'Activo'});await page.goto(origin+'/bitacora/recuperacion');
  await page.getByRole('button',{name:'Ver detalle de asignación eliminada'}).click();await expect(modal()).toContainText(canary);
  return{stalledReplyExpiry:true,revokedReaderCleared:true,genuineAuthorityChangeResetsRoute:true,positiveAfterRevalidation:true};
 });
 await check('L04-VIS-06',async()=>{
  const h={entered:deferred(),release:deferred()};releaseHook=h;const pending=recovery.recoveryDetail(actor,{targetId:id});await h.entered.promise;
  await db.doc(path).update({generation:'visible-g-3',revision:3});h.release.resolve();const delayed=await pending;
  await assert.rejects(recovery.recoveryAccess(actor,{targetId:id,readAccess:delayed.readAccess}),/COPY_VIEW_CHANGED/);
  const fresh=await recovery.recoveryDetail(actor,{targetId:id});await recovery.recoveryAccess(actor,{targetId:id,readAccess:fresh.readAccess});
  await assert.rejects(recovery.recoveryAccess(null,{targetId:id,readAccess:fresh.readAccess}),/Inicia sesión/);
  assert.equal(requests.filter(x=>['r04Command','r04Result'].includes(x.name)).length,0);
  return{generationDuringDeliveryRejected:true,unauthenticatedDenied:true,positiveWithFreshGeneration:true,academicCommandsFromBrowser:0};
 });
 }
}catch(e){fatal=e.stack;console.error(fatal);}finally{
 for(const h of held)h.release.resolve();releaseHook?.release.resolve();
 if(page){await shot('final').catch(()=>{});await writeFile(join(folder,'visible-timeline.json'),JSON.stringify(await page.evaluate(()=>window.__visibleTimeline??[]),null,2)).catch(()=>{});}await context?.tracing.stop({path:join(folder,'browser-trace.zip')}).catch(()=>{});await context?.close();await browser?.close();
 if(db)await writeFile(join(folder,'fixture-final.json'),JSON.stringify({archive:(await db.doc(path).get()).data(),jobs:(await db.collection('r04_copy_jobs').get()).docs.map(d=>d.data())},null,2)).catch(()=>{});
 if(app)await deleteApp(app);if(env){await writeFile(join(folder,'emulator.log'),env.log());await env.stop();}
 const sources=['functions/r04/service.js','functions/r04/copy-coordination.js','functions/index.js','src/app/app.component.ts','src/app/core/data/r04-recovery.service.ts','src/app/features/audit/pages/assignment-recovery-page.component.ts','src/app/features/audit/pages/assignment-recovery-page.component.html','src/app/features/audit/pages/assignment-recovery-page.component.css'];
 const sourceHashes=Object.fromEntries(await Promise.all(sources.map(async f=>[f,hash(await readFile(join(root,f)))])));
 const report={at:new Date().toISOString(),baseline,baseSha:'347097660b6d31d71a7c18807930e679a23751ad',snapshot:true,sourceHashes,sourceFingerprint:hash(JSON.stringify(sourceHashes)),build,buildEntrySha256:hash(await readFile(join(build,'main.js'))),browser:'Microsoft Edge '+version,headless:true,viewport:'1500x1000',results,sequence,requests,blocked,errors,fatal:fatal??null,
  transport:'Real Edge/Firebase Auth SDK, owned Auth/Firestore emulators and actual R04/coordinator handlers; callable HTTPS envelope fulfilled by Playwright, no deployed Functions runtime. Candidate files fulfilled in browser; no frontend listener.',live4225Contacted:false,realDeletion:false};
 await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({folder,results:results.map(({id,status})=>({id,status})),fatal:fatal??null}));if(fatal)process.exitCode=1;
}
