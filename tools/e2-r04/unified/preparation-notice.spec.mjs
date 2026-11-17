// Actual Angular panel/modal and styles, with in-memory repositories only. No server or Firebase.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {resolve, dirname, join} from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {chromium, expect} from '@playwright/test';

const root=resolve(import.meta.dirname,'../../..'), folder=resolve(process.argv[2]);
const deletionOnly=process.argv.includes('--deletion-guidance');
const spaiOnly=process.argv.includes('--spai-only');
const declaration=spaiOnly||process.argv.includes('--declaration-production')?'production':process.argv.includes('--declaration-local')?'local':null;
await mkdir(folder,{recursive:true});
const entry=`
import '@angular/compiler';
import {Component, signal, computed, provideZonelessChangeDetection} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {provideRouter, withDisabledInitialNavigation} from '@angular/router';
import {AssignmentsPageComponent} from './src/app/features/assignments/pages/assignments-page.component';
import {ConfirmationDialogComponent} from './src/app/shared/confirmation/confirmation-dialog.component';
import {ConfirmationDialogService} from './src/app/shared/confirmation/confirmation-dialog.service';
import {AssignmentsRepository} from './src/app/features/assignments/data/assignments.repository';
import {CyclesRepository} from './src/app/features/cycles/data/cycles.repository';
import {GroupsRepository} from './src/app/features/groups/data/groups.repository';
import {ProgramsRepository} from './src/app/features/nomenclatures/data/programs.repository';
import {NomenclaturesRepository} from './src/app/features/nomenclatures/data/nomenclatures.repository';
import {SubjectsRepository} from './src/app/features/subjects/data/subjects.repository';
import {TeachersRepository} from './src/app/features/teachers/data/teachers.repository';
import {UsersRepository} from './src/app/features/users/data/users.repository';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {AuditLogRepository} from './src/app/core/data/audit-log.repository';
import {AssignmentChangeNotificationsRepository} from './src/app/core/data/assignment-change-notifications.repository';
import {SystemNotificationsRepository} from './src/app/core/data/system-notifications.repository';
import {R03OperationsService} from './src/app/core/data/r03-operations.service';
import {R04DeletionService} from './src/app/core/data/r04-deletion.service';
import {R04DeletionPanelComponent} from './src/app/shared/r04-deletion-panel.component';
const yes=()=>true, no=()=>false, empty=()=>'', nil=()=>null;
const prep={id:'fixture-prep',code:'29-2',status:'Preparacion',revision:1};
const history={id:'fixture-history',code:'29-1',status:'Cerrado',revision:1};
const cycles=signal([prep,history]), selectedId=signal(prep.id), ready=signal(false), contextError=signal('');
const selectedCycle=computed(()=>ready()?cycles().find(c=>c.id===selectedId()):null);
const operative=computed(()=>cycles()[0]);
const assignments=signal([{id:'fixture-a',cycle:'29-2',program:'LIC',group:'29-2 LIC 11 01',subjectId:'fixture-s',subjectName:'Materia ficticia',moodleId:'FICTICIO-AVISO',normalizedMoodleId:'ficticio-aviso',teacherMoodleUser:'fixture-t',teacherName:'Docente ficticio',status:'EN_CAPTURA',assignmentType:'REGULAR',observations:'',shared:false,sourceAssignmentId:'',special:false,studentEnrollments:'',createdBy:'fixture-sistemas',createdByName:'Sistemas ficticio',createdByRole:'Sistemas',createdByPrograms:['LIC'],createdAt:'2026-11-14T00:00:00Z',updatedAt:'2026-11-14T00:00:00Z'}]);
const session=signal({authUid:'fixture-sistemas',appUser:{id:'fixture-sistemas',name:'Sistemas ficticio',email:'fixture@example.invalid',role:'Sistemas',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2,status:'Activo',assignedPrograms:['LIC'],scope:{programs:['*'],cycles:['*'],teachers:['*'],fields:['*']}}});
const repo={ready:yes,loading:no,readError:empty,readState:()=> 'ready',readMessage:empty,refreshFromServer:async()=>{}};
const writes=[];
const commands=[];
const requests=signal([{id:'fixture-request',assignmentId:'fixture-a',assignmentRevision:2,revision:1,status:'PENDIENTE',moodleId:'FICTICIO-AVISO',subjectName:'Materia ficticia',group:'29-2 LIC 11 01',cycle:'29-2',program:'LIC',requestedBy:'fixture-coordination',requestedByName:'Coordinación ficticia',reason:'Solicitud ficticia para verificar la declaración'}]);
const writeTrap=new Proxy({}, {get:(_,key)=> (...args)=>{writes.push(String(key));throw Error('Unexpected write: '+String(key));}});
const operations={notice:empty,unknown:nil,readRetry:no,submitting:no,querying:no,reading:no,...writeTrap};
const mounted=signal(true);
@Component({selector:'spai-fixture',imports:[AssignmentsPageComponent,ConfirmationDialogComponent,R04DeletionPanelComponent],template:${JSON.stringify(declaration?'<spai-r04-deletion-panel/>':'@if(mounted()){<spai-assignments-page/>}<spai-confirmation-dialog/>')}})
class Fixture {mounted=mounted;}
bootstrapApplication(Fixture,{providers:[provideZonelessChangeDetection(),provideRouter([],withDisabledInitialNavigation()),
 {provide:AssignmentsRepository,useValue:{...repo,assignments,selectedCycle,consultableCycles:cycles,selectCycle:id=>selectedId.set(id),normalizeMoodleId:AssignmentsRepository.prototype.normalizeMoodleId,upsertAssignment:writeTrap.upsertAssignment,updateAssignmentOperationalData:writeTrap.updateAssignmentOperationalData,updateAssignmentAdditionalEnrollments:writeTrap.updateAssignmentAdditionalEnrollments,unlinkGroup:writeTrap.unlinkGroup}},
 {provide:CyclesRepository,useValue:{...repo,cycles,ready,readState:()=>ready()?'ready':'loading',activeCycle:operative,inconsistent:no,contextReady:()=>ready()&&!contextError(),updating:no,refreshError:empty,captureMessage:computed(()=>contextError()||(operative().status==='Captura'?'':'Ciclo en '+operative().status+': captura académica ordinaria bloqueada.'))}},
 {provide:GroupsRepository,useValue:{...repo,groups:signal([{id:'fixture-g',cycleCode:'29-2',fullGroup:'29-2 LIC 11 01',programAbbreviation:'LIC',programName:'Licenciatura ficticia',section:'01',groupCode:'11',academicArea:'Académica',modality:'Escolarizado',status:'Activo'}])}},
 {provide:ProgramsRepository,useValue:{...repo,programs:signal([{code:'LIC',name:'Licenciatura ficticia',programType:'Licenciatura',academicArea:'Académica',coordinator:''}])}},
 {provide:NomenclaturesRepository,useValue:{...repo,nomenclatures:signal([])}},
 {provide:SubjectsRepository,useValue:{...repo,subjects:signal([])}},
 {provide:TeachersRepository,useValue:{...repo,teachers:signal([])}},
 {provide:UsersRepository,useValue:{...repo,users:signal([])}},
 {provide:UserSessionService,useValue:{session}},
 {provide:AuditLogRepository,useValue:writeTrap},
 {provide:AssignmentChangeNotificationsRepository,useValue:writeTrap},
 {provide:SystemNotificationsRepository,useValue:writeTrap},
 {provide:R03OperationsService,useValue:operations},
 {provide:R04DeletionService,useValue:{notice:empty,unknown:nil,busy:no,error:signal(''),requests,refresh:async()=>{},execute:${declaration?'async(action,data)=>{commands.push({action,...data});return true;}':'writeTrap.execute'}}}
]}).then(app=>{globalThis.fixture={cycles,selectedId,ready,contextError,session,assignments,mounted,writes,commands,confirmation:command=>R04DeletionService.prototype['confirmation'](command),dialog:app.injector.get(ConfirmationDialogService),tick:()=>app.tick()};});
`;
const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'preparation-notice-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',
 tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},
 plugins:[{name:'real-components-with-fictitious-repositories',setup(b){
 if(declaration)b.onLoad({filter:/[\\/]environments[\\/]environment\.ts$/},()=>({contents:'export const environment = '+JSON.stringify({mode:declaration,production:declaration==='production',r04FirebasePrepared:declaration==='production',demoAccounts:[],firebase:{}}),loader:'ts'}));
 b.onLoad({filter:/\.component\.ts$/},async args=>{
  let source=(await readFile(args.path,'utf8')).replaceAll('\r\n','\n');
  for(const match of [...source.matchAll(/templateUrl:\s*'([^']+)'/g)]) source=source.replace(match[0],'template: '+JSON.stringify(await readFile(resolve(dirname(args.path),match[1]),'utf8')));
  for(const match of [...source.matchAll(/styleUrl:\s*'([^']+)'/g)]) source=source.replace(match[0],'styles: ['+JSON.stringify(await readFile(resolve(dirname(args.path),match[1]),'utf8'))+']');
  if(args.path.endsWith('assignments-page.component.ts')) source=source.replace(/  providers: \[[\s\S]*?\n  \],\n/,'');
  // esbuild does not emit Angular's signal-input JIT metadata. Mirror that metadata only.
  if(args.path.endsWith('r03-operation-notice.component.ts')) source="import {Input} from '@angular/core';\n"+source.replace('readonly queryKey=input(', '@Input({isSignal:true}) readonly queryKey=input(').replace('readonly refreshQuery=input<', '@Input({isSignal:true}) readonly refreshQuery=input<');
  return {contents:source,loader:'ts',resolveDir:dirname(args.path)};
 });}}]});
