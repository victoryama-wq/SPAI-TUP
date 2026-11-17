// DCOPY-44 browser variant: the real private-cycle reader and copy fence,
// original verified synthetic artifact, disposable Auth/Firestore only.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,readdir} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {chromium,expect} from '@playwright/test';
import {startEnvironment,root} from '../rat04-03-ui/environment.mjs';
import {interpret} from '../c05-plan/wire.mjs';
const req=createRequire(resolve(root,'functions/package.json')),P=req('./security/policy'),C=req('./r04/copy-coordination');
const {createRetiredCycleQuery}=req('./r04/retired-cycle-query'),{loadRetiredArchive}=req('./r04/retired-cycle-artifact');
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const build=resolve(root,process.env.SPAI_CLOSURE_BUILD||'.local/copy-closure-build/browser'),origin='http://127.0.0.1:4225';
const custody=resolve(root,'.local/copy-closure/run-fAAreB/simulated-custody');
const [planSha]=await readdir(custody),artifact=join(custody,planSha,'copia.json');
const m=JSON.parse(await readFile(join(custody,planSha,'manifiesto.json'),'utf8')),copy=JSON.parse(await readFile(artifact,'utf8'));
const hash=b=>createHash('sha256').update(b).digest('hex'),originalHash=hash(await readFile(artifact));
await mkdir(join(root,'.local/retired-page-browser'),{recursive:true});const folder=await mkdtemp(join(root,'.local/retired-page-browser/run-'));
const results=[],sequence=[],calls=[],blocked=[],errors=[],holds=[];let env,app,db,browser,context,page,version,fatal,query,coordinator,nextHold;
const actor={uid:'demo-sistemas'},deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
const mark=(event,data={})=>sequence.push({event,at:new Date().toISOString(),...data});
const meta={id:m.cycle.id,code:m.cycle.code,jobId:'retired-page-completed-fixture',planSha,copySha:m.artifact.sha256,retiredAt:new Date(Date.now()-86400000).toISOString()};
let firstExpiry,copyId;
const privateView=()=>page.locator('spai-retired-cycle-query');
async function shot(name){await page.screenshot({path:join(folder,name+'.png'),fullPage:true});}
async function check(id,fn){try{results.push({id,status:'PASS_LOCAL',observed:await fn()});}
 catch(e){results.push({id,status:'FAIL',error:e.stack});await shot(id+'-failure').catch(()=>{});throw e;}
 finally{console.log(JSON.stringify(results.at(-1)));}}
