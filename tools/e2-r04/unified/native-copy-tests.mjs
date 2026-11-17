// Directed native-integration checks. No UI listener; 4225 requests are fulfilled
// from disk. All Auth/Firestore and persistent jobs below are isolated fixtures.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {chromium,expect} from '@playwright/test';
import {startEnvironment,root} from '../rat04-03-ui/environment.mjs';
import {initializeControl,createService} from '../rat04-03-integration/service.mjs';
import {spaiCopySession} from './copy-session.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';

const require=createRequire(resolve(root,'functions/package.json')),P=require('./security/policy');
const build=resolve(root,'.local/native-copy-build-20261111/browser'),origin='http://127.0.0.1:4225';
await mkdir(join(root,'.local/native-copy-tests'),{recursive:true});
const folder=await mkdtemp(join(root,'.local/native-copy-tests/run-'));
const run='fixture-native-'+randomUUID(),scenario='fixture-native';
const pointerFile=join(root,'.local/unified-working/current.json'),pointerBefore=await readFile(pointerFile);
const results=[],calls=[],blocked=[],consoleErrors=[];let env,browser,context,page,service,version;
let loseResponse=false,failRefresh=false;const hash=b=>createHash('sha256').update(b).digest('hex');
const profiles={};
const profile=(uid,name,email,role='ADMIN_GENERAL')=>{const p={authUid:uid,name,email,role:'Sistemas',baseRole:role,permissionSchemaVersion:2,status:'Activo',revision:1,assignedPrograms:['*'],scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
  const a=P.effective(p,null);return {...p,permissions:a.permissions,basePermissions:a.permissions,capabilities:a.capabilities,baseCapabilities:a.capabilities,baseScope:a.scope,scope:a.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,a.permissions[k]!=='NONE']))};};
