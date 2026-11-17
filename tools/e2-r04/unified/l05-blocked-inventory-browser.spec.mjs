// One new UI-to-L05-entry check. The 4225 origin is intercepted from disk.
// Only owned disposable emulators and fictional records; no real demo socket.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
import {initializeControl} from '../rat04-03-integration/service.mjs';
import {spaiCopySession} from './copy-session.mjs';
import {createCoordinatedCopyService} from './l05-coordinated-entry.mjs';
const root=resolve(import.meta.dirname,'../../..'), original=resolve(root,'../../SPAI-TUP-R04-COPY-COORDINATION');
const {startEnvironment}=await import(pathToFileURL(join(original,'tools/e2-r04/rat04-03-ui/environment.mjs')));
const installed=createRequire(join(original,'package.json')),{chromium,expect}=installed('@playwright/test');
const require=createRequire(join(root,'functions/package.json'));
const runtimeRequire=createRequire('C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime/functions/package.json');
const {initializeApp,deleteApp}=runtimeRequire('firebase-admin/app'),{getFirestore}=runtimeRequire('firebase-admin/firestore');
const P=require('./security/policy');
const parent=join(root,'.local/l05-blocked-browser');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));
const run='fixture-ui-'+randomUUID(),scenario='fixture-review',uid='demo-sistemas',origin='http://127.0.0.1:4225';
const calls=[],blocked=[],errors=[];let env,app,db,service,browser,page,fatal,version,observed;
try{
 env=await startEnvironment(join(folder,'emulators'),{projectId:'demo-spai-tup'});
 assert.notEqual(env.ports.fsPort,60080);assert.notEqual(env.ports.authPort,61099);
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+env.ports.fsPort;process.env.SPAI_LOCAL_MODE='true';
 app=initializeApp({projectId:'demo-spai-tup'},'l05-browser-'+randomUUID());db=getFirestore(app);
 const profile={authUid:uid,name:'Sistemas ficticio',email:'demo.sistemas@tecplayacar.edu.mx',role:'Sistemas',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2,status:'Activo',revision:1,assignedPrograms:['*'],scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
 const effective=P.effective(profile,null);Object.assign(profile,{permissions:effective.permissions,basePermissions:effective.permissions,capabilities:effective.capabilities,baseCapabilities:effective.capabilities,baseScope:effective.scope,scope:effective.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,effective.permissions[k]!=='NONE']))});
 await env.auth.createUser({uid,email:profile.email,displayName:profile.name,password:'Demo-only-2026!'});await db.doc('usuarios/'+uid).set(profile);
 const archive={schemaVersion:1,assignmentId:'fixture-ui-assignment',originalPath:'asignaciones/fixture-ui-assignment',generation:'fixture-ui-gen',revision:1,state:'RECOVERABLE',snapshot:{cycle:'27-1',program:'ADM',status:'EN_REVISION',revision:1,moodleId:'FIXTURE-UI'},deletedByUid:uid,deletedByName:profile.name,deletedReason:'Sólo fixture aislado sin fecha'};
 const archiveRef=db.doc('recuperacion_asignaciones/fixture-ui-archive');await archiveRef.set(archive);
 const rules=await readFile(join(root,'firestore.rules'),'utf8');const rr=await fetch(`http://127.0.0.1:${env.ports.fsPort}/emulator/v1/projects/${env.project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});assert.equal(rr.status,200);
 initializeControl(run,scenario);const custody=join(folder,'fixture-custody');await mkdir(custody);
 service=await createCoordinatedCopyService({db,env:spaiCopySession(env.auth,id=>env.get('usuarios/'+id)),run,scenario,custodyRoot:custody});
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
   const c={path:u.pathname.slice(4),method:q.method()};calls.push(c);
   if(c.path==='/jobs'&&c.method==='GET')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{jobId:'fixture-previo',state:'COMPLETADO_VERIFICADO_SIMULADO',actor:'Sistemas ficticio',progress:1,total:1}])});
   try{const token=q.headers().authorization?.replace(/^Bearer /,''),data=await service.call(token,q.method(),c.path,q.postData()?q.postDataJSON():{});
    return route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify(data)});
   }catch(e){c.error=e.message;return route.fulfill({status:e.status||409,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({code:e.message})});}
  }
  const build=join(root,'dist/spai-unified/browser');let file=resolve(build,'.'+u.pathname);if(!file.startsWith(build))return route.abort();let bytes;
  try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
  if(file.endsWith('.js'))bytes=Buffer.from(bytes.toString().replace('auth: 61099, firestore: 60080',`auth: ${env.ports.authPort}, firestore: ${env.ports.fsPort}`));
  const type={'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'}[extname(file)]||'application/octet-stream';
  return route.fulfill({status:200,contentType:type,headers:{'Cache-Control':'no-store'},body:bytes});
 });
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/bitacora/recuperacion?seccion=copias');await page.getByLabel('Cuenta ficticia del emulador').selectOption(profile.email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Control de copias',exact:true})).toBeVisible();
 await expect(page.getByText('Hay copias dentro de un ciclo que no tienen datos suficientes', {exact:false})).toBeVisible();
 await expect(page.getByRole('button',{name:'Preparar selección',exact:true})).toBeDisabled();
 await expect(page.getByText('fixture-previo')).toBeVisible();
 assert.ok(calls.some(c=>c.path==='/catalog'&&c.method==='GET'));assert.equal(calls.filter(c=>c.method!=='GET').length,0);
 assert.deepEqual((await archiveRef.get()).data(),archive);assert.equal(errors.length,0);await page.screenshot({path:join(folder,'bloqueo-explicito.png'),fullPage:true});
 observed={status:'PASS_BLOCKED_INVENTORY_UI',catalogRead:true,nonGetCommands:0,sourceIntact:true,selectionDisabled:true,priorJobVisible:true};
}catch(e){fatal=e.stack;process.exitCode=1;if(page)await page.screenshot({path:join(folder,'fallo.png'),fullPage:true}).catch(()=>{});}
finally{await browser?.close();service?.close();if(app)await deleteApp(app);if(env){await writeFile(join(folder,'emulator.log'),env.log());await env.stop();}}
const sha=b=>createHash('sha256').update(b).digest('hex');
const result={at:new Date().toISOString(),executor:'Codex',browser:'Edge '+version,observed,failure:fatal??null,calls,blocked,errors,
 source:{entry:sha(await readFile(join(root,'tools/e2-r04/unified/l05-coordinated-entry.mjs'))),buildMain:sha(await readFile(join(root,'dist/spai-unified/browser/main.js')))},
 scope:'Navegador real; origen 4225 interceptado desde disco; Auth/Firestore propios; Functions ajenas sustituidas por respuestas controladas; sin listener de demo.',demo4225Accessed:false,realDestruction:false,humanAcceptance:false};
await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({folder,observed,failure:fatal??null,demo4225Accessed:false},null,2));