async function prepare(name){const j={jobId:'fixture-page-'+name,manifestHash:C.hash(name),copyIds:[copyId]};await coordinator.prepare(actor,j);return j;}
async function reserve(j){await coordinator.reserve(actor,{...j,confirmed:true,reason:'Reserva ficticia para comprobar la página privada'});mark('reservation-committed',{jobId:j.jobId});}
async function cancel(j){await coordinator.cancelBeforeDispatch(actor,j.jobId);mark('reservation-cancelled-without-execution',{jobId:j.jobId});}
try{
 env=await startEnvironment(join(folder,'emulators'),{projectId:'demo-spai-tup'});process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+env.ports.fsPort;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:env.project},'private-page-'+randomUUID());db=getFirestore(app);
 const p={authUid:actor.uid,name:'Sistemas DEMO',email:'demo.sistemas@tecplayacar.edu.mx',role:'Sistemas',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2,status:'Activo',revision:1,scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
 const a=P.effective(p,null);Object.assign(p,{permissions:a.permissions,basePermissions:a.permissions,capabilities:a.capabilities,baseCapabilities:a.capabilities,baseScope:a.scope,scope:a.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,a.permissions[k]!=='NONE']))});
 await env.auth.createUser({uid:actor.uid,email:p.email,displayName:p.name,password:'Demo-only-2026!'});await db.doc('usuarios/'+actor.uid).set(p);
 await Promise.all([db.doc('ciclos_retirados/id_'+meta.id).set(meta),db.doc('ciclos_retirados/code_'+meta.code).set(meta),
  db.doc('r04_control/c05-laboratory-job-'+meta.jobId).set({jobId:meta.jobId,status:'COMPLETADO',cycle:m.cycle,planId:m.planId,planSha,copySha:m.artifact.sha256,total:2,cursor:3,finishedAt:meta.retiredAt}),
  ...copy.records.filter(r=>r.path.startsWith('recuperacion_asignaciones/')).map(r=>db.doc(r.path).set(interpret(r.fields)))]);
 coordinator=C.createCopyCoordinator(db,{custodyRoot:custody});copyId=(await coordinator.inventory(actor)).copies.find(c=>c.kind==='CYCLE_PACKAGE').copyId;
 query=createRetiredCycleQuery(db,{custodyRoot:custody,load:async(...args)=>{const data=await loadRetiredArchive(...args);if(nextHold){const h=nextHold;nextHold=null;h.entered.resolve();mark('artifact-read-ticket-in-flight');await h.release.promise;}return data;}});
 const rr=await fetch(`http://127.0.0.1:${env.ports.fsPort}/emulator/v1/projects/${env.project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:await readFile(join(root,'firestore.rules'),'utf8')}]}})});assert.equal(rr.status,200);
 browser=await chromium.launch({channel:'msedge',headless:true});version=browser.version();context=await browser.newContext({viewport:{width:1500,height:1050},serviceWorkers:'block',acceptDownloads:false});await context.grantPermissions(['local-network-access'],{origin});await context.tracing.start({screenshots:true,snapshots:true});
 await context.route('**/*',async route=>{try{
  const q=route.request(),u=new URL(q.url());if(u.hostname!=='127.0.0.1'){blocked.push(u.origin);return route.abort();}
  if([env.ports.authPort,env.ports.fsPort,env.ports.wsPort].includes(+u.port))return route.continue();
  if(u.port==='57001'){
   const name=u.pathname.split('/').at(-1),body=q.postDataJSON()?.data??{},entry={name,action:body.action,at:new Date().toISOString()};calls.push(entry);
   try{const token=q.headers().authorization?.replace(/^Bearer /,''),auth=await env.auth.verifyIdToken(token);let result;
    if(name==='rat04RetiredCycleQuery'){result=await query(auth,body);entry.result='authorized';entry.rows=result.rows?.length;entry.expiresAt=result.expiresAt;mark('server-response',{action:body.action,rows:entry.rows});}
    else if(name==='r04RecoveryList')result={records:[]};else if(name==='cycleContext')result={cycles:[],operational:null};else if(name==='syncUserProfileByEmail')result={synced:false};else throw Error('UNRELATED_CALL_EXCLUDED');
    return route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({result})});
   }catch(e){entry.error=e.message;mark('server-read-rejected',{action:body.action,error:e.message});return route.fulfill({status:400,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({error:{status:String(e.code||'failed-precondition').toUpperCase().replaceAll('-','_'),message:e.message}})});}
  }
  if(u.origin!==origin){blocked.push(u.origin);return route.abort();}
  let file=resolve(build,'.'+u.pathname),bytes;if(!file.startsWith(build))return route.abort();
  try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
  if(file.endsWith('.js'))bytes=Buffer.from(bytes.toString().replace('auth: 61099, firestore: 60080',`auth: ${env.ports.authPort}, firestore: ${env.ports.fsPort}`));
  return route.fulfill({status:200,contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'})[extname(file)]||'application/octet-stream',headers:{'Cache-Control':'no-store'},body:bytes});
 }catch(e){errors.push('Harness route: '+e.message);await route.abort().catch(()=>{});}});
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/bitacora/recuperacion?seccion=ciclos');await page.getByLabel('Cuenta ficticia del emulador').selectOption(p.email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();await expect(privateView().getByRole('button',{name:'Abrir consulta privada',exact:true})).toBeVisible();
 await check('CLOSE-UI-44-VISIBLE',async()=>{
  const j=await prepare('visible');await privateView().getByRole('button',{name:'Abrir consulta privada',exact:true}).click();await expect(privateView().getByRole('table')).toBeVisible();firstExpiry=(await db.doc('consultas_ciclos_retirados/'+meta.id).get()).data().expiresAt;await shot('01-authorized-cycle-content');
  const start=performance.now();await reserve(j);await expect(privateView().getByRole('table')).toHaveCount(0,{timeout:8000});const clearedWithinMs=Math.round(performance.now()-start);mark('visible-content-cleared',{clearedWithinMs});await expect(privateView().getByRole('alert')).toBeVisible();await shot('01-reservation-clears-page');
  const text=await privateView().getByRole('alert').innerText();assert.match(text,/consulta bloqueada.*reserva vigente/i);assert.doesNotMatch(text,/no contiene registros|COPY_ACCESS_CLOSED/i);
  await cancel(j);await privateView().getByRole('button',{name:'Reintentar consulta privada',exact:true}).click();await expect(privateView().getByRole('table')).toBeVisible();assert.equal((await db.doc('consultas_ciclos_retirados/'+meta.id).get()).data().expiresAt,firstExpiry);
  return{clearedWithinMs,message:text,sameExpiration:firstExpiry,artifactSha256:originalHash};
 });
 await check('CLOSE-UI-44-INFLIGHT',async()=>{
  const j=await prepare('inflight'),h={entered:deferred(),release:deferred()};holds.push(h);nextHold=h;
  await privateView().getByRole('button',{name:'Asignaciones',exact:true}).click();await h.entered.promise;await reserve(j);
  await assert.rejects(coordinator.validateStep(actor,j.jobId),/COPY_READERS_NOT_DRAINED/);mark('simulated-dispatch-denied-valid-ticket');
  await expect(privateView().getByRole('table')).toHaveCount(0);h.release.resolve();await expect(privateView().getByRole('alert')).toBeVisible();await expect(privateView().getByRole('table')).toHaveCount(0);await shot('02-late-page-rejected');
  assert.ok(calls.some(c=>c.action==='page'&&c.error==='COPY_ACCESS_CLOSED'));
  assert.equal((await coordinator.validateStep(actor,j.jobId)).readyForSimulatedStep,true);await cancel(j);
  await privateView().getByRole('button',{name:'Reintentar consulta privada',exact:true}).click();await expect(privateView().getByRole('table')).toBeVisible();assert.equal((await db.doc('consultas_ciclos_retirados/'+meta.id).get()).data().expiresAt,firstExpiry);
  assert.equal(hash(await readFile(artifact)),originalHash);await shot('02-revalidated-no-extension');
  return{oldPageDelivered:false,dispatchWaitedForTicket:true,recoveredOnlyAfterNewAuthorizedRead:true,sameExpiration:firstExpiry,noExecutionOrDestruction:true};
 });
}catch(e){fatal=e.stack;console.error(fatal);}finally{
 for(const h of holds)h.release.resolve();if(context)await context.tracing.stop({path:join(folder,'trace.zip')}).catch(()=>{});await browser?.close();if(app)await deleteApp(app);if(env){await writeFile(join(folder,'emulator.log'),env.log());await env.stop();}
 const report={at:new Date().toISOString(),browser:'Edge '+version,build,mainSha256:hash(await readFile(join(build,'main.js'))),artifact:{source:artifact,sha256:originalHash,unchanged:hash(await readFile(artifact))===originalHash},results,sequence,calls,blocked,errors,fatal:fatal??null,live4225Contacted:false,newFrontendPort:false,realDestruction:false,limitation:'Only new private-cycle page/fence interaction. No BFCache, no real provider, no re-execution of retirement or accepted human journey.'};await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({folder,results:results.map(({id,status})=>({id,status})),fatal:fatal??null}));if(fatal)process.exitCode=1;
}