async function check(id,fn){try{const evidence=await fn();results.push({id,status:'PASS_LOCAL_SIMULADO',evidence});}catch(e){results.push({id,status:'FAIL',error:e.stack});if(page){await page.screenshot({path:join(folder,id+'-failure.png'),fullPage:true}).catch(()=>{});await writeFile(join(folder,id+'-failure.txt'),await page.locator('body').innerText()).catch(()=>{});}throw e;}finally{console.log(JSON.stringify(results.at(-1)));}}
async function screenshot(name){await page.screenshot({path:join(folder,name+'.png'),fullPage:true});}
function snapshot(){const s=service.lab.store.read();return {jobs:s.jobs,requests:s.integration.requests,trace:s.integration.trace,objects:service.lab.store.db.prepare('SELECT * FROM objects').all()};}
const job=()=>Object.values(service.lab.store.read().jobs)[0];
const writes=()=>calls.filter(c=>c.method==='POST');
async function nativeConfirm(name){await page.getByLabel('MOTIVO O EVIDENCIA DEL PASO').fill('Prueba aislada: confirmar el paso indicado');await page.getByRole('checkbox',{name:/Confirmo la acción/}).check();await page.getByRole('dialog').getByRole('button',{name,exact:true}).click();}
try {
  env=await startEnvironment(join(folder,'emulators'),{projectId:'demo-spai-tup'});
  profiles['demo-sistemas']=profile('demo-sistemas','Sistemas DEMO','demo.sistemas@tecplayacar.edu.mx');
  profiles['demo-auxiliar']=profile('demo-auxiliar','Sistemas 2 DEMO','demo.auxiliar@tecplayacar.edu.mx');
  profiles['demo-coord-a']=profile('demo-coord-a','Coordinación A DEMO','demo.coordinacion.a@tecplayacar.edu.mx','COORDINACION_ACADEMICA');
  for(const [uid,p] of Object.entries(profiles)){await env.auth.createUser({uid,email:p.email,displayName:p.name,password:'Demo-only-2026!'});await env.put('usuarios/'+uid,p);}
  // Actual current SPAI Rules for the native profile/audit reads. No policy weakened.
  const rules=await readFile(join(root,'firestore.rules'),'utf8');
  const rr=await fetch(`http://127.0.0.1:${env.ports.fsPort}/emulator/v1/projects/${env.project}:securityRules`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});assert.equal(rr.status,200);
  initializeControl(run,scenario);service=await createService(spaiCopySession(env.auth,uid=>env.get('usuarios/'+uid)),{run,scenario});
  browser=await chromium.launch({channel:'msedge',headless:true});version=browser.version();
  context=await browser.newContext({viewport:{width:1600,height:1050},serviceWorkers:'block',acceptDownloads:false});await context.grantPermissions(['local-network-access'],{origin});
  await context.route('**/*',async route=>{
    const q=route.request(),u=new URL(q.url());
    if(u.hostname!=='127.0.0.1'){blocked.push(u.origin);return route.abort();}
    if([env.ports.authPort,env.ports.fsPort,env.ports.wsPort].includes(+u.port))return route.continue();
    if(u.port==='57001'){
      // Unchanged unrelated read-only panels are stand-ins, not test claims.
      const name=u.pathname.split('/').at(-1),data=q.postDataJSON()?.data;
      const allowed=['r04RecoveryList','cycleContext','syncUserProfileByEmail'];
      if(!allowed.includes(name)){calls.push({unrelated:name,action:data?.action});return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{status:'FAILED_PRECONDITION',message:'Unrelated module excluded from native-copy test'}})});}
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:name==='r04RecoveryList'?{records:[]}:name==='cycleContext'?{cycles:[],operational:null}: {synced:false}})});
    }
    if(u.origin!==origin){blocked.push(u.origin);return route.abort();}
    if(u.pathname.startsWith('/api/')){
      const call={path:u.pathname.slice(4),method:q.method()};calls.push(call);
      if(failRefresh&&call.path==='/jobs'&&call.method==='GET'){failRefresh=false;call.injected='read-response-lost';return route.abort();}
      try{const token=q.headers().authorization?.replace(/^Bearer /,'');const data=await service.call(token,q.method(),call.path,q.postData()?q.postDataJSON():{});call.state=data.state;
        if(loseResponse&&call.path.endsWith('/execute')){loseResponse=false;call.injected='command-response-lost-after-server-result';return route.abort();}
        if(call.path.endsWith('/verify')&&call.method==='POST')failRefresh=true;
        return route.fulfill({status:200,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify(data)});
      }catch(e){call.error=e.message;return route.fulfill({status:e.status||409,contentType:'application/json',headers:{'Cache-Control':'no-store'},body:JSON.stringify({code:e.message})});}
    }
    let file=resolve(build,'.'+u.pathname);if(!file.startsWith(build))return route.abort();
    let bytes;try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
    if(file.endsWith('.js')){let js=bytes.toString();js=js.replace('auth: 61099, firestore: 60080',`auth: ${env.ports.authPort}, firestore: ${env.ports.fsPort}`);bytes=Buffer.from(js);}
    const type={'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'}[extname(file)]||'application/octet-stream';
    return route.fulfill({status:200,contentType:type,headers:{'Cache-Control':'no-store'},body:bytes});
  });
  page=await context.newPage();page.setDefaultTimeout(18000);page.on('pageerror',e=>consoleErrors.push(e.message));page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
  await check('NATIVE-01-SESION-Y-CANCELAR',async()=>{
    await page.goto(origin+'/bitacora/recuperacion?seccion=copias');await page.getByLabel('Cuenta ficticia del emulador').selectOption(profiles['demo-sistemas'].email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();await expect(page.locator('nav')).toBeVisible({timeout:18000});
    await page.goto(origin+'/bitacora/recuperacion/ensayo');await expect(page).toHaveURL(/seccion=copias/);await expect(page.getByRole('heading',{name:'Control de copias',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Preparar selección',exact:true})).toBeEnabled();await expect(page.locator('iframe')).toHaveCount(0);await expect(page.getByRole('heading',{name:/Bit[aá]cora del sistema/})).toBeVisible();
    await page.getByRole('button',{name:'Preparar selección',exact:true}).click();await expect(page.locator('dialog input[type=checkbox]:checked')).toHaveCount(0);await page.getByRole('button',{name:'Cancelar',exact:true}).click();assert.equal(writes().length,0);await screenshot('01-native-shell');return {singleSpaiSession:true,iframe:false,cancelWrites:0};
  });
  await check('NATIVE-02-SELECCION-AUTORIZACION',async()=>{
    await page.getByRole('button',{name:'Preparar selección',exact:true}).click();await page.locator('dialog .copy-option').filter({hasText:'Paquete de ciclo ficticio'}).getByRole('checkbox').check();
    await page.locator('dialog').getByRole('button',{name:'Preparar selección',exact:true}).click();await expect(page.getByRole('heading',{name:'Autorizar trabajo simulado'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Autorizar simulación',exact:true})).toBeDisabled();await expect(page.getByRole('checkbox',{name:/Confirmo la acción/})).not.toBeChecked();
    await nativeConfirm('Autorizar simulación');await expect(page.locator('.copy-control .status')).toHaveText('Autorizado');assert.equal(Object.keys(snapshot().jobs).length,1);assert.equal(job().actor.id,'demo-sistemas');await screenshot('02-authorized');return {id:job().id,actor:job().actor,confirmationRequired:true};
  });
  await check('NATIVE-03-RESPUESTA-PERDIDA-Y-RECARGA',async()=>{
    loseResponse=true;await page.getByRole('button',{name:'Ejecutar simulación',exact:true}).click();await nativeConfirm('Confirmar simulación');
    await expect.poll(()=>calls.some(c=>c.injected==='command-response-lost-after-server-result')).toBe(true);
    await expect(page.getByRole('button',{name:'Consultar recibo',exact:true})).toBeEnabled();const after=snapshot(),postCount=writes().length,id=job().id;
    await page.reload();await expect(page.getByRole('button',{name:'Consultar recibo',exact:true})).toBeEnabled();assert.equal(writes().length,postCount);assert.deepEqual(snapshot().objects,after.objects);assert.equal(job().id,id);
    await page.getByRole('button',{name:'Consultar recibo',exact:true}).click();await expect(page.getByRole('button',{name:'Consultar recibo',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Verificar evidencia',exact:true})).toBeVisible();assert.equal(snapshot().objects.reduce((n,o)=>n+o.effects,0),1);await screenshot('03-pending-verification');return {sameJob:id,reloadCommands:0,effects:1};
  });
  await check('NATIVE-04-VERIFICAR-Y-FALLO-REFRESCO',async()=>{
    await page.getByRole('button',{name:'Verificar evidencia',exact:true}).click();await nativeConfirm('Verificar evidencia');
    await expect(page.locator('.copy-control .notice')).toContainText('Resultado confirmado');await expect(page.getByRole('button',{name:'Reintentar consulta',exact:true})).toBeVisible();
    const count=writes().length;await page.getByRole('button',{name:'Reintentar consulta',exact:true}).click();await expect(page.locator('.copy-control .status')).toHaveText('Completado y verificado · Simulado');assert.equal(writes().length,count);assert.equal(job().receipt.label,'SIMULADA');
    await page.getByRole('button',{name:'Ver detalle',exact:true}).click();await expect(page.getByRole('dialog',{name:'Detalle del trabajo'})).toContainText('Prueba aislada: confirmar el paso indicado');await screenshot('04-detail');await page.getByRole('dialog',{name:'Detalle del trabajo'}).locator('footer').getByRole('button',{name:'Cerrar',exact:true}).click();await screenshot('04-completed');return {sameJob:job().id,verified:1,refreshOnly:true};
  });
  await check('NATIVE-05-COPIAS-Y-AUTORIZACION-VIGENTE',async()=>{
    const login=async uid=>{const r=await fetch(`http://127.0.0.1:${env.ports.authPort}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:profiles[uid].email,password:'Demo-only-2026!',returnSecureToken:true})});return (await r.json()).idToken;};
    const ag=await login('demo-sistemas'),ag2=await login('demo-auxiliar'),coord=await login('demo-coord-a');
    assert.equal((await service.call(ag2,'GET','/jobs'))[0].jobId,job().id);await assert.rejects(service.call(coord,'GET','/catalog'),/SYSTEMS_REQUIRED/);await assert.rejects(service.call('','GET','/jobs'),/AUTH_REQUIRED/);
    const catalog=await service.call(ag,'GET','/catalog');assert.equal(catalog.find(c=>c.id==='P').selectable,false);assert.equal(catalog.find(c=>c.id==='I').available,true);
    await assert.rejects(service.call(ag,'POST','/prepare',{operationId:'fixture:absent-copy',copyIds:['P']}),/COPY_NOT_AVAILABLE/);
    await page.getByRole('button',{name:'Ver detalle',exact:true}).click();await expect(page.getByRole('dialog',{name:'Detalle del trabajo'})).toContainText(job().id);
    await env.put('usuarios/demo-sistemas',{...profiles['demo-sistemas'],status:'Inactivo',revision:2});await expect(page.locator('dialog[open]')).toHaveCount(0);await assert.rejects(service.call(ag,'GET','/jobs'),/SYSTEMS_REQUIRED/);assert.equal(job().receipt.label,'SIMULADA');
    return {systems2Allowed:true,coordinatorDenied:true,anonymousDenied:true,revocationClearsDetail:true,individualPreserved:true};
  });
}catch(e){console.error(e.stack);}finally{
  if(page)await screenshot('final').catch(()=>{});await browser?.close();service?.close();if(env)await env.stop();
  assert.deepEqual(await readFile(pointerFile),pointerBefore);const identity=sourceVersion(root);
  const report={at:new Date().toISOString(),source:identity,browser:'Edge '+version,run,scenario,build,results,calls,blocked,consoleErrors,
    isolation:'No UI listener. 4225 served from disk in disposable browser context; only emulator ports in the environment bundle redirected. Unchanged unrelated Functions are read-only stand-ins.',
    live4225Contacted:false,acceptedPointerHash:hash(pointerBefore),realDestruction:false};
  await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({folder,results:results.map(({id,status})=>({id,status})),blocked,consoleErrors}));
  if(results.length!==5||results.some(r=>r.status==='FAIL'))process.exitCode=1;
}
