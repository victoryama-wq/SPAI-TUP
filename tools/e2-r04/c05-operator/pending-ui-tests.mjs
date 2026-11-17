// Only the two NEW L03 interactions. No existing suite or accepted demo is run.
// The browser gets Angular assets from disk via request interception: NO UI
// listener is opened and NO request reaches the real 4225 server.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile,readdir,stat} from 'node:fs/promises';
import {join,resolve,relative,extname,sep} from 'node:path';
import {createServer} from 'node:net';
import {createHash,randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {root,withFirestoreLab,C05_FENCE} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal,profile,row} from '../c05-plan/fixtures.mjs';
import {fingerprint,interpret} from '../c05-plan/wire.mjs';
import {createRetirementOperator} from './service.mjs';
import {operatorChild} from './process-restart-tests.mjs';
import {callableServer,listen} from './http.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';

const require=createRequire(resolve(root,'package.json'));
const fr=createRequire(resolve(root,'functions/package.json'));
const admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore');
const {createSecurityService}=fr('./security/service'),{createCycleService}=fr('./cycles/service'),P=fr('./security/policy');
const project='demo-spai-r04-c05-plan-source',origin='http://127.0.0.1:4225';
const build=resolve(root,'.local/l03-pending-ui-build-20261111/browser');
const version=sourceVersion(root),compilation='l03-pending-ui-'+version.applicationFingerprint.slice(0,12);
const selectedCase=process.argv.find(a=>a.startsWith('--case='))?.slice(7)??'all';
assert.ok(['all','recovery','unification'].includes(selectedCase),'Use --case=recovery or --case=unification');
const parent=join(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
const output=await mkdtemp(join(parent,'l03-pending-ui-'));
const calls=[],results=[],blocked=[],events=[],gatewayCalls=[],errors=[],assets=[],browserDiagnostics=[];
const hash=b=>createHash('sha256').update(b).digest('hex');
async function tree(folder){const rows=[];async function visit(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const path=join(dir,entry.name);if(entry.isDirectory())await visit(path);else if(entry.isFile())rows.push({path:relative(folder,path).replaceAll('\\','/'),sha256:hash(await readFile(path))});}}await visit(folder);return rows.sort((a,b)=>a.path.localeCompare(b.path));}
const buildHash=hash(JSON.stringify(await tree(build)));
// Checkpoint hashing only; never reads or writes the live demo database.
const pointerFile=join(root,'.local/unified-working/current.json'),pointerBytes=await readFile(pointerFile);
const pointer=JSON.parse(pointerBytes),working=pointer.folder??pointer.working??pointer.workingDirectory;
const protectedCheckpoint=join(root,'.local/unified-working/working-BJ5GCY/continuity-ZIpq3j');
const checkpointBefore=await tree(protectedCheckpoint);
const recordedTools=await Promise.all(['pending-ui-tests','http','service','process-restart-tests'].map(async n=>{const path='tools/e2-r04/c05-operator/'+n+'.mjs';return{path,sha256:hash(await readFile(join(root,path)))};}));
await writeFile(join(output,'source-version.json'),JSON.stringify(version,null,2));
async function freePort(){const server=createServer();await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});const port=server.address().port;await new Promise(ok=>server.close(ok));return port;}
const target=await freePort(),targetWs=await freePort();
assert.ok(![4225,60080,26080,26081,61099,57001].includes(target));
assert.ok(![4225,60080,26080,26081,61099,57001,target].includes(targetWs));
for(const port of [25099,21001]){const s=createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(port,'127.0.0.1',ok);});await new Promise(ok=>s.close(ok));}
Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:24080',FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:25099',SPAI_LOCAL_MODE:'true'});
let app,auth,fn,browser,context,page,child,labError,browserVersion;
async function check(id,run){if(selectedCase==='recovery'&&id==='L03-UI-NUEVA-UNIFICACION'||selectedCase==='unification'&&id==='L03-UI-NUEVA-RECUPERAR-PREPARACION')return;try{const evidence=await run();results.push({id,status:'PASS',evidence});}catch(e){if(page){await page.screenshot({path:join(output,id+'-failure.png'),fullPage:true}).catch(()=>{});await writeFile(join(output,id+'-failure.txt'),await page.locator('body').innerText()).catch(()=>{});}results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));}
const changes=()=>calls.filter(c=>c.name==='securityCommand'||['prepare','recoverPreparation','confirm','advance'].includes(c.action));
const clickCall=async(name,action,button)=>{
  const next=page.waitForResponse(r=>r.url().endsWith('/'+name)&&r.request().method()==='POST'&&r.request().postDataJSON()?.data?.action===action,{timeout:90000});
  await button.click();const response=await next,body=await response.json();assert.ok(response.ok()&&!body.error,JSON.stringify(body));return body.result;
};
try{await withFirestoreLab(output,async lab=>{
  const {AuthEmulator}=require('firebase-tools/lib/emulator/auth');
  auth=new AuthEmulator({host:'127.0.0.1',port:25099,projectId:project,singleProjectMode:'Error'});await auth.start();
  app=admin.initializeApp({projectId:project},'l03-pending-ui-'+randomUUID());
  const db=getFirestore(app),source=lab.retirementSource('(default)');assert.equal((await db.listCollections()).length,0);
  const profiles={
    [principal.uid]:{...profile,name:'Sistemas L03 DEMO',email:'sistemas.l03@example.invalid',role:'Sistemas',revision:0,area:'Sistemas',assignedPrograms:['*']},
    'auxiliar-ficticio':{...profile,authUid:'auxiliar-ficticio',name:'Persona L03 pendiente',email:'auxiliar.l03@example.invalid',baseRole:'ADMIN_OPERATIVO',role:'Auxiliar de Sistemas',delegationId:'aux-ficticia',revision:3,area:'Sistemas',assignedPrograms:['ADM'],createdAt:'2026-10-01T12:00:00.000Z'},
    'coord-ficticio':{...profile,authUid:'coord-ficticio',name:'Coordinación ficticia',email:'coord.l03@example.invalid',baseRole:'COORDINACION_ACADEMICA',revision:0,assignedPrograms:['ADM']},
    'inactivo-ficticio':{...profile,authUid:'inactivo-ficticio',name:'Sistemas inactivo ficticio',email:'inactivo.l03@example.invalid',status:'Inactivo',revision:0},
  };
  for(const u of Object.values(profiles)){const a=P.effective(u,null);Object.assign(u,{permissions:a.permissions,basePermissions:a.permissions,scope:a.scope,baseScope:a.scope,capabilities:a.capabilities,baseCapabilities:a.capabilities,access:Object.fromEntries(P.MODULES.map(k=>[k,a.permissions[k]!=='NONE']))});}
  await source.fixtures.write(scenario(source.read.namespace).map(r=>r.path.startsWith('usuarios/')?row(r.path,profiles[r.path.split('/')[1]]):r));
  assert.deepEqual((await db.doc('usuarios/'+principal.uid).get()).data(),profiles[principal.uid]);
  for(const uid of [principal.uid,'auxiliar-ficticio']){const u=profiles[uid];await app.auth().createUser({uid,email:u.email,displayName:u.name,password:'Demo-only-2026!'});}
  const security=createSecurityService(db),cycles=createCycleService(db),folder=join(output,'operator');await mkdir(folder);
  const operator=await createRetirementOperator({source,destination:name=>lab.target(name).destination,folder,version});
  fn=await listen(callableServer({auth:app.auth(),operator,cycleContext:a=>cycles.inspect(a),calls,reviewOrigin:origin,handlers:{securityDirectory:a=>security.list(a),securityCommand:(a,d)=>security.execute(a,d)}}),21001);
  browser=await chromium.launch({channel:'msedge',headless:true});browserVersion=browser.version();
  context=await browser.newContext({viewport:{width:1480,height:1000},serviceWorkers:'block',acceptDownloads:false});
  // Routed top-level assets have no socket-derived address space. Edge requires
  // the ordinary local-network permission to reach our owned emulators. Grant it
  // only in this disposable context; no app headers or browser security disabled.
  await context.grantPermissions(['local-network-access'],{origin});
  const allowed=new Set([24080,24081,25099,21001]);
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin){
      // All virtual UI requests are fulfilled from this test build, never forwarded.
      if(request.method()!=='GET'){blocked.push({url:url.pathname,method:request.method()});return route.abort();}
      let path=resolve(build,'.'+decodeURIComponent(url.pathname));assert.ok(path===build||path.startsWith(build+sep));
      try{if(!(await stat(path)).isFile())throw Error('route');await readFile(path);}catch{if(extname(path))return route.fulfill({status:404,body:''});path=join(build,'index.html');}
      assets.push({path:relative(build,path).replaceAll('\\','/'),origin:'disk-interception-no-4225-request'});
      return route.fulfill({status:200,body:await readFile(path),contentType:({'.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'}[extname(path)]||'text/html'),headers:{'Cache-Control':'no-store'}});
    }
    if(url.hostname==='127.0.0.1'&&allowed.has(+url.port))return route.continue();
    blocked.push({origin:url.origin,path:url.pathname});return route.abort();
  });
  page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(['error','warning'].includes(m.type()))browserDiagnostics.push({type:m.type(),text:m.text().replace(/([?&](?:key|access_token|token)=)[^&\s]+/g,'$1[REDACTED]')});});
  await page.goto(origin);await page.getByLabel('Cuenta ficticia del emulador').selectOption('sistemas.l03@example.invalid');
  await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();await expect(page.getByRole('navigation',{name:'Navegacion principal',exact:true})).toBeVisible({timeout:30000});
  await page.goto(origin+'/usuarios');

  await check('L03-UI-NUEVA-UNIFICACION',async()=>{
    const person=page.locator('tbody tr').filter({hasText:'auxiliar.l03@example.invalid'});
    await expect(person).toContainText('Unificación pendiente');
    const before=(await db.doc('usuarios/auxiliar-ficticio').get()).data(),history=(await db.doc('bitacora/legible').get()).data();
    const count=changes().length;
    await person.getByRole('button',{name:'Editar',exact:true}).click();
    let dialog=page.getByRole('dialog',{name:'Unificar cuenta en Sistemas',exact:true});
    await expect(dialog).toContainText('Persona L03 pendiente');
    await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();await expect(dialog).not.toBeVisible();
    assert.equal(changes().length,count);assert.deepEqual((await db.doc('usuarios/auxiliar-ficticio').get()).data(),before);
    await person.getByRole('button',{name:'Editar',exact:true}).click();
    await dialog.getByRole('button',{name:'Revisar y confirmar',exact:true}).click();
    dialog=page.getByRole('dialog',{name:'Confirmar cambio de acceso',exact:true});
    await expect(dialog).toContainText('Unificar cuenta en Sistemas');await expect(dialog).toContainText('misma cuenta');
    await expect(dialog.getByRole('button',{name:'Confirmar',exact:true})).toBeDisabled();
    await dialog.getByLabel('Motivo del cambio').fill('Prueba dirigida L03: conservar cuenta, estado e historial al unificar.');
    await dialog.screenshot({path:join(output,'unificacion-confirmacion.png')});
    await clickCall('securityCommand','unifySystems',dialog.getByRole('button',{name:'Confirmar',exact:true}));
    await expect(dialog).not.toBeVisible();await expect(person.locator('.role-badge')).toHaveText('Sistemas');
    await expect(page.getByText('Operación confirmada y auditada.',{exact:true})).toBeVisible();
    const after=(await db.doc('usuarios/auxiliar-ficticio').get()).data();
    for(const key of ['authUid','email','name','status','createdAt'])assert.equal(after[key],before[key]);
    assert.equal(after.baseRole,'ADMIN_GENERAL');assert.deepEqual((await db.doc('bitacora/legible').get()).data(),history);
    assert.equal((await db.doc('delegaciones/aux-ficticia').get()).data().status,'REVOKED');
    const command=calls.find(c=>c.name==='securityCommand'&&c.action==='unifySystems');
    const audit=(await db.doc('bitacora/'+principal.uid+'_'+command.operationId).get()).data();
    assert.equal(audit.actor.uid,principal.uid);assert.equal(audit.reason,'Prueba dirigida L03: conservar cuenta, estado e historial al unificar.');
    assert.equal(changes().length,count+1);await person.screenshot({path:join(output,'unificacion-sin-recarga.png')});
    return{cancelSentCommand:false,requiredReason:true,sameUid:after.authUid,role:after.baseRole,state:after.status,historyPreserved:true,auditPath:'bitacora/'+principal.uid+'_'+command.operationId,visibleWithoutReload:true,mutations:1};
  });

  await check('L03-UI-NUEVA-RECUPERAR-PREPARACION',async()=>{
    await page.goto(origin+'/ciclos/retiro-local');
    await expect(page.getByRole('button',{name:'PREPARAR RETIRO LOCAL',exact:true})).toBeEnabled();
    // Setup a genuinely interrupted preparation using the existing process harness.
    // This is fixture setup, not a repeat of its already-recorded restart suite.
    const before=fingerprint((await source.read.scan()).rows);
    child=operatorChild({source,lab,folder,version,events,gatewayCalls,pauseStage:'beforeRestore'});await child.initialize();
    const originalOperation=randomUUID(),pending=child.execute({action:'prepare',operationId:originalOperation,...input}).catch(e=>({processLost:e.message}));
    let timer;await Promise.race([child.paused,new Promise((_,no)=>{timer=setTimeout(()=>no(Error('Fixture did not reach sealed copy')),45000);})]).finally(()=>clearTimeout(timer));
    const [planId]=await readdir(join(folder,'operator-artifacts'));assert.ok(planId);
    const copyPath=join(folder,'operator-artifacts',planId,'copia.json'),originalCopy=await readFile(copyPath),oldPid=child.pid;
    await child.terminate();await pending;assert.throws(()=>process.kill(oldPid,0),{code:'ESRCH'});
    await clickCall('c05RetirementOperator','list',page.getByRole('button',{name:'ACTUALIZAR CONSULTA',exact:true}));
    const planRow=page.locator('tbody tr').filter({hasText:planId});
    await expect(planRow.getByRole('button',{name:'RECUPERAR PREPARACIÓN',exact:true})).toBeEnabled();
    const prior=changes().length;
    await planRow.getByRole('button',{name:'RECUPERAR PREPARACIÓN',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Recuperar preparación interrumpida',exact:true});
    await expect(dialog).toContainText(planId);await expect(dialog.getByRole('checkbox')).not.toBeChecked();
    await expect(dialog.getByRole('button',{name:'COMPROBAR MISMA PREPARACIÓN',exact:true})).toBeDisabled();
    await dialog.getByRole('button',{name:'CANCELAR',exact:true}).click();assert.equal(changes().length,prior);
    assert.equal((await operator.execute(principal,{action:'status',planId})).plan.state,'PREPARANDO');
    await planRow.getByRole('button',{name:'RECUPERAR PREPARACIÓN',exact:true}).click();
    await dialog.getByRole('checkbox').check();
    await expect(dialog.getByRole('button',{name:'COMPROBAR MISMA PREPARACIÓN',exact:true})).toBeDisabled();
    await dialog.locator('#retirement-reason').fill('Prueba dirigida de interfaz: recuperar la misma copia tras interrupción.');
    await dialog.screenshot({path:join(output,'recuperar-preparacion-confirmacion.png')});
    const reply=await clickCall('c05RetirementOperator','recoverPreparation',dialog.getByRole('button',{name:'COMPROBAR MISMA PREPARACIÓN',exact:true}));
    assert.equal(reply.plan.state,'VERIFICADO_ENSAYO_LOCAL');assert.equal(reply.plan.planId,planId);
    await expect(dialog).not.toBeVisible();await expect(planRow).toContainText('Copia verificada');await expect(planRow).toContainText('Sin ejecutar');
    // The recovered preparation and the original interrupted operation have
    // distinct receipts. The contract requires an explicit read to resolve the
    // original UNKNOWN; it does not authorize proceeding on recovery alone.
    await expect(page.getByText('Resultado pendiente de confirmar',{exact:true})).toBeVisible();
    await expect(planRow.getByRole('button',{name:'CONFIRMAR RETIRO LOCAL',exact:true})).toBeDisabled();
    await page.screenshot({path:join(output,'recuperar-preparacion-recibo-pendiente.png'),fullPage:true});
    const beforeReceipt=changes().length;
    const originalReceipt=await clickCall('c05RetirementOperator','receipt',page.getByRole('button',{name:'CONSULTAR RECIBO',exact:true}));
    assert.equal(originalReceipt.state,'CONFIRMED');assert.equal(originalReceipt.operationId,originalOperation);
    assert.equal(changes().length,beforeReceipt);
    await expect(page.getByText('Resultado pendiente de confirmar',{exact:true})).not.toBeVisible();
    await expect(planRow.getByRole('button',{name:'CONFIRMAR RETIRO LOCAL',exact:true})).toBeEnabled();
    assert.deepEqual(await readFile(copyPath),originalCopy);assert.deepEqual(await readdir(join(folder,'operator-artifacts')),[planId]);
    assert.equal(fingerprint((await source.read.scan()).rows),before);
    assert.equal(interpret((await source.read.get(C05_FENCE)).fields).state,'OPEN');
    const receipt=await operator.execute(principal,{action:'receipt',operationId:originalOperation});assert.equal(receipt.state,'CONFIRMED');
    await page.screenshot({path:join(output,'recuperar-preparacion-sin-recarga.png'),fullPage:true});
    await page.reload();await expect(page.locator('tbody tr').filter({hasText:planId})).toContainText('Copia verificada');
    await expect(page.getByText('Resultado pendiente de confirmar',{exact:true})).not.toBeVisible();
    await expect(page.locator('tbody tr').filter({hasText:planId}).getByRole('button',{name:'CONFIRMAR RETIRO LOCAL',exact:true})).toBeEnabled();
    assert.equal(changes().length,prior+1);assert.equal(calls.filter(c=>['confirm','advance'].includes(c.action)).length,0);
    await page.screenshot({path:join(output,'recuperar-preparacion-tras-recarga.png'),fullPage:true});
    return{planId,originalOperation,terminatedFixturePid:oldPid,copySha:hash(originalCopy),sameCopy:true,sourceUnchanged:true,originalReceipt:'CONFIRMED',receiptQueriedExplicitly:true,receiptReadMutations:0,unknownBlockedRetirement:true,visibleWithoutReload:true,reloadMutations:0,recoveryCommands:1,retirementCommands:0,slotReleased:false,finalState:reply.plan.state};
  });
},{realRules:true,ports:[24080,24081,target,targetWs]});}catch(e){labError=e.stack;if(page){await page.screenshot({path:join(output,'setup-failure.png'),fullPage:true}).catch(()=>{});await writeFile(join(output,'setup-failure.txt'),await page.locator('body').innerText()).catch(()=>{});}}
finally{
  await child?.terminate().catch(()=>{});await context?.close();await browser?.close();
  if(fn){fn.closeAllConnections();await new Promise(ok=>fn.close(ok));}
  await app?.delete();await auth?.stop();
}
await check('AISLAMIENTO-SIN-CAMBIOS-4225',async()=>{
  assert.deepEqual(await readFile(pointerFile),pointerBytes);assert.deepEqual(await tree(protectedCheckpoint),checkpointBefore);
  assert.equal(sourceVersion(root).applicationFingerprint,version.applicationFingerprint);
  assert.equal(blocked.length,0,JSON.stringify(blocked));assert.equal(errors.length,0,JSON.stringify(errors));
  return{checkpointFiles:checkpointBefore.length,checkpointModified:0,pointerModified:false,applicationChanged:false,uiListenerOpened:false,requestsForwardedTo4225:0,allowedBackendPorts:[24080,24081,25099,21001],restorationTargetPorts:[target,targetWs],scope:'Only owned empty emulators and disk-routed assets. All owned services stopped.'};
});
const report={version,compilation,build,buildHash,recordedTools,selectedCase,output,browser:{name:'Microsoft Edge',version:browserVersion,headless:true},results,calls,events,gatewayCalls,blocked,errors,browserDiagnostics,assets:[...new Set(assets.map(a=>a.path))],labError:labError??null,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length,scope:'Codex automated directed UI verification; no human acceptance; no 4225 data access; no new demo; no production or real destruction.'};
await writeFile(join(output,'results.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({output,passed:report.passed,failed:report.failed,labError}));
if(labError||report.failed)process.exitCode=1;
