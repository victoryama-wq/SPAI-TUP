// Actual production R04 Moodle component and batch journal; fictitious services.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
const root=resolve(import.meta.dirname,'../../..'),out=resolve(process.argv[2]);await mkdir(out,{recursive:true});
const html=await readFile(join(root,'src/app/features/moodle/pages/moodle-page.component.r04.html'),'utf8');
const modal=html.slice(html.indexOf('@if(batchResultOpen() &&'),html.indexOf('@if(pendingChanges;'));
assert(modal.includes('#batchResultDialog'));
const button=html.match(/<button[^>]+\(click\)="batchResultOpen.set\(true\)"[^>]*>Ver resultado del lote<\/button>/)[0];
const toast=html.match(/<spai-confirmation-toast[^>]+\/>/)[0];
const entry=`
import '@angular/compiler';
import {signal,provideZonelessChangeDetection} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {provideRouter,ActivatedRoute,convertToParamMap} from '@angular/router';
import {of} from 'rxjs';
import {MoodlePageComponent} from './src/app/features/moodle/pages/moodle-page.component.r04';
import {AssignmentsRepository} from './src/app/features/assignments/data/assignments.repository';
import {CyclesRepository} from './src/app/features/cycles/data/cycles.repository';
import {NomenclaturesRepository} from './src/app/features/nomenclatures/data/nomenclatures.repository';
import {MoodleCategoriesRepository} from './src/app/features/moodle/data/moodle-categories.repository';
import {MoodleTemplatesRepository} from './src/app/features/moodle/data/moodle-templates.repository';
import {R03OperationsService} from './src/app/core/data/r03-operations.service';
import {R03BatchService} from './src/app/core/data/r03-batch.service';
import {R04MoodleReconciliationService} from './src/app/core/data/r04-moodle-reconciliation.service';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {FIREBASE_FUNCTIONS} from './src/app/core/firebase/firebase.tokens';
let sequence=0,failId='',reads=0;const sent=[];
const session=signal({authUid:'fixture-modal-user',appUser:{baseRole:'ADMIN_GENERAL',status:'Activo'}});
const operations={unknown:signal(null),lastResult:signal(null),notice:signal(''),readRetry:signal(null),reading:signal(false),querying:signal(false),submitting:signal(false),
 prepare:(action,data)=>({...data,action,operationId:'fixture-operation-'+(++sequence)}),
 execute:async command=>{sent.push(command.targetId);if(command.targetId===failId){operations.unknown.set({command});operations.notice.set('Resultado desconocido; consulta el mismo intento.');throw Error('fixture interruption');}return {state:'CONFIRMED'};},
 refreshAfterConfirmation:async read=>read()};
const repo={assignments:signal([]),categories:signal([]),templates:signal([]),nomenclatures:signal([]),ready:signal(true),readState:signal('READY'),readMessage:signal(''),activeCycle:signal({id:'fixture-cycle',code:'29-2',status:'Captura'}),refreshFromServer:async()=>{reads++;}};
bootstrapApplication(MoodlePageComponent,{providers:[provideZonelessChangeDetection(),provideRouter([]),
 {provide:ActivatedRoute,useValue:{queryParamMap:of(convertToParamMap({tab:'lotes'})),snapshot:{queryParamMap:convertToParamMap({tab:'lotes'})}}},
 ...[AssignmentsRepository,CyclesRepository,NomenclaturesRepository,MoodleCategoriesRepository,MoodleTemplatesRepository].map(provide=>({provide,useValue:repo})),
 {provide:R03OperationsService,useValue:operations},{provide:R04MoodleReconciliationService,useValue:{busy:signal(false)}},{provide:UserSessionService,useValue:{session}},{provide:FIREBASE_FUNCTIONS,useValue:{}}]
}).then(app=>{const page=app.components[0].instance;page.categoryForAssignment=()=>({categoryNumber:'17'});page.templateForAssignment=()=>({templateCourse:'PLANTILLA_FICTICIA'});globalThis.fixture={app,page,operations,sent,session,repo,setFailure:id=>failId=id,
 row:id=>({id,subjectName:'Materia ficticia '+id,cycle:'29-2',program:'FICT',group:'29-2 FICT 11 01A',teacherName:'Docente ficticio',moodleId:id,revision:1,status:'EN_CAPTURA'})};});
`;
const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'batch-modal-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'local-only-fixture',setup(b){
 b.onLoad({filter:/\.component(?:\.r04)?\.ts$/},async args=>{
  let source=await readFile(args.path,'utf8');
  // JIT/esbuild lacks Angular's input() compiler metadata; bind the same
  // signals through fixture-only input setters, as with signal queries below.
  if(args.path.endsWith('confirmation-toast.component.ts'))source="import {Input} from '@angular/core';\n"+source.replace("readonly message=input('');readonly eventKey=input(0);","readonly message=signal('');readonly eventKey=signal(0); @Input('message') set testMessage(value:string){this.message.set(value);} @Input('eventKey') set testEventKey(value:number){this.eventKey.set(value);}");
  if(args.path.endsWith('moodle-page.component.r04.ts')){
   source=source.replace(/providers:\s*\[[\s\S]*?\],/,'providers: [],');
   source=source.replace(/templateUrl:\s*'[^']+'/,'template: '+JSON.stringify(button+toast+modal));
   source="import {ViewChild} from '@angular/core';\n"+source.replace(/private readonly (\w+)=viewChild<ElementRef<HTMLDialogElement>>\('([^']+)'\);/g,(_,name,ref)=>"private readonly "+name+"=signal<ElementRef<HTMLDialogElement>|undefined>(undefined); @ViewChild('"+ref+"') set test_"+name+"(value:ElementRef<HTMLDialogElement>|undefined){this."+name+".set(value);}");
  }
  for(const m of [...source.matchAll(/templateUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'template: '+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8')));
  for(const m of [...source.matchAll(/styleUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'styles: ['+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8'))+']');
  return {contents:source,loader:'ts',resolveDir:dirname(args.path)};
 });
}}]});
let browser,page;const cases=[],errors=[],network=[];const pass=name=>cases.push({name,status:'PASS'});
try{
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1366,height:950},serviceWorkers:'block'});
 await context.route('**/*',route=>{network.push(route.request().url());return route.abort();});
 page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.clock.install({time:new Date('2026-11-17T15:00:00Z')});await page.clock.pauseAt(new Date('2026-11-17T15:00:01Z'));
 await page.setContent('<spai-moodle-page/>');await page.addStyleTag({content:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')});await page.addScriptTag({content:compiled.outputFiles[0].text});await page.waitForFunction(()=>!!globalThis.fixture);
 const tick=()=>page.evaluate(()=>fixture.app.tick()),dialog=page.getByRole('dialog');
 const start=ids=>page.evaluate(async ids=>{await fixture.page.updateBatchSequentially(ids.map(fixture.row),'EN_REVISION',{uid:'fixture-modal-user'});fixture.app.tick();},ids);
 await start(['A','B']);await expect(dialog).toBeVisible();await expect(dialog).toContainText('Resultado del envío a revisión');await expect(dialog).toContainText('Docente ficticio');await expect(dialog).toContainText('PLANTILLA_FICTICIA');await expect(dialog.locator('dd')).toContainText(['29-2','FICT','29-2 FICT 11 01A','Docente ficticio','A','17','PLANTILLA_FICTICIA','29-2','FICT','29-2 FICT 11 01A','Docente ficticio','B','17','PLANTILLA_FICTICIA']);await expect(dialog.getByRole('button',{name:'Continuar no intentadas'})).toHaveCount(0);
 await page.screenshot({path:join(out,'batch-desktop.png')});pass('Actual batch opens result with captured details and no continue action when complete');
 await dialog.getByRole('button',{name:'Cerrar resultado del lote'}).click();await tick();await page.evaluate(()=>fixture.page.batch.items.update(rows=>rows.map(r=>({...r}))));await tick();await expect(dialog).toHaveCount(0);
 await page.getByRole('button',{name:'Ver resultado del lote'}).click();await tick();await expect(dialog).toBeVisible();await page.keyboard.press('Escape');await tick();await expect(dialog).toHaveCount(0);pass('X, refresh without reopening, explicit reopen and Escape retain the result without commands');
 await page.evaluate(()=>fixture.setFailure('D'));await start(['C','D','E']);await expect(dialog.getByRole('button',{name:'Continuar no intentadas'})).toBeDisabled();await expect(dialog).toContainText('Resultado desconocido');
 await page.evaluate(()=>{const batch=fixture.page.batch;const item=batch.items().find(x=>x.id==='D');fixture.operations.unknown.set(null);fixture.operations.notice.set('');fixture.operations.lastResult.set({operationId:item.command.operationId,state:'CONFIRMED'});fixture.setFailure('');});await tick();
 await dialog.getByRole('button',{name:'Continuar no intentadas'}).click();await tick();assert.deepEqual(await page.evaluate(()=>fixture.sent),['A','B','C','D','E']);await expect(dialog.getByRole('button',{name:'Continuar no intentadas'})).toHaveCount(0);pass('Interrupted batch blocks continuation until receipt settles and only sends unattempted E');
 await page.setViewportSize({width:820,height:1180});await page.screenshot({path:join(out,'batch-tablet.png')});assert(await dialog.evaluate(e=>e.getBoundingClientRect().left>=0&&e.getBoundingClientRect().right<=innerWidth&&e.getBoundingClientRect().bottom<=innerHeight));pass('Tablet modal remains within viewport');
 await dialog.getByRole('button',{name:'Cerrar resultado del lote'}).click();await tick();
 await page.evaluate(()=>fixture.page.showMessage('Operación confirmada.','success'));await tick();const notice=page.locator('.confirmation-toast');await expect(notice).toBeVisible();
 await page.clock.runFor(19999);await tick();await expect(notice).toBeVisible();await page.clock.runFor(2);await tick();await expect(notice).toHaveCount(0);
 await page.evaluate(()=>fixture.page.showMessage('Operación confirmada.','success'));await tick();await page.clock.runFor(10000);await page.evaluate(()=>fixture.page.showMessage('Operación confirmada.','success'));await tick();await page.clock.runFor(10001);await tick();await expect(notice).toBeVisible();await page.clock.runFor(10000);await tick();await expect(notice).toHaveCount(0);pass('Confirmation lasts 20 seconds; a later identical event receives its own full interval');
 await page.evaluate(()=>{const rows=fixture.page.batch.items();delete rows[0].display;fixture.page.batch.items.set([...rows]);fixture.page.batchResultOpen.set(true);});await tick();await expect(dialog).toContainText('Este lote anterior sólo conserva');pass('Existing journal without display fields is retained without invented details');
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}catch(e){if(page)await page.screenshot({path:join(out,'failure.png')});throw e;}
finally{if(browser)await browser.close();await writeFile(join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),cases,errors,network,realDataWrites:0,port4225Accessed:false,humanAcceptance:false},null,2)+'\n');console.log(JSON.stringify({cases,errors,network},null,2));}