let browser,page;const cases=[],errors=[],network=[],existingWarnings=[];
const record=name=>cases.push({name,status:'PASS'});
try{
 browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
 await context.route('**/*',route=>{network.push(route.request().url());return route.abort();});
 page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 page.on('console',message=>{if(message.type()==='error'){
  // Existing row delete SVG has viewBox="0 0 24"; unrelated template is preserved.
  if(message.text().includes('<svg> attribute viewBox: Unexpected end of attribute.'))existingWarnings.push(message.text());
  else errors.push(message.text());
 }});
 await page.setContent('<spai-fixture></spai-fixture>');
 await page.addStyleTag({content:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')});
 await page.addScriptTag({content:compiled.outputFiles[0].text});
 await page.waitForFunction(()=>!!globalThis.fixture);
 const dialog=page.getByRole('dialog',{name:'Ciclo en preparación'});
 const update=fn=>page.evaluate(fn);
 if(declaration){
  await page.getByRole('button',{name:'Verificar y resolver'}).click();
  const resolution=page.getByRole('dialog',{name:'Verificación de baja'});
  await expect(resolution).toContainText(declaration==='production'?'Declaración de Sistemas: registra lo comprobado. SPAI no consulta ni elimina cursos en Moodle.':'Demo: declaración simulada.');
  await expect(resolution.getByLabel('Resultado de verificación')).toHaveValue('');
  const approve=resolution.getByRole('button',{name:'Aprobar baja recuperable'});
  await expect(approve).toBeDisabled();
  await resolution.getByLabel('Motivo de verificación').fill('Comprobación ficticia exclusiva de la prueba local');
  await resolution.getByLabel('Resultado de verificación').selectOption('PENDIENTE_VERIFICACION_RETIRO');
  await resolution.getByRole('checkbox').check();
  await expect(approve).toBeDisabled();
  const selectedResult=spaiOnly?'BAJA_SPAI_CONSERVAR_HISTORICO':'NO_EXISTE_MOODLE';
  await resolution.getByLabel('Resultado de verificación').selectOption(selectedResult);
  await expect(resolution.getByRole('checkbox')).not.toBeChecked();
  await expect(approve).toBeDisabled();
  if(spaiOnly){
   await expect(resolution.getByRole('status')).toContainText('ciclo 29-2');
   await expect(resolution.getByRole('status')).toContainText('curso Moodle se conservan sin cambios');
   await expect(resolution.getByRole('status')).toContainText('30 días');
   await expect(resolution.getByRole('checkbox')).toHaveAccessibleName('Confirmo únicamente la baja recuperable de esta asignación en SPAI; conservo el histórico y Moodle sin cambios.');
   await resolution.getByRole('button',{name:'Cerrar verificación'}).click();
   assert.equal(await page.evaluate(()=>fixture.commands.length),0);
   await page.getByRole('button',{name:'Verificar y resolver'}).click();
   await expect(resolution.getByLabel('Resultado de verificación')).toHaveValue('');
   await expect(resolution.getByRole('checkbox')).not.toBeChecked();
   await resolution.getByLabel('Resultado de verificación').selectOption(selectedResult);
   await resolution.getByLabel('Motivo de verificación').fill('Baja ficticia sólo SPAI del ciclo actual');
   record('Selección explícita, confirmación propia, cierre sin envío y nueva apertura sin selección ni confirmación heredada');
  }
  await resolution.getByRole('checkbox').check();
  await expect(approve).toBeEnabled();
  await page.screenshot({path:join(folder,'resolution-'+declaration+'.png'),fullPage:true});
  if(spaiOnly){
   await page.setViewportSize({width:820,height:1180});
   await expect(approve).toBeVisible();
   assert(await resolution.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await page.screenshot({path:join(folder,'resolution-tablet.png'),fullPage:true});
   record('Modal original visible en escritorio y tablet, sin desbordamiento horizontal');
  }
  // Fake service captures the payload; no callable or real operation exists in this fixture.
  await approve.click();
  const commands=await page.evaluate(()=>fixture.commands);
  assert.equal(commands.length,1);assert.equal(commands[0].payload.simulated,declaration==='local');
  assert.equal(commands[0].payload.confirmed,true);assert.equal(commands[0].payload.result,selectedResult);
  if(spaiOnly){
   assert.equal(commands[0].targetId,'fixture-request');assert.equal(commands[0].expectedAssignmentRevision,2);assert.equal(commands[0].expectedRevision,1);
   assert.equal(commands[0].payload.decision,'APPROVE');
   assert.match(await page.evaluate(c=>fixture.confirmation(c),commands[0]),/Baja confirmada sólo en SPAI.*30 días/);
   assert.equal(await page.evaluate(c=>fixture.confirmation({...c,payload:{...c.payload,decision:'FOLLOW_UP'}}),commands[0]),'Operación confirmada.');
   record('Misma solicitud y revisiones; resultado sólo SPAI, simulated false, mensaje de confirmación sin atribuir retiro Moodle');
  }else record('Declaración '+declaration+': sin resultado preseleccionado, pendiente no aprueba; motivo/confirmación conservados y simulated correcto');
 }else if(deletionOnly){
  await update(()=>{
   fixture.cycles.update(rows=>rows.map(c=>c.id==='fixture-prep'?{...c,status:'Captura'}:c));
   fixture.assignments.update(rows=>rows.map(a=>({...a,status:'EN_REVISION',revision:2})));
   fixture.session.update(s=>({...s,appUser:{...s.appUser,role:'Auxiliar de Sistemas'}}));
   fixture.ready.set(true);fixture.tick();
  });
  const remove=page.getByRole('button',{name:'Eliminar asignacion',exact:true});
  await expect(page.getByRole('button',{name:'Editar asignacion',exact:true})).toBeEnabled();
  await expect(remove).toBeDisabled();
  await expect(page.locator('.assignment-deletion-guidance')).toHaveText('En revisión: Coordinación solicita la baja. Sistemas verifica y resuelve en Solicitudes → Seguimiento de bajas.');
  await expect(remove).toHaveAttribute('aria-describedby','deletion-guidance-fixture-a');
  await page.evaluate(async()=>{const c=ng.getComponent(document.querySelector('spai-assignments-page'));await c.deleteAssignment(fixture.assignments()[0]);fixture.tick();});
  assert.equal(await page.evaluate(()=>ng.getComponent(document.querySelector('spai-assignments-page')).deletionTarget),null);
  await page.screenshot({path:join(folder,'01-systems-review.png'),fullPage:true});
  record('Sistemas unificado, etiqueta Auxiliar: edición permitida, papelera bloqueada y motivo contractual visible/accesible; invocación directa no abre baja');
  await update(()=>{fixture.assignments.update(rows=>rows.map(a=>({...a,pendingDeletionRequestId:'fixture-request'})));fixture.tick();});
  await expect(remove).toBeDisabled();
  await expect(page.locator('.assignment-deletion-guidance')).toHaveText('Baja ya solicitada. Verifica y resuelve en Solicitudes → Seguimiento de bajas.');
  await expect(page.getByRole('button',{name:'Editar asignacion',exact:true})).toBeDisabled();
  record('Una solicitud existente indica resolución y conserva los bloqueos pendientes');
  await update(()=>{
   fixture.assignments.update(rows=>rows.map(a=>({...a,pendingDeletionRequestId:null})));
   fixture.session.update(s=>({...s,authUid:'fixture-coordination',appUser:{...s.appUser,baseRole:'COORDINACION_ACADEMICA',role:'Coordinación Académica',permissions:{asignaciones:'EDIT',solicitudes:'EDIT'},scope:{programs:['LIC'],cycles:['*'],teachers:['*'],fields:['*']}}}));fixture.tick();
  });
  await expect(remove).toBeEnabled();await remove.click();
  const request=page.getByRole('dialog',{name:'Solicitar baja de asignación'});
  await expect(request).toBeVisible();
  await expect(request).toContainText('La asignación sigue en revisión');
  await expect(request.getByRole('button',{name:'Confirmar solicitud de baja'})).toBeDisabled();
  await page.screenshot({path:join(folder,'02-coordination-request.png'),fullPage:true});
  await request.getByRole('button',{name:'Cancelar',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>fixture.writes),[]);
  record('Coordinación autorizada conserva solicitud original con motivo obligatorio; sólo apertura/cancelación ficticias, sin confirmar ni escribir');
  await update(()=>{fixture.cycles.update(rows=>rows.map(c=>c.id==='fixture-prep'?{...c,status:'Captura cerrada'}:c));fixture.tick();});
  await expect(remove).toBeDisabled();record('El ciclo cerrado a captura sigue impidiendo iniciar la solicitud ordinaria');
 }else{
 await expect(dialog).toHaveCount(0);
 await update(()=>{fixture.ready.set(true);fixture.tick();});
 await expect(dialog).toBeVisible();
 await expect(dialog).toContainText('Advertencia');
 await expect(dialog).toContainText('Puedes consultar la información disponible. La captura de asignaciones estará habilitada cuando el ciclo pase a Captura.');
 await expect(dialog.getByRole('button',{name:'Cerrar',exact:true})).toBeVisible();
 await expect(page.locator('.cycle-selection')).not.toContainText('captura académica ordinaria bloqueada');
 await page.screenshot({path:join(folder,'01-open-desktop.png'),fullPage:true});record('Abre con ciclo seleccionado en Preparación tras cargar; texto y X existentes; sin franja');
 await dialog.getByRole('button',{name:'Cerrar',exact:true}).click();
 await expect(dialog).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Asignacion',exact:true})).toBeDisabled();
 await expect(page.getByRole('button',{name:'Editar asignacion',exact:true})).toBeDisabled();
 await expect(page.getByRole('button',{name:'Eliminar asignacion',exact:true})).toBeDisabled();
 const guards=await page.evaluate(async()=>{const c=ng.getComponent(document.querySelector('spai-assignments-page')),a=fixture.assignments()[0];c.openAssignmentModal();c.editAssignment(a);await c.saveAssignment();return {capture:c.canCaptureAssignments(),edit:c.canEditAssignment(a),remove:c.canDeleteAssignment(a),save:c.canSaveAssignmentForm(),editor:c.isAssignmentModalOpen,writes:fixture.writes};});
 assert.deepEqual(guards,{capture:false,edit:false,remove:false,save:false,editor:false,writes:[]});
 await update(()=>{const c=ng.getComponent(document.querySelector('spai-assignments-page'));c.formMessage='';fixture.tick();});
 record('Cerrar X conserva botones deshabilitados y defensas de abrir/editar/guardar; cero escrituras');
 await page.getByRole('textbox',{name:'Buscar asignaciones'}).fill('FICTICIO');
 await expect(page.getByText('FICTICIO-AVISO',{exact:true})).toBeVisible();
 await update(()=>{fixture.cycles.update(rows=>rows.map(c=>({...c})));fixture.assignments.update(rows=>rows.map(a=>({...a})));fixture.tick();});
 await expect(dialog).toHaveCount(0);
 await page.getByLabel('Ciclo de consulta').selectOption('fixture-history');
 await expect(page.getByText('Solo lectura',{exact:true})).toBeVisible();
 await page.getByLabel('Ciclo de consulta').selectOption('fixture-prep');
 await expect(dialog).toHaveCount(0);
 await page.screenshot({path:join(folder,'02-dismissed-consultation.png'),fullPage:true});record('Consulta, filtros, nuevos snapshots e ida/vuelta al histórico no reabren el aviso descartado');
 await update(()=>{fixture.contextError.set('No se pudo verificar el ciclo en servidor. Reintenta la consulta.');fixture.tick();});
 await expect(page.locator('.cycle-selection')).toContainText('No se pudo verificar el ciclo en servidor');
 await expect(page.getByRole('button',{name:'Asignacion',exact:true})).toBeDisabled();
 await expect(dialog).toHaveCount(0);
 await update(()=>{fixture.contextError.set('');fixture.tick();});record('Los errores de verificación siguen visibles y bloqueantes');
 await update(()=>{fixture.mounted.set(false);fixture.tick();});
 await expect(page.locator('spai-assignments-page')).toHaveCount(0);
 await page.setViewportSize({width:820,height:1180});
 await update(()=>{fixture.mounted.set(true);fixture.tick();});
 await expect(dialog).toBeVisible();
 const box=await dialog.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=820);
 await page.screenshot({path:join(folder,'03-open-tablet.png'),fullPage:true});
 await update(()=>{fixture.mounted.set(false);fixture.tick();});
 await expect(dialog).toHaveCount(0);record('Nueva entrada vuelve a avisar; cabe en tablet; salir retira el aviso propio');
 await update(()=>{fixture.selectedId.set('fixture-history');fixture.mounted.set(true);fixture.tick();});
 await expect(dialog).toHaveCount(0);record('Entrar con histórico seleccionado no abre aviso del operativo en Preparación');
 await update(()=>{fixture.mounted.set(false);fixture.tick();fixture.cycles.update(rows=>rows.map(c=>c.id==='fixture-prep'?{...c,status:'Captura'}:c));fixture.selectedId.set('fixture-prep');fixture.mounted.set(true);fixture.tick();});
 await expect(dialog).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Asignacion',exact:true})).toBeEnabled();record('Captura habilita la acción conforme a los permisos existentes; nunca por descartar el aviso');
 for(const tone of ['default','danger']){
  await page.evaluate(tone=>{void fixture.dialog.confirm({title:'Confirmación ficticia existente',message:'Sin operación',tone}).then(value=>globalThis.confirmed=value);fixture.tick();},tone);
  const existing=page.getByRole('dialog',{name:'Confirmación ficticia existente'});
  await expect(existing).toContainText(tone==='danger'?'Accion delicada':'Confirmacion');
  await expect(existing.getByRole('button',{name:'Cancelar',exact:true})).toBeVisible();
  await existing.getByRole('button',{name:'Cerrar',exact:true}).click();
  assert.equal(await page.evaluate(()=>globalThis.confirmed),false);
 }
 record('El modal compartido conserva texto, cancelación y resultado de confirmaciones normales y delicadas');
 }
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}catch(error){
 if(page){await writeFile(join(folder,'failure.html'),await page.content());await page.screenshot({path:join(folder,'failure.png'),fullPage:true});}
 throw error;
}finally{
 if(browser)await browser.close();
 const source=await readFile(join(root,'src/app/features/assignments/pages/assignments-page.component.ts'));
 await writeFile(join(folder,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',method:'Actual Angular component/template/modal/styles; in-memory repository doubles; all network aborted',sourceSha256:createHash('sha256').update(source).digest('hex'),cases,errors,existingWarnings:[...new Set(existingWarnings)],network,firebaseAccessed:false,port4225Accessed:false,humanAcceptance:false},null,2)+'\n');
 console.log(JSON.stringify({cases,errors,network},null,2));
}
