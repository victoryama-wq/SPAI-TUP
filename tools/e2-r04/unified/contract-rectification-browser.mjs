// Real SPAI build + real retirement services against owned Firestore/Auth emulators.
// Virtual 4225 is intercepted from disk. Never connects to or starts demo 4225.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {randomUUID,createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {scenario,row,profile} from '../c05-plan/fixtures.mjs';
import {createRetirementOperator} from '../c05-operator/service.mjs';
import {publishRetiredArchive} from './publish-retired-archive.mjs';
import {fixtureCycleDeletion} from './retired-fixture-delete.mjs';
const require=createRequire(join(root,'package.json')),fr=createRequire(join(root,'functions/package.json'));
const {chromium,expect}=require('@playwright/test'),{AuthEmulator}=require('firebase-tools/lib/emulator/auth');
const admin=fr('firebase-admin'),{getFirestore}=fr('firebase-admin/firestore'),P=fr('./security/policy');
const {createCycleService}=fr('./cycles/service'),{createRetiredCycleQuery}=fr('./r04/retired-cycle-query');
const {createR04Service}=fr('./r04/service');
const project='demo-spai-r04-c05-plan-source',origin='http://127.0.0.1:4225',uid='demo-sistemas';
const limitsOnly=process.argv.includes('--limits-only');
const parent=join(root,'verification/rectificacion-20261113');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'browser-'));
const build=join(parent,limitsOnly?'build-limits-rectified/browser':'build-final-rectified/browser'),results=[],calls=[],blocked=[],errors=[];let browser,app,auth,page,fatal,version;
const sha=b=>createHash('sha256').update(b).digest('hex');
const versionCode={head:'347097660b6d31d71a7c18807930e679a23751ad',applicationFingerprint:sha(await readFile(join(build,'main.js')))};
const test=async(id,f)=>{if(limitsOnly!==id.startsWith('RECT-LIMIT-'))return;try{const evidence=await f();results.push({id,status:'PASS',evidence});console.log('PASS '+id);}catch(e){results.push({id,status:'FAIL',error:e.stack});throw e;}};
try{await withFirestoreLab(folder,async lab=>{
 assert.notEqual(lab.ports.origin,60080);assert.notEqual(lab.ports.target,60080);
 const socket=createServer();await new Promise(ok=>socket.listen(0,'127.0.0.1',ok));const authPort=socket.address().port;await new Promise(ok=>socket.close(ok));assert.notEqual(authPort,61099);
 Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:'+lab.ports.origin,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:'+authPort,SPAI_LOCAL_MODE:'true'});
 auth=new AuthEmulator({host:'127.0.0.1',port:authPort,projectId:project,singleProjectMode:'Error'});await auth.start();
 app=admin.initializeApp({projectId:project},'rectification-'+randomUUID());const db=getFirestore(app);
 const p={...profile,authUid:uid,name:'Sistemas ficticio · Rectificación',email:'demo.sistemas@tecplayacar.edu.mx',role:'Sistemas',revision:1,assignedPrograms:['*'],scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}};
 const access=P.effective(p,null);Object.assign(p,{permissions:access.permissions,basePermissions:access.permissions,capabilities:access.capabilities,baseCapabilities:access.capabilities,scope:access.scope,baseScope:access.scope,access:Object.fromEntries(P.MODULES.map(k=>[k,access.permissions[k]!=='NONE']))});
 await app.auth().createUser({uid,email:p.email,displayName:p.name,password:'Demo-only-2026!'});
 const source=lab.retirementSource('(default)');
 const fixture=scenario(source.read.namespace).filter(r=>/^(ciclos|ciclo_control|grupos|asignaciones|asignaturas|docentes|programas)\//.test(r.path));
 for(const r of fixture.filter(r=>r.path.startsWith('ciclos/'))){r.fields.createdAt={stringValue:'2026-09-01T00:00:00.000Z'};r.fields.closedAt={stringValue:'2026-09-02T00:00:00.000Z'};r.fields.label={stringValue:'Histórico ficticio · Rectificación'};r.fields.notes={stringValue:'Sólo prueba aislada'};}
 fixture.push(row('usuarios/'+uid,p));await source.fixtures.write(fixture);
 const custody=join(folder,'custody');
 const operator=await createRetirementOperator({source,destination:name=>lab.target(name).destination,folder:join(folder,'operator'),version:versionCode,hooks:{publishVerified:b=>publishRetiredArchive(b,custody)}});
 const cycles=createCycleService(db),query=createRetiredCycleQuery(db,{custodyRoot:custody});
 const recovery=createR04Service(db);let interruptedReservation=!limitsOnly,interruptedPhysical=!limitsOnly,interruptedDispatch=limitsOnly,unlinkCount=0,lastToken;
 const deleteCopy=fixtureCycleDeletion({db,auth:app.auth(),custodyRoot:custody,hooks:{afterReserve(){if(interruptedReservation){interruptedReservation=false;throw Error('FIXTURE_INTERRUPTION_BEFORE_EFFECT');}},beforeDispatch(){if(interruptedDispatch){interruptedDispatch=false;throw Error('FIXTURE_INTERRUPTION_AFTER_INTENT');}},afterUnlink(){unlinkCount++;if(interruptedPhysical){interruptedPhysical=false;throw Error('FIXTURE_INTERRUPTION_AFTER_EFFECT');}}}});
 if(limitsOnly){
  // Fixture preparation only: no repetition/claim of accepted browser retirement.
  const actor={uid},plan=(await operator.execute(actor,{action:'prepare',operationId:randomUUID(),cycleId:'z-anterior',cycleCode:'26-3',expectedRevision:7})).plan;
  assert.equal(plan.state,'VERIFICADO_ENSAYO_LOCAL');
  let current=await operator.execute(actor,{action:'confirm',operationId:randomUUID(),planId:plan.planId,reason:'Fixture de límites, no aceptación de retiro',confirmed:true});
  for(let i=0;current.job?.status==='EN_RETIRO'&&i<30;i++)current=await operator.execute(actor,{action:'advance',operationId:randomUUID(),planId:plan.planId,expectedCursor:current.job.cursor,reason:'Preparación exclusiva del fixture de límites',confirmed:true});
  assert.equal(current.job.status,'COMPLETADO');
 }
 let loseAdvance=true,loseIndividual=true;
 browser=await chromium.launch({channel:'msedge',headless:true});version=browser.version();
 const context=await browser.newContext({viewport:{width:1500,height:1000},serviceWorkers:'block',acceptDownloads:false});await context.grantPermissions(['local-network-access'],{origin});
 await context.route('**/*',async route=>{
  const q=route.request(),u=new URL(q.url());
  if(u.hostname!=='127.0.0.1'){blocked.push(u.origin);return route.abort();}
  if([authPort,lab.ports.origin].includes(+u.port))return route.continue();
  if(u.port==='57001'){
   if(q.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':origin,'access-control-allow-headers':'authorization,content-type'}});
   const name=u.pathname.split('/').at(-1),input=q.postDataJSON()?.data||{};const c={name,action:input.action,operationId:input.operationId,cycleId:input.cycleId,planId:input.planId};calls.push(c);
   try{
    lastToken=(q.headers().authorization||'').replace(/^Bearer /,'');const token=await app.auth().verifyIdToken(lastToken);const actor={uid:token.uid};let result;
    if(name==='c05RetirementOperator'){
     result=await operator.execute(actor,input);
     if(input.action==='advance'&&loseAdvance){loseAdvance=false;c.responseLost=true;return route.abort('failed');}
    }else if(name==='cycleContext')result=await cycles.inspect(actor);
    else if(name==='rat04RetiredCycleQuery')result=await query(actor,input);
    else if(name==='syncUserProfileByEmail')result={synced:false};
    else if(name==='r04RecoveryList')result=await recovery.recoveryList(actor);
    else if(name==='r04RecoveryDetail')result=await recovery.recoveryDetail(actor,input);
    else if(name==='r04RecoveryAccess')result=await recovery.recoveryAccess(actor,input);
    else if(name==='r04Result')result=await recovery.result(actor,input);
    else if(name==='r04Command'){result=await recovery.execute(actor,input);if(input.action==='r04.copy.destroyLocal'&&loseIndividual){loseIndividual=false;c.responseLost=true;return route.abort('failed');}}
    else if(name==='r04ExternalEffectsList')result={records:[]};
    else result={records:[],rows:[],items:[]}; // Unrelated read-only panels excluded, logged below.
    return route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':origin,'cache-control':'no-store'},body:JSON.stringify({result})});
   }catch(e){c.error=e.message;return route.fulfill({status:400,contentType:'application/json',headers:{'access-control-allow-origin':origin,'cache-control':'no-store'},body:JSON.stringify({error:{status:(e.code||'internal').toUpperCase().replaceAll('-','_'),message:e.message,details:{noEffects:e.noEffects===true}}})});}
  }
  if(u.origin!==origin){blocked.push(u.origin);return route.abort();}
  if(u.pathname==='/api/retired-fixture/delete'){
   const input=q.postDataJSON();calls.push({name:'retired-fixture/delete',action:input.action||'delete',operationId:input.operationId,cycleId:input.cycleId});
   try{return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(await deleteCopy((q.headers().authorization||'').replace(/^Bearer /,''),input))});}
   catch(e){return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({code:e.message})});}
  }
  if(u.pathname.startsWith('/api/')){blocked.push(u.pathname);return route.fulfill({status:403,body:'{"code":"TEST_EXCLUDES_OTHER_ENDPOINTS"}'});}
  let file=resolve(build,'.'+u.pathname);if(file!==build&&!file.startsWith(build+sep))return route.abort();let bytes;
  try{bytes=await readFile(file);}catch{if(extname(u.pathname))return route.fulfill({status:404,body:'Not found'});file=join(build,'index.html');bytes=await readFile(file);}
  if(file.endsWith('.js'))bytes=Buffer.from(bytes.toString().replaceAll('demo-spai-tup',project).replace(/auth: 61099,\s*firestore: 60080/g,`auth: ${authPort}, firestore: ${lab.ports.origin}`));
  return route.fulfill({status:200,headers:{'cache-control':'no-store'},contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.woff2':'font/woff2'}[extname(file)]||'application/octet-stream'),body:bytes});
 });
 page=await context.newPage();page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/ciclos');await page.getByLabel('Cuenta ficticia del emulador').selectOption(p.email);await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();
 const mutationCalls=()=>calls.filter(c=>['prepare','confirm','advance','recoverPreparation'].includes(c.action));
 await test('RECT-LIMIT-BROWSER-DERIVATIVE-EXPLAINS-BLOCK',async()=>{
  const C=fr('./r04/copy-coordination'),marker=(await db.doc('ciclos_retirados/id_z-anterior').get()).data(),ref=db.doc(C.COL.derived+'/derived-browser-evidence');
  const data={schema:1,kind:'TEMPORARY',generation:'browser-g1',storageGeneration:'1',contentHash:'1'.repeat(64),locationId:'2'.repeat(64),mode:'SIMULATED_MARKER',available:true,verified:true,parentCopyId:C.copyIdForCycle(marker),parentBindingHash:'3'.repeat(64),observationHash:'4'.repeat(64)};
  await ref.create(data);await page.goto(origin+'/bitacora/recuperacion?seccion=ciclos');await page.getByRole('button',{name:'Eliminar datos',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Eliminar ciclo retirado 26-3',exact:true});await d.locator('#fixture-delete-reason').fill('Comprobar el impedimento del derivado ficticio');await d.getByRole('checkbox').check();await d.getByRole('button',{name:'Confirmar eliminación',exact:true}).click();
  await expect(d).toContainText('derived-browser-evidence');await expect(d).toContainText('generación browser-g1');await expect(d).toContainText('falta correspondencia verificable');
  assert.equal(unlinkCount,0);assert.deepEqual((await ref.get()).data(),data);assert((await db.doc('ciclos_retirados/id_z-anterior').get()).exists);
  await d.screenshot({path:join(folder,'limits-01-derived-block.png')});await d.getByRole('button',{name:'Cerrar',exact:true}).click();
  // Fixture-only separation of scenarios; not a product remedy nor destruction
  // evidence. Preserve the full marker in evidence, then remove this injected
  // test condition to exercise the independently specified no-effect case.
  await writeFile(join(folder,'derived-fixture-preserved.json'),JSON.stringify(data,null,2));await ref.delete();
  return {copyPreserved:true,derivedMarkerPreservedAtAssertion:true,reasonVisible:true,fixtureSeparation:'Injected marker archived in evidence and removed only for next independent case; not a product resolution.'};
 });
 await test('RECT-LIMIT-BROWSER-NO-EFFECT-VERIFY-RELOAD-EXPLICIT-RESUME',async()=>{
  await page.getByRole('button',{name:'Eliminar datos',exact:true}).click();const d=page.getByRole('dialog',{name:'Eliminar ciclo retirado 26-3',exact:true});
  await d.locator('#fixture-delete-reason').fill('Confirmación expresa de la copia ficticia');await d.getByRole('checkbox').check();await d.getByRole('button',{name:'Confirmar eliminación',exact:true}).click();
  await expect(d.getByRole('button',{name:'Consultar resultado',exact:true})).toBeVisible();await d.getByRole('button',{name:'Consultar resultado',exact:true}).click();
  await expect(d.getByRole('button',{name:'Verificar resultado registrado',exact:true})).toBeVisible();assert.equal(unlinkCount,0);
  await expect(d.getByRole('button',{name:'Reanudar eliminación confirmada',exact:true})).toHaveCount(0);
  await d.getByRole('button',{name:'Verificar resultado registrado',exact:true}).click();await expect(d).toContainText('Se comprobó que el intento no eliminó esta copia');assert.equal(unlinkCount,0);
  await d.screenshot({path:join(folder,'limits-02-no-effect-proof.png')});const effectCalls=calls.filter(c=>c.name==='retired-fixture/delete'),op=effectCalls.at(-1).operationId;
  assert.equal((await db.doc('r04_control/cycle-delete-'+op).get()).data().status,'FALLO_SIN_EFECTO');
  await page.reload();await page.getByRole('button',{name:'Consultar resultado de eliminación',exact:true}).click();await expect(page.getByText(/Se comprobó que el intento no eliminó esta copia/)).toBeVisible();assert.equal(unlinkCount,0);
  await page.getByRole('button',{name:'Reanudar eliminación confirmada',exact:true}).click();await expect(page.getByText('Se eliminó la copia seleccionada de la demo. No modifica el hosting ni otros respaldos.',{exact:true})).toBeVisible();
  assert.equal(unlinkCount,1);assert.equal((await db.doc('r04_control/cycle-delete-'+op).get()).data().status,'VERIFICADO');
  assert.equal((await db.collection('bitacora').where('entityId','==','z-anterior').where('action','==','ELIMINACION_CICLO_LOCAL').get()).size,1);
  await page.screenshot({path:join(folder,'limits-03-completed-same-work.png')});return {operationId:op,verifiedBeforeRetry:true,reloadDidNotDelete:true,physicalEffects:unlinkCount,originalWork:true};
 });
 await test('RECT-BROWSER-ORIGINAL-ENTRY-CANCEL',async()=>{
  const r=page.locator('tr').filter({has:page.getByRole('button',{name:'Eliminar ciclo',exact:true})});await expect(r).toContainText('26-3');await r.getByRole('button',{name:'Eliminar ciclo',exact:true}).click();
  const d=page.getByRole('dialog',{name:'Eliminar ciclo',exact:true});await expect(d).toBeVisible();await expect(d).toContainText('Eliminar ciclo 26-3');await expect(d.locator('select')).toHaveCount(0);await expect(d.getByRole('button',{name:'CONFIRMAR ELIMINACIÓN',exact:true})).toBeDisabled();
  await d.screenshot({path:join(folder,'01-confirmacion-ciclo-fijado.png')});await page.keyboard.press('Escape');await expect(d).not.toBeVisible();assert.equal(mutationCalls().length,0);return {cycle:'26-3',dialogs:1,cycleSelectors:0,writesOnCancel:0};
 });
 await test('RECT-BROWSER-RESPONSE-LOST-RECEIPT',async()=>{
  await page.getByRole('button',{name:'Eliminar ciclo',exact:true}).click();const d=page.getByRole('dialog',{name:'Eliminar ciclo',exact:true});
  await d.locator('#selected-retirement-reason').fill('Rectificación: histórico ficticio de prueba');await d.getByRole('button',{name:'CONFIRMAR ELIMINACIÓN',exact:true}).click();
  await expect(d.getByRole('button',{name:'CONSULTAR RESULTADO',exact:true})).toBeEnabled({timeout:120000});
  assert.deepEqual(mutationCalls().map(c=>c.action),['prepare','confirm','advance']);const planId=mutationCalls()[1].planId;
  await d.screenshot({path:join(folder,'02-respuesta-perdida.png')});await page.reload();await page.getByRole('button',{name:'Eliminar ciclo',exact:true}).click();
  const reopened=page.getByRole('dialog',{name:'Eliminar ciclo',exact:true});await expect(reopened.getByRole('button',{name:'CONSULTAR RESULTADO',exact:true})).toBeEnabled();assert.equal(mutationCalls().length,3);
  await reopened.getByRole('button',{name:'CONSULTAR RESULTADO',exact:true}).click();await expect(reopened.getByRole('button',{name:'REANUDAR ELIMINACIÓN',exact:true})).toBeVisible();assert.equal(mutationCalls().length,3);
  await reopened.locator('#selected-retirement-reason').fill('Reanudar el mismo trabajo ficticio');await reopened.getByRole('button',{name:'REANUDAR ELIMINACIÓN',exact:true}).click();
  await expect(reopened).toContainText('Eliminación completada',{timeout:120000});await reopened.screenshot({path:join(folder,'03-retiro-completado.png')});
  assert.equal(mutationCalls().filter(c=>c.action==='prepare').length,1);assert(mutationCalls().filter(c=>c.action!=='prepare').every(c=>c.planId===planId));assert.equal((await db.doc('ciclos/z-anterior').get()).exists,false);assert.equal((await db.doc('ciclos/a-ultimo').get()).exists,true);
  return {planId,copyPreparedOnce:true,receiptDidNotExecute:true,lastHistoricPreserved:true};
 });
 await test('RECT-BROWSER-RECOVERY-ORIGINAL-LOCATION',async()=>{
  await page.keyboard.press('Escape');await page.goto(origin+'/bitacora/recuperacion?seccion=ciclos');
  await expect(page.getByRole('heading',{name:'Recuperación privada',exact:true})).toBeVisible();await expect(page.getByText('Ciclo retirado 26-3',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Abrir consulta privada',exact:true}).click();await expect(page.getByRole('table',{name:'Grupos del ciclo retirado'})).toBeVisible();
  await page.screenshot({path:join(folder,'04-recuperacion-original.png')});await page.getByRole('button',{name:'Asignaciones',exact:true}).click();await expect(page.getByRole('table',{name:'Asignaciones del ciclo retirado'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Control de copias',exact:true})).toHaveCount(0);await expect(page.locator('iframe')).toHaveCount(0);
  return {groups:true,assignments:true,onlyRead:true,copyPanel:false};
 });
 await test('RECT-BROWSER-LEGACY-ROUTES',async()=>{
  const count=mutationCalls().length;await page.goto(origin+'/ciclos/retiro-local');await expect(page).toHaveURL(origin+'/ciclos');await expect(page.getByRole('button',{name:'PREPARAR RETIRO LOCAL',exact:true})).toHaveCount(0);
  await page.goto(origin+'/bitacora/recuperacion/ensayo');await expect(page).toHaveURL(origin+'/bitacora/recuperacion');await expect(page.getByRole('heading',{name:'Destrucción por copia · Simulada',exact:true})).toHaveCount(0);assert.equal(mutationCalls().length,count);
  return {oldBookmarksRedirected:true,extraWrites:0};
 });
 await test('RECT-BROWSER-CYCLE-COPY-EXACT-AND-INTERRUPTED',async()=>{
  const marker=(await db.doc('ciclos_retirados/id_z-anterior').get()).data();
  await assert.rejects(deleteCopy(lastToken,{cycleId:marker.id,operationId:'fixture-r04-delete-'+randomUUID(),selectionBinding:'0'.repeat(64),reason:'Fixture selección obsoleta',confirmed:true}),/COPIA_SELECCIONADA_CAMBIO/);
  assert.equal(unlinkCount,0);assert((await db.doc('ciclos_retirados/id_z-anterior').get()).exists);
  await page.goto(origin+'/bitacora/recuperacion?seccion=ciclos');await page.getByRole('button',{name:'Eliminar datos',exact:true}).click();
  let d=page.getByRole('dialog',{name:'Eliminar ciclo retirado 26-3',exact:true});await expect(d).toBeVisible();await expect(d.getByRole('button',{name:'Confirmar eliminación',exact:true})).toBeDisabled();
  await d.getByRole('button',{name:'Cerrar',exact:true}).click();assert.equal(unlinkCount,0);
  await page.getByRole('button',{name:'Eliminar datos',exact:true}).click();await d.locator('#fixture-delete-reason').fill('Eliminar sólo la copia ficticia de este ensayo');await d.getByRole('checkbox').check();
  await d.screenshot({path:join(folder,'05-seleccion-copia-ciclo.png')});await d.getByRole('button',{name:'Confirmar eliminación',exact:true}).click();await expect(d.getByRole('button',{name:'Consultar resultado',exact:true})).toBeVisible();assert.equal(unlinkCount,0);
  await page.reload();await page.getByRole('button',{name:'Consultar resultado de eliminación',exact:true}).click();assert.equal(unlinkCount,0);
  await expect(page.getByRole('button',{name:'Reanudar eliminación confirmada',exact:true})).toBeVisible();await page.getByRole('button',{name:'Reanudar eliminación confirmada',exact:true}).click();
  await expect(page.getByText('No se pudo consultar el resultado. No repitas la eliminación.',{exact:true})).toBeVisible();assert.equal(unlinkCount,1);
  await page.reload();await page.getByRole('button',{name:'Consultar resultado de eliminación',exact:true}).click();assert.equal(unlinkCount,1);
  await expect(page.getByRole('button',{name:'Verificar resultado registrado',exact:true})).toBeVisible();await page.getByRole('button',{name:'Verificar resultado registrado',exact:true}).click();
  await expect(page.getByText('Se eliminó la copia seleccionada de la demo. No modifica el hosting ni otros respaldos.',{exact:true})).toBeVisible();
  assert.equal(unlinkCount,1);assert.equal((await db.doc('ciclos_retirados/id_z-anterior').get()).exists,false);
  assert.equal((await db.doc('ciclos/a-ultimo').get()).exists,true);await page.screenshot({path:join(folder,'06-copia-ciclo-verificada.png')});return {staleSelectionRejected:true,unlinkCount,explicitResumeBeforeEffect:true,explicitVerificationOnly:true,lastHistoricalPreserved:true};
 });
 await test('RECT-BROWSER-INDIVIDUAL-NATIVE-MODAL-RECEIPT',async()=>{
  const id='rect-individual',archive={schemaVersion:1,assignmentId:'rect-assignment',originalPath:'asignaciones/rect-assignment',generation:'rect-generation',revision:1,state:'RECOVERABLE',deletedAt:new Date().toISOString(),deletedByUid:uid,deletedByName:p.name,deletedReason:'Fixture propio de esta prueba',snapshot:{cycle:'27-1',program:'ADM',group:'27-1 ADM 11 01',moodleId:'RECT-COPY',subjectName:'Copia ficticia de prueba',status:'EN_REVISION',revision:1}};
  await db.doc('recuperacion_asignaciones/'+id).create(archive);await page.goto(origin+'/bitacora/recuperacion');const r=page.locator('tr').filter({hasText:'RECT-COPY'});await r.getByRole('button',{name:'Ver detalle de asignación eliminada',exact:true}).click();
  let d=page.getByRole('dialog',{name:'Asignación eliminada',exact:true});await d.getByLabel('Elegir acción').selectOption('destroy');await expect(d.getByRole('button',{name:'Eliminar esta copia',exact:true})).toBeDisabled();
  await d.getByRole('button',{name:'Cancelar',exact:true}).click();assert((await db.doc('recuperacion_asignaciones/'+id).get()).exists);
  await r.getByRole('button',{name:'Ver detalle de asignación eliminada',exact:true}).click();await d.getByLabel('Elegir acción').selectOption('destroy');await d.getByLabel('Motivo de eliminación de copia',{exact:true}).fill('Eliminar la generación ficticia seleccionada');await d.getByRole('checkbox').check();
  await d.screenshot({path:join(folder,'07-copia-individual-seleccion.png')});await d.getByRole('button',{name:'Eliminar esta copia',exact:true}).click();await expect(d.getByRole('button',{name:'Consultar resultado',exact:true})).toBeVisible();
  assert.equal((await db.doc('recuperacion_asignaciones/'+id).get()).exists,false);const sent=calls.filter(c=>c.name==='r04Command'&&c.action==='r04.copy.destroyLocal');assert.equal(sent.length,1);
  await page.reload();await page.getByRole('button',{name:'Consultar resultado',exact:true}).click();await expect(page.getByText('Copia individual eliminada del emulador; no modifica Moodle ni otros respaldos. No repitas la operación.',{exact:true})).toBeVisible();
  assert.equal(calls.filter(c=>c.name==='r04Command'&&c.action==='r04.copy.destroyLocal').length,1);const audit=(await db.doc('bitacora/r04_'+uid+'_'+sent[0].operationId).get()).data();assert.equal(audit.reason,'Eliminar la generación ficticia seleccionada');assert.equal(audit.generation,archive.generation);
  await page.screenshot({path:join(folder,'08-copia-individual-confirmada.png')});return {sameModal:true,cancelPreserved:true,commandCount:1,receiptRecoveredAfterReload:true,reasonAudited:true};
 });
 assert.equal(errors.length,0,JSON.stringify(errors));
 },{realRules:true});
}catch(e){fatal=e.stack;process.exitCode=1;if(page){await page.screenshot({path:join(folder,'failure.png')}).catch(()=>{});await writeFile(join(folder,'failure.txt'),await page.locator('body').innerText().catch(()=>''));}}
finally{await browser?.close();await app?.delete();await auth?.stop();}
await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',browser:'Edge '+version,results,failure:fatal??null,calls,blocked,errors,versionCode,
 scope:'Real build, real retirement, recovery and private query services; physical deletion only newly created owned files/emulator documents. Unrelated read panels stubbed. Intercepted virtual origin; no demo listener or access.',demo4225Accessed:false,humanAcceptance:false},null,2));console.log(JSON.stringify({folder,results,failure:fatal??null},null,2));
