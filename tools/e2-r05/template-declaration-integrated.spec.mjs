import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
import {withFirestoreLab} from '../e2-r04/c05-plan/firestore-lab.mjs';
const root=resolve(import.meta.dirname,'../..');
const admin=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const require=createRequire(import.meta.url);
const {createTemplateExportService}=require('../../functions/r05/template-export.js');
const {createTemplateCatalogService}=require('../../functions/r05/template-catalog.js');
const {createTemplateChoices}=require('../../functions/r05/template-declaration.js');
const {createR03Service}=require('../../functions/r03/service.js');
const parent=resolve(root,'.local/r05-declaration');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));
const component=resolve(root,'src/app/features/moodle/pages/moodle-page.component.ts');
const dialog=resolve(root,'src/app/features/moodle/pages/moodle-load-declaration.component.ts');
const dialogHtml=await readFile(dialog.replace('.ts','.html'),'utf8');
const productionHtml=await readFile(component.replace('.ts','.html'),'utf8');
assert(productionHtml.includes('(confirm)="confirmLoadDeclaration($event)"'));
assert(productionHtml.includes('(click)="markReviewedBatchAsLoaded()"'));
const entry=`
import '@angular/compiler';import 'zone.js';
import {signal} from '@angular/core';import {bootstrapApplication} from '@angular/platform-browser';import {of} from 'rxjs';
import {MoodlePageComponent} from './src/app/features/moodle/pages/moodle-page.component';
import {AssignmentsRepository} from './src/app/features/assignments/data/assignments.repository';
import {MoodleCategoriesRepository} from './src/app/features/moodle/data/moodle-categories.repository';
import {MoodleTemplatesRepository} from './src/app/features/moodle/data/moodle-templates.repository';
import {NomenclaturesRepository} from './src/app/features/nomenclatures/data/nomenclatures.repository';
import {CyclesRepository} from './src/app/features/cycles/data/cycles.repository';
import {R05TemplateCatalogService} from './src/app/core/data/r05-template-catalog.service';
import {R03OperationsService} from './src/app/core/data/r03-operations.service';
import {R03BatchService} from './src/app/core/data/r03-batch.service';
import {R04MoodleReconciliationService} from './src/app/core/data/r04-moodle-reconciliation.service';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {FIREBASE_FUNCTIONS} from './src/app/core/firebase/firebase.tokens';
import {ActivatedRoute,Router} from '@angular/router';
(async()=>{
const yes=()=>true,empty=()=>'',none=()=>[],assignments=signal(await globalThis.fixtureRows());
const session=signal({authUid:'systems',appUser:{status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',name:'Sistemas ficticio',role:'Sistemas'}});
let sequence=0;const operations={prepare:(action,data)=>({...data,action,operationId:'browser-'+(++sequence)}),unknown:()=>null,refreshAfterConfirmation:async f=>f()};
const batch={start:async items=>{const output=[];for(const item of items){try{await globalThis.fixtureCall('r03Command',item.command);output.push({...item,state:'CONFIRMED'});}catch(error){output.push({...item,state:'REJECTED',detail:String(error)});}}return output;},label:x=>x,items:()=>[],continue:async()=>{},canContinue:()=>false};
const repository={assignments,ready:yes,readMessage:empty,refreshFromServer:async()=>assignments.set(await globalThis.fixtureRows())};
const categories={categories:none,categoriesReadError:empty,ready:yes,readState:()=> 'ready',readMessage:empty};
const template={templates:none,readError:empty,ready:yes,readState:()=> 'ready',readMessage:empty,activeVersionId:()=>null};
const map={get:()=> 'lotes'};
const app=await bootstrapApplication(MoodlePageComponent,{providers:[
 {provide:AssignmentsRepository,useValue:repository},{provide:MoodleCategoriesRepository,useValue:categories},
 {provide:MoodleTemplatesRepository,useValue:{}},{provide:NomenclaturesRepository,useValue:{nomenclatures:none}},
 {provide:CyclesRepository,useValue:{activeCycle:()=>({code:'27-1',status:'Captura'})}},
 {provide:R05TemplateCatalogService,useValue:template},{provide:R03OperationsService,useValue:operations},
 {provide:R03BatchService,useValue:batch},{provide:R04MoodleReconciliationService,useValue:{busy:()=>false}},
 {provide:UserSessionService,useValue:{session}},{provide:FIREBASE_FUNCTIONS,useValue:{}},
 {provide:ActivatedRoute,useValue:{queryParamMap:of(map),snapshot:{queryParamMap:map}}},{provide:Router,useValue:{}}
]});
globalThis.fixturePage=app.components[0].instance;
app.components[0].instance.moodleAssignments=()=>assignments().filter(x=>x.status==='EN_REVISION');
})().catch(error=>{setTimeout(()=>{throw error;});});`;
const fixtureTemplate=`<p role="status">{{formMessage}}</p><button type="button" (click)="updateAssignmentStatus(assignments()[0], 'CARGADO_MOODLE')">Individual</button>
<button type="button" (click)="markReviewedBatchAsLoaded()">Lote cargado</button>
@if(loadDeclarationRows(); as rows){<spai-moodle-load-declaration [rows]="rows" [busy]="loadDeclarationBusy" (cancel)="closeLoadDeclaration()" (confirm)="confirmLoadDeclaration($event)" />}`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',
 tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'inline',setup(b){
 b.onLoad({filter:/moodle-page\.component\.ts$/},async args=>{let text=await readFile(args.path,'utf8');
  text=text.replace("import {httpsCallable} from 'firebase/functions';",`const httpsCallable = (_f, name) => async data => ({ data: await globalThis.fixtureCall(name, data) });`)
   .replace('imports: [CommonModule, FormsModule, R03OperationNoticeComponent, MoodleIdFollowUpDialogComponent, MoodleLoadDeclarationComponent]', 'imports: [CommonModule, FormsModule, MoodleLoadDeclarationComponent]')
   .replace(/providers:\s*\[[\s\S]*?\],/,'').replace("templateUrl: './moodle-page.component.html'",'template: '+JSON.stringify(fixtureTemplate))
   .replace("styleUrl: './moodle-page.component.css',",'');return {contents:text,loader:'ts',resolveDir:resolve(root,'src/app/features/moodle/pages')};});
 b.onLoad({filter:/moodle-load-declaration\.component\.ts$/},async args=>{let text=await readFile(args.path,'utf8');
  text=text.replace("templateUrl: './moodle-load-declaration.component.html'",'template: '+JSON.stringify(dialogHtml))
   .replace("styleUrl: './moodle-load-declaration.component.css',",'');return {contents:text,loader:'ts',resolveDir:resolve(root,'src/app/features/moodle/pages')};});
 }}]});
