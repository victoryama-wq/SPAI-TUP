// Directed presentation check of real persisted responses from targeted-copy-closure.
// This is NOT another execution of the job, nor an authorization/end-to-end test.
// No frontend listener: all 4225 requests are fulfilled in this disposable browser.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {chromium,expect} from '@playwright/test';
import {startEnvironment,root} from '../rat04-03-ui/environment.mjs';
const req=createRequire(resolve(root,'functions/package.json')),P=req('./security/policy');
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const source=resolve(root,process.env.SPAI_CLOSURE_RESPONSES||'.local/copy-closure/run-fAAreB');
const build=resolve(root,process.env.SPAI_CLOSURE_BUILD||'.local/visible-copy-build/browser');
const origin='http://127.0.0.1:4225',hash=b=>createHash('sha256').update(b).digest('hex');
const bodies={partial:await readFile(join(source,'intermediate.json')),final:await readFile(join(source,'final.json'))};
const snapshots=Object.fromEntries(Object.entries(bodies).map(([k,v])=>{const parsed=JSON.parse(v);return[k,parsed.detail??parsed];}));
await mkdir(join(root,'.local/copy-closure-browser'),{recursive:true});
const folder=await mkdtemp(join(root,'.local/copy-closure-browser/run-'));
const calls=[],blocked=[],errors=[],results=[];let env,app,db,browser,context,page,fatal,version,phase='partial';
const summary=d=>({jobId:d.id,state:d.state,actor:d.actor.name,progress:Object.values(d.steps).filter(s=>s.state==='DESTRUIDA_VERIFICADA_SIMULADA').length,total:Object.keys(d.steps).length,pendingEvidence:Object.values(d.steps).some(s=>['DESPACHADA','RESULTADO_INCIERTO','DESTRUCCION_REPORTADA','INTENCION_DURABLE'].includes(s.state)),block:null});
async function shot(name){await page.screenshot({path:join(folder,name+'.png'),fullPage:true});}
async function check(id,fn){try{results.push({id,status:'PASS_PRESENTATION_LOCAL',observed:await fn()});}
 catch(e){results.push({id,status:'FAIL',error:e.stack});await shot(id+'-failure').catch(()=>{});await writeFile(join(folder,id+'-failure.txt'),await page.locator('body').innerText()).catch(()=>{});throw e;}
 finally{console.log(JSON.stringify(results.at(-1)));}}