let app,browser;
try {await withFirestoreLab(folder,async lab=>{
 process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
 app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'r05-declaration-'+Date.now());const db=app.firestore();
 const actor={uid:'systems'},service=createR03Service(db),lookup=createTemplateChoices(db),exportCsv=createTemplateExportService(db),catalog=createTemplateCatalogService(db);
 await db.doc('usuarios/systems').set({authUid:'systems',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',name:'Sistemas ficticio'});
 await db.doc('usuarios/denied').set({authUid:'denied',status:'Activo',permissionSchemaVersion:2,baseRole:'CUSTOM',name:'Consulta ficticia',permissions:{moodle:'VIEW',asignaciones:'VIEW'},scope:{programs:['*'],cycles:['*']}});
 await db.doc('usuarios/limited').set({authUid:'limited',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_OPERATIVO',delegationId:'limited-grant',name:'Sistemas ficticio limitado'});
 await db.doc('delegaciones/limited-grant').set({id:'limited-grant',userId:'limited',status:'ACTIVE',permissions:{moodle:'EDIT',asignaciones:'EDIT'},capabilities:['CONFIRM_MOODLE_UPDATE'],scope:{programs:['*'],cycles:['*'],fields:[]}});
 await db.doc('r04_control/release-policy').set({schemaVersion:1,state:'READY',protectedCatalogs:true});
 await db.doc('ciclos/cycle').set({code:'27-1',status:'Captura',revision:1});
 const assignment=id=>({cycle:'27-1',program:'MAH',group:'GRUPO',subjectName:'Materia '+id,moodleId:'COURSE-'+id,status:'EN_REVISION',revision:0,sharedGroups:[],sharedPrograms:[]});
 await db.doc('asignaciones/a').set(assignment('a'));await db.doc('asignaciones/b').set(assignment('b'));await db.doc('asignaciones/c').set(assignment('c'));
 await db.doc('moodle_plantillas/legacy').set({templateCourse:'LEGACY',name:'Anterior',status:'Activo'});
 const request=(op,revision,version,templateId,short,name)=>({operationId:op,cycle:'27-1',activeVersionId:version,items:[{assignmentId:'a',revision,templateId,templateCourse:short,templateName:name}]});
 await exportCsv(actor,request('old',0,null,'legacy','LEGACY','Anterior'));
 const prepared=await catalog(actor,{action:'prepare',operationId:'prepare',rows:[{templateCourse:'NEW',name:'Nueva',modality:'Demo',programCode:'',status:'Activo'}]});
 await catalog(actor,{action:'verify',operationId:'verify',lotId:prepared.lotId});
 await catalog(actor,{action:'activate',operationId:'activate',lotId:prepared.lotId,expectedActiveVersionId:null});
 const tid=(await db.collection('moodle_catalogos_plantillas').doc(prepared.lotId).collection('filas').get()).docs[0].id;
 await exportCsv(actor,request('new',1,prepared.lotId,tid,'NEW','Nueva'));
 await db.doc('asignaciones/d').set(assignment('d'));
 const unknownActual=request('d-prepared',0,prepared.lotId,tid,'NEW','Nueva');unknownActual.items[0].assignmentId='d';
 await exportCsv(actor,unknownActual);
 await service.execute(actor,{action:'moodle.status',operationId:'different-csv',targetId:'d',expectedRevision:1,
   payload:{status:'CARGADO_MOODLE',templateExportRef:'SIN_REFERENCIA',unknownReason:'El curso se importó con otro archivo'}});
 assert.equal((await db.doc('asignaciones/d').get()).data().moodleLoadedTemplate.state,'SIN_REFERENCIA');
 const choices=await lookup(actor,{cycle:'27-1',items:[{id:'a',revision:2}]});assert.equal(choices.rows[0].options.length,2);
 const command=(operationId,ref)=>({action:'moodle.status',operationId,targetId:'a',expectedRevision:2,payload:{status:'CARGADO_MOODLE',...(ref?{templateExportRef:ref}:{})}});
 await assert.rejects(service.execute(actor,command('no-selection')),e=>e.code==='invalid-argument');
 await assert.rejects(service.execute(actor,command('wrong','f'.repeat(64))),e=>e.code==='failed-precondition');
 await assert.rejects(service.execute(actor,{...command('unknown','SIN_REFERENCIA'),payload:{status:'CARGADO_MOODLE',templateExportRef:'SIN_REFERENCIA',unknownReason:'Corta'}}),e=>e.code==='invalid-argument');
 await assert.rejects(service.execute(actor,{...command('foreign',choices.rows[0].options[0].refId),targetId:'b',expectedRevision:0}),e=>e.code==='failed-precondition');
 await assert.rejects(lookup({uid:'denied'},{cycle:'27-1',items:[{id:'a',revision:2}]}),e=>e.code==='permission-denied');
 await assert.rejects(lookup({uid:'limited'},{cycle:'27-1',items:[{id:'a',revision:2}]}),e=>e.code==='permission-denied');
 await assert.rejects(lookup(actor,{cycle:'27-1',items:[{id:'a',revision:1}]}),e=>e.code==='aborted');
 const rowBefore=(await db.doc('asignaciones/a').get()).data();
 const partial={...rowBefore.moodleTemplateHistory[1],operationId:'partial'};
 const partialId=createHash('sha256').update(JSON.stringify(['systems','partial'])).digest('hex');
 await db.doc('moodle_exportaciones_r05/'+partialId).set({schemaVersion:1,operationId:'partial',actorId:'systems',cycle:'27-1',catalogVersionId:prepared.lotId,state:'PREPARANDO',rowCount:2,stagedCount:1});
 await db.doc('asignaciones/a').update({moodleTemplateHistory:[...rowBefore.moodleTemplateHistory,partial]});
 assert.equal((await lookup(actor,{cycle:'27-1',items:[{id:'a',revision:2}]})).rows[0].options.length,2);
 await assert.rejects(service.execute(actor,command('partial-choice',partialId)),e=>e.code==='failed-precondition');
 await db.doc('usuarios/systems').update({status:'Inactivo'});
 await assert.rejects(service.execute(actor,command('revoked',choices.rows[0].options[0].refId)),e=>e.code==='permission-denied');
 await db.doc('usuarios/systems').update({status:'Activo'});
 await db.doc('asignaciones/race').set(assignment('race'));
 const race=operationId=>({action:'moodle.status',operationId,targetId:'race',expectedRevision:0,
   payload:{status:'CARGADO_MOODLE',templateExportRef:'SIN_REFERENCIA',unknownReason:'CSV anterior no disponible'}});
 const results=await Promise.allSettled([service.execute(actor,race('race-one')),service.execute(actor,race('race-two'))]);
 assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
 assert.equal((await db.doc('asignaciones/race').get()).data().revision,1);
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:900,height:700}});
 await context.route('**/*',route=>route.abort());const page=await context.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('ERROR-NAVEGADOR:',e.message);});
 page.on('console',m=>{if(m.type()==='error')console.error('CONSOLA-NAVEGADOR:',m.text());});
 await page.exposeFunction('fixtureRows',async()=>Promise.all(['a','b','c'].map(async id=>({id,...(await db.doc('asignaciones/'+id).get()).data()}))));
 const commands=[];
 await page.exposeFunction('fixtureCall',async(name,data)=>{
  if(name==='r05TemplateChoices')return lookup(actor,data).catch(e=>{console.error('fixture choices:',e.message);throw e;});
  if(name==='r03Command'){commands.push(data);return service.execute(actor,data).catch(e=>{console.error('fixture command:',e.message);throw e;});}
  throw Error('Servicio no permitido en prueba.');
 });
 await page.setContent('<spai-moodle-page></spai-moodle-page>');await page.addScriptTag({content:bundle.outputFiles[0].text});
 await expect(page.getByRole('button',{name:'Individual'})).toBeVisible({timeout:10000});
 await page.getByRole('button',{name:'Individual'}).click();
 await expect.poll(()=>page.evaluate(()=>({busy:fixturePage.loadDeclarationBusy,rows:fixturePage.loadDeclarationRows()?.length||0,message:fixturePage.formMessage})),{timeout:10000}).toMatchObject({busy:false,rows:1});
 let modal=page.getByRole('dialog');await expect(modal).toBeVisible({timeout:10000});
 await expect(modal.getByRole('button',{name:'Confirmar declaración'})).toBeDisabled();
 await modal.getByLabel('CSV utilizado').selectOption('SIN_REFERENCIA');
 await expect(modal.getByText(/El CSV utilizado no está entre los registrados/)).toBeVisible();
 await expect(modal.getByRole('button',{name:'Confirmar declaración'})).toBeDisabled();
 await modal.getByRole('button',{name:'Cancelar'}).click();await expect(modal).toHaveCount(0);
 assert.equal((await db.doc('asignaciones/a').get()).data().status,'EN_REVISION');
 await page.getByRole('button',{name:'Individual'}).click();modal=page.getByRole('dialog');await expect(modal).toBeVisible();
 const old=choices.rows[0].options.find(x=>x.templateCourse==='LEGACY');
 await modal.getByLabel('CSV utilizado').selectOption(old.refId);await modal.getByRole('button',{name:'Confirmar declaración'}).click();
 await expect(modal).toHaveCount(0);let row=(await db.doc('asignaciones/a').get()).data();
 assert.equal(row.status,'CARGADO_MOODLE');assert.equal(row.moodleLoadedTemplate.refId,old.refId);
 assert.equal(row.moodleLoadedTemplate.name,'Anterior');assert.equal(row.moodleLoadedTemplate.catalogOrigin,'LEGADO');
 assert.equal(row.moodleLoadedTemplate.declaredLocally,true);
 await service.execute(actor,commands[0]);assert.equal((await db.doc('asignaciones/a').get()).data().revision,row.revision);
 await page.getByRole('button',{name:'Lote cargado'}).click();modal=page.getByRole('dialog');await expect(modal).toBeVisible();
 await expect(modal.getByText(/No hay un CSV terminado registrado/)).toHaveCount(2);
 await modal.getByLabel('Explica por qué no está disponible la referencia').nth(0).fill('Importación anterior sin registro conservado');
 await modal.getByLabel('Explica por qué no está disponible la referencia').nth(1).fill('Curso antiguo sin archivo conservado');
 await modal.getByRole('button',{name:'Confirmar declaración'}).click();await expect(modal).toHaveCount(0);
 row=(await db.doc('asignaciones/b').get()).data();assert.equal(row.status,'CARGADO_MOODLE');assert.equal(row.moodleLoadedTemplate.state,'SIN_REFERENCIA');
 row=(await db.doc('asignaciones/c').get()).data();assert.equal(row.status,'CARGADO_MOODLE');assert.equal(row.moodleLoadedTemplate.state,'SIN_REFERENCIA');
 assert.deepEqual(errors,[]);await context.close();
 console.log('template-declaration-integrated: PASS (interfaz Angular, cancelación, selección histórica, R03, lote legado, permisos y conflictos; Firestore emulado)');
 },{realRules:true});
} finally {if(browser)await browser.close();if(app)await app.delete();delete process.env.FIRESTORE_EMULATOR_HOST;}