try{
 env=await startEnvironment(join(folder,'emulators'),{projectId:'demo-spai-tup'});
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+env.ports.fsPort;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:env.project},'closure-ui-'+randomUUID());db=getFirestore(app);
 const p={authUid:'demo-sistemas',name:'Sistemas DEMO',email:'demo.sistemas@tecplayacar.edu.mx',baseRole:'ADMIN_GENERAL',role:'Sistemas',permissionSchemaVersion:2,status:'Activo',revision:1,scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
 const a=P.effective(p,null);Object.assign(p,{permissions:a.permissions,basePermissions:a.permissions,capabilities:a.capabilities,baseCapabilities:a.capabilities,baseScope:a.scope,scope:a.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,a.permissions[k]!=='NONE']))});
 await env.auth.createUser({uid:p.authUid,email:p.email,displayName:p.name,password:'Demo-only-2026!'});await db.doc('usuarios/'+p.authUid).set(p);
 const rr=await fetch(`http://127.0.0.1:${env.ports.fsPort}/emulator/v1/projects/${env.project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:await readFile(join(root,'firestore.rules'),'utf8')}]}})});assert.equal(rr.status,200);
 browser=await chromium.launch({channel:'msedge',headless:true});version=browser.version();
 context=await browser.newContext({viewport:{width:1500,height:1050},serviceWorkers:'block',acceptDownloads:false});await context.grantPermissions(['local-network-access'],{origin});await context.tracing.start({screenshots:true,snapshots:true});
 await context.route('**/*',async route=>{try{
  const q=route.request(),u=new URL(q.url());if(u.hostname!=='127.0.0.1'){blocked.push(u.origin);return route.abort();}
  if([env.ports.authPort,env.ports.fsPort,env.ports.wsPort].includes(+u.port))return route.continue();
  if(u.port==='57001'){
   const name=u.pathname.split('/').at(-1);if(!['r04RecoveryList','cycleContext','syncUserProfileByEmail'].includes(name))return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{status:'FAILED_PRECONDITION',message:'Unrelated panel excluded'}})});
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:name==='r04RecoveryList'?{records:[]}:name==='cycleContext'?{cycles:[],operational:null}:{synced:false}})});
  }
  if(u.origin!==origin){blocked.push(u.origin);return route.abort();}
  if(u.pathname.startsWith('/api/')){
   const entry={path:u.pathname.slice(4),method:q.method(),phase};calls.push(entry);
   if(q.method()!=='GET')return route.fulfill({status:405,contentType:'application/json',body:JSON.stringify({code:'PRESENTATION_READ_ONLY'})});
   const token=q.headers().authorization?.replace(/^Bearer /,'');await env.auth.verifyIdToken(token);
   const d=snapshots[phase],data=entry.path==='/session'?{id:p.authUid,name:p.name,role:'ADMIN_GENERAL'}:entry.path==='/jobs'?[summary(d)]:['/plans','/catalog'].includes(entry.path)?[]:entry.path===`/jobs/${d.id}/detail`?d:null;
   return route.fulfill({status:data===null?404:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify(data)});
  }
  let file=resolve(build,'.'+u.pathname),bytes;if(!file.startsWith(build))return route.abort();
  try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
  if(file.endsWith('.js'))bytes=Buffer.from(bytes.toString().replace('auth: 61099, firestore: 60080',`auth: ${env.ports.authPort}, firestore: ${env.ports.fsPort}`));
  return route.fulfill({status:200,contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'})[extname(file)]||'application/octet-stream',headers:{'Cache-Control':'no-store'},body:bytes});
  }catch(e){errors.push('Harness route: '+e.message);await route.abort().catch(()=>{});}
 });
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/bitacora/recuperacion?seccion=copias');await page.getByLabel('Cuenta ficticia del emulador').selectOption(p.email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();await expect(page.getByRole('heading',{name:'Control de copias',exact:true})).toBeVisible();
 await check('CLOSE-UI-35-PARTIAL',async()=>{
  await expect(page.locator('.copy-control table')).toContainText('1 / 2 copias verificadas');await expect(page.locator('.copy-control .status')).not.toContainText('Completado');
  await page.getByRole('button',{name:'Ver detalle',exact:true}).click();const d=page.getByRole('dialog');await expect(d).toContainText('version-one');await expect(d).toContainText('Pendiente');await expect(d).not.toContainText('Constancia SIMULADA');await shot('01-partial-no-receipt');await d.locator('footer').getByRole('button',{name:'Cerrar',exact:true}).click();
  return {sameJob:snapshots.partial.id,partial:'1/2',noReceipt:true,backendResponseSha256:hash(bodies.partial)};
 });
 await check('CLOSE-UI-35-FINAL',async()=>{
  phase='final';await page.getByRole('button',{name:'Actualizar listado',exact:true}).click();await expect(page.locator('.copy-control table')).toContainText('2 / 2 copias verificadas');await page.getByRole('button',{name:'Ver detalle',exact:true}).click();
  const d=page.getByRole('dialog');await expect(d).toContainText('Constancia SIMULADA');await shot('02-final-observed');
  const preserved=d.locator('.copy-preservation');if(await preserved.count())await preserved.locator('summary').click();
  for(const id of snapshots.final.receipt.otherKnownCopyIds)await expect(d).toContainText(id);
  await expect(d).toContainText('No acredita la destrucción de todo el contenido');await shot('02-final-preserved');
  assert.equal(calls.filter(c=>c.method!=='GET').length,0);
  return {sameJob:snapshots.final.id,selectedVerified:2,preservedAndRemainingVisible:snapshots.final.receipt.otherKnownCopyIds,mutationRequests:0,backendResponseSha256:hash(bodies.final)};
 });
}catch(e){fatal=e.stack;console.error(fatal);}finally{
 if(context)await context.tracing.stop({path:join(folder,'trace.zip')}).catch(()=>{});await browser?.close();if(app)await deleteApp(app);if(env){await writeFile(join(folder,'emulator.log'),env.log());await env.stop();}
 const report={at:new Date().toISOString(),browser:'Edge '+version,source,sourceHashes:Object.fromEntries(Object.entries(bodies).map(([k,b])=>[k,hash(b)])),build,mainSha256:hash(await readFile(join(build,'main.js'))),results,calls,blocked,errors,fatal:fatal??null,live4225Contacted:false,newFrontendPort:false,realDestruction:false,limitation:'Browser presentation of captured real server responses. Read-only fixture adapter; does not prove backend authorization or re-execute mutations. Backend evidence is separate.'};
 await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({folder,results:results.map(({id,status})=>({id,status})),fatal:fatal??null}));if(fatal)process.exitCode=1;
}
