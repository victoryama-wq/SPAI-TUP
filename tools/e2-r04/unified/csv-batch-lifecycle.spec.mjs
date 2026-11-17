// Actual R04 component, CSV-membership service and R03 journal; all data fictitious.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
const root=resolve(import.meta.dirname,'../../..'),out=resolve(process.argv[2]);await mkdir(out,{recursive:true});
const html=await readFile(join(root,'src/app/features/moodle/pages/moodle-page.component.r04.html'),'utf8');
const modal=html.slice(html.indexOf('@if(batchResultOpen())'),html.indexOf('@if(pendingChanges;'));
const button=html.match(/@if\(hasBatchFollowUp\(\)\)\{<button[^>]+>Ver seguimiento del CSV<\/button>\}/)[0];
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
import {R04MoodleReconciliationService} from './src/app/core/data/r04-moodle-reconciliation.service';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {FIREBASE_FUNCTIONS} from './src/app/core/firebase/firebase.tokens';
let sequence=0,failId='',rejectId='',readFail=false;const sent=[],downloads=[],exportChecks=[];
const user={authUid:'fixture-csv-user',appUser:{baseRole:'ADMIN_GENERAL',status:'Activo',permissionSchemaVersion:2,name:'Sistemas ficticio',role:'Sistemas'}};
const session=signal(user),rows=signal([]);
const mutate=command=>rows.update(values=>values.map(row=>row.id===command.targetId?{...row,status:command.payload.status,revision:row.revision+1}:row));
const operations={unknown:signal(null),lastResult:signal(null),notice:signal(''),readRetry:signal(null),reading:signal(false),querying:signal(false),submitting:signal(false),
 prepare:(action,data)=>({...data,action,operationId:'fixture-operation-'+(++sequence)}),
 execute:async command=>{sent.push(command);if(command.targetId===failId){operations.unknown.set({command});operations.notice.set('Resultado desconocido; consulta el mismo intento.');throw Error('fixture interruption');}
 const current=rows().find(row=>row.id===command.targetId);if(command.targetId===rejectId || !current || current.revision!==command.expectedRevision)throw Object.assign(Error('Conflicto ficticio de revisión'),{code:'failed-precondition'});
 mutate(command);return {state:'CONFIRMED'};},refreshAfterConfirmation:async read=>read()};
const repo={assignments:rows,categories:signal([]),templates:signal([]),nomenclatures:signal([]),ready:signal(true),readState:signal('ready'),readMessage:signal(''),activeCycle:signal({id:'fixture-cycle',code:'29-2',status:'Captura'}),refreshFromServer:async()=>{if(readFail)throw Error('Lectura ficticia no disponible');}};
globalThis.exportCheck=async(name,data)=>{exportChecks.push({name,...data});if(name!=='r04ExportCheck')throw Error('Unexpected callable');return {data:{rows:rows().filter(row=>data.ids.includes(row.id)&&row.cycle===data.cycle&&!row.deletedAt)}};};
bootstrapApplication(MoodlePageComponent,{providers:[provideZonelessChangeDetection(),provideRouter([]),
 {provide:ActivatedRoute,useValue:{queryParamMap:of(convertToParamMap({tab:'lotes'})),snapshot:{queryParamMap:convertToParamMap({tab:'lotes'})}}},
 ...[AssignmentsRepository,CyclesRepository,NomenclaturesRepository,MoodleCategoriesRepository,MoodleTemplatesRepository].map(provide=>({provide,useValue:repo})),
 {provide:R03OperationsService,useValue:operations},{provide:R04MoodleReconciliationService,useValue:{busy:signal(false)}},{provide:UserSessionService,useValue:{session}},{provide:FIREBASE_FUNCTIONS,useValue:{}}]
}).then(app=>{const page=app.components[0].instance;page.categoryForAssignment=()=>({categoryNumber:'17'});page.templateForAssignment=()=>({templateCourse:'PLANTILLA_FICTICIA'});
 page.downloadTextFile=(content,fileName,type)=>downloads.push({content,fileName,type});
 globalThis.fixture={app,page,operations,sent,session,user,repo,downloads,exportChecks,setFailure:id=>failId=id,setRejection:id=>rejectId=id,setReadFail:value=>readFail=value,
 settle:()=>{const command=operations.unknown().command;mutate(command);operations.unknown.set(null);operations.notice.set('');operations.lastResult.set({operationId:command.operationId,state:'CONFIRMED'});failId='';},
 row:id=>({id,subjectName:'Materia ficticia '+id,cycle:'29-2',program:'FICT',group:'29-2 FICT 11 01A',teacherName:'Docente ficticio',teacherMoodleUser:'fixture',moodleId:id,revision:1,status:'EN_REVISION'})};});
`;
const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'csv-lifecycle-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'local-only-fixture',setup(b){
 b.onLoad({filter:/\.component(?:\.r04)?\.ts$/},async args=>{
  let source=await readFile(args.path,'utf8');
  if(args.path.endsWith('confirmation-toast.component.ts'))source="import {Input} from '@angular/core';\n"+source.replace("readonly message=input('');readonly eventKey=input(0);","readonly message=signal('');readonly eventKey=signal(0); @Input('message') set testMessage(value:string){this.message.set(value);} @Input('eventKey') set testEventKey(value:number){this.eventKey.set(value);}");
  if(args.path.endsWith('moodle-page.component.r04.ts')){
   source=source.replace(/providers:\s*\[[\s\S]*?\],/,'providers: [],');
   source=source.replace("import {httpsCallable} from 'firebase/functions';","const httpsCallable=(_functions,name)=>data=>globalThis.exportCheck(name,data);");
   source=source.replace(/templateUrl:\s*'[^']+'/,'template: '+JSON.stringify(button+toast+modal));
   // Fixture-only JIT adapters for the exact signal queries, as in the previous test.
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
 await context.route('**/*',route=>route.request().url()==='https://r04-csv.test/'?route.fulfill({contentType:'text/html',body:'<spai-moodle-page/>'}):(network.push(route.request().url()),route.abort()));
 page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));
 const mount=async()=>{await page.goto('https://r04-csv.test/');await page.addStyleTag({content:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')});await page.addScriptTag({content:compiled.outputFiles[0].text});await page.waitForFunction(()=>!!globalThis.fixture);await page.evaluate(()=>fixture.app.tick());};
 await mount();const tick=()=>page.evaluate(()=>fixture.app.tick()),dialog=page.getByRole('dialog'),follow=page.getByRole('button',{name:'Ver seguimiento del CSV'});
 const setRows=ids=>page.evaluate(ids=>fixture.repo.assignments.set(ids.map(fixture.row)),ids);
 const generate=ids=>page.evaluate(async ids=>{fixture.page.selectedAssignments.set(ids);await fixture.page.exportSelectedCsv();fixture.app.tick();},ids);
 await page.evaluate(()=>{const item={id:'deleted-legacy',label:'Referencia antigua eliminada',command:{action:'moodle.status',operationId:'legacy',payload:{status:'EN_REVISION'}},state:'CONFIRMED',detail:'Confirmada por servidor.'};fixture.page.batch.items.set([item]);sessionStorage.setItem('spai-r03-batch-fixture-csv-user',JSON.stringify({uid:'fixture-csv-user',items:[item]}));});await tick();
 await expect(follow).toHaveCount(0);assert.equal(await page.evaluate(()=>fixture.page.batch.items().length),1);pass('Legacy confirmed journal remains preserved but is not presented as a generated CSV or active deleted assignment');
 await setRows(['A','B','C']);await generate(['A','B']);await expect(dialog).toBeVisible();await expect(dialog).toContainText('Asignaciones pendientes del CSV');await expect(dialog).toContainText('Materia ficticia A');await expect(dialog).toContainText('Materia ficticia B');await expect(dialog).not.toContainText('Materia ficticia C');
 const first=await page.evaluate(()=>fixture.page.selectedCsvId());assert.deepEqual(await page.evaluate(()=>fixture.page.csvBatches.batches()[0].members.map(x=>x.id)),['A','B']);assert.deepEqual(await page.evaluate(()=>fixture.exportChecks[0].ids),['A','B']);assert.equal(await page.evaluate(()=>fixture.downloads.length),1);
 assert((await page.evaluate(()=>fixture.downloads[0].content)).includes('shortname,fullname,category,templatecourse'));pass('Real CSV generator records exactly the server-validated selected IDs and unique filename');
 await page.screenshot({path:join(out,'csv-desktop.png')});await dialog.getByRole('button',{name:'Cerrar resultado del lote'}).click();await tick();await page.evaluate(()=>fixture.repo.assignments.update(rows=>rows.map(row=>({...row}))));await tick();await expect(dialog).toHaveCount(0);await follow.click();await tick();await page.keyboard.press('Escape');await tick();await expect(dialog).toHaveCount(0);pass('X and Escape dismiss without reopening on data render');
 await generate(['C']);const second=await page.evaluate(()=>fixture.page.selectedCsvId());assert.notEqual(first,second);await dialog.locator('select').selectOption(first);await tick();
 await page.evaluate(()=>{fixture.page.batchSearch.set('Materia ficticia C');fixture.repo.assignments.update(rows=>rows.filter(row=>row.id!=='A'));});await tick();await expect(dialog).not.toContainText('Materia ficticia A');await expect(dialog).toContainText('Materia ficticia B');await expect(dialog).not.toContainText('Materia ficticia C');
 await dialog.getByRole('button',{name:'Confirmar lote cargado'}).click();await tick();await expect(dialog).toHaveCount(0);assert.deepEqual(await page.evaluate(()=>fixture.sent.map(x=>x.targetId)),['B']);assert.equal(await page.evaluate(()=>fixture.repo.assignments().find(x=>x.id==='C').status),'EN_REVISION');assert.deepEqual(await page.evaluate(()=>fixture.page.pendingCsvBatches().map(x=>x.id)),[second]);pass('Deleted A disappears; loading first CSV affects only B even when filters show unrelated C; completed follow-up closes');
 await follow.click();await tick();await page.setViewportSize({width:820,height:1180});await page.screenshot({path:join(out,'csv-tablet.png')});assert(await dialog.evaluate(e=>e.getBoundingClientRect().left>=0&&e.getBoundingClientRect().right<=innerWidth&&e.scrollWidth<=e.clientWidth&&e.getBoundingClientRect().bottom<=innerHeight));pass('CSV selector and details fit tablet without horizontal scrolling');
 await page.evaluate(()=>{fixture.repo.ready.set(false);fixture.repo.readMessage.set('No se pudo completar la consulta.');fixture.repo.assignments.set([]);});await tick();await expect(dialog).toContainText('No se confirmarán cargas');assert.equal(await page.evaluate(()=>fixture.page.csvBatches.batches().find(x=>x.id===fixture.page.selectedCsvId()).completedIds.length),0);assert.equal(await page.evaluate(()=>fixture.page.canLoadCsv()),false);pass('Unavailable read does not complete missing records or enable loading');
 await page.evaluate(()=>{fixture.repo.ready.set(true);fixture.repo.readMessage.set('');fixture.repo.assignments.set([fixture.row('C')]);fixture.repo.activeCycle.set({code:'30-1',status:'Captura'});});await tick();await expect(dialog).toHaveCount(0);await expect(follow).toHaveCount(0);assert.equal(await page.evaluate(()=>fixture.page.csvBatches.batches().length),2);pass('Cycle change hides out-of-cycle follow-up without rewriting its membership');
 await page.evaluate(()=>fixture.repo.activeCycle.set({code:'29-2',status:'Captura'}));await tick();await follow.click();await tick();await page.evaluate(()=>fixture.repo.assignments.update(rows=>rows.map(row=>({...row,revision:2}))));await tick();await expect(dialog).toContainText('Esta asignación cambió');await expect(dialog.getByRole('button',{name:'Confirmar lote cargado'})).toBeDisabled();assert.equal(await page.evaluate(()=>fixture.sent.length),1);pass('Changed row revision blocks stale CSV confirmation; does not silently adopt new data');
 await page.evaluate(()=>{fixture.repo.assignments.update(rows=>rows.map(row=>({...row,revision:1})));fixture.session.set({...fixture.user,appUser:{status:'Activo',permissionSchemaVersion:2,baseRole:'CUSTOM',permissions:{moodle:'VIEW',asignaciones:'VIEW'}}});});await tick();assert.equal(await page.evaluate(()=>fixture.page.canLoadCsv()),false);await expect(dialog.getByRole('button',{name:'Confirmar lote cargado'})).toHaveCount(0);await page.evaluate(()=>fixture.session.set(fixture.user));await tick();
 await page.evaluate(()=>fixture.setReadFail(true));await dialog.getByRole('button',{name:'Confirmar lote cargado'}).click();await tick();assert.equal(await page.evaluate(()=>fixture.sent.length),1);await page.evaluate(()=>fixture.setReadFail(false));pass('Read-only profile and failed preflight never send a load command');
 await page.evaluate(()=>fixture.session.set({...fixture.user,authUid:'other-fixture-user'}));await tick();assert.equal(await page.evaluate(()=>fixture.page.csvBatches.batches().length),0);await expect(follow).toHaveCount(0);await page.evaluate(()=>fixture.session.set(fixture.user));await tick();assert.equal(await page.evaluate(()=>fixture.page.csvBatches.batches().length),2);pass('CSV membership is isolated by authenticated account and restored for the original owner');
 await mount();await setRows(['C']);await tick();assert.equal(await page.evaluate(()=>fixture.page.csvBatches.batches().length),2);await follow.click();await tick();await expect(dialog).toContainText('Materia ficticia C');assert.deepEqual(await page.evaluate(()=>fixture.sent),[]);pass('Reload restores exact membership from session storage without replay or fabricating legacy CSVs');
 await page.evaluate(()=>fixture.repo.assignments.update(rows=>rows.map(row=>({...row,status:'VALIDADO',revision:3}))));await tick();await expect(dialog).toHaveCount(0);await expect(follow).toHaveCount(0);pass('Externally loaded/validated assignment leaves active follow-up without another command');
 await setRows(['D','E','F']);await generate(['D','E','F']);await page.evaluate(()=>fixture.setFailure('E'));await dialog.getByRole('button',{name:'Confirmar lote cargado'}).click();await tick();await expect(dialog).toContainText('Resultado desconocido');await expect(dialog.getByRole('button',{name:'Continuar no intentadas'})).toBeDisabled();assert.deepEqual(await page.evaluate(()=>fixture.sent.map(x=>x.targetId)),['D','E']);
 await page.evaluate(()=>fixture.settle());await tick();await dialog.getByRole('button',{name:'Continuar no intentadas'}).click();await tick();assert.deepEqual(await page.evaluate(()=>fixture.sent.map(x=>x.targetId)),['D','E','F']);await expect(dialog).toHaveCount(0);await expect(follow).toHaveCount(0);pass('Partial load preserves unknown E; recovered confirmation continues only F; completed D/E are never resent');
 await setRows(['G','H']);await generate(['G','H']);await page.evaluate(()=>fixture.setRejection('H'));await dialog.getByRole('button',{name:'Confirmar lote cargado'}).click();await tick();await expect(dialog).toContainText('Rechazada / retirada');await expect(dialog).not.toContainText('Materia ficticia G');assert.deepEqual(await page.evaluate(()=>fixture.page.selectedCsv().rows.map(x=>x.assignment.id)),['H']);await page.evaluate(()=>fixture.setRejection(''));await dialog.getByRole('button',{name:'Confirmar lote cargado'}).click();await tick();assert.deepEqual(await page.evaluate(()=>fixture.sent.map(x=>x.targetId)),['D','E','F','G','H','H']);await expect(dialog).toHaveCount(0);pass('Rejected member stays pending; a new explicit confirmation retries only H and retains confirmed G');
 await setRows(['I']);await generate(['I']);
 const downloadsBefore=await page.evaluate(()=>fixture.downloads.length);
 await page.evaluate(async()=>{fixture.page.csvConfirming.set(true);await fixture.page.exportSelectedCsv();fixture.page.csvConfirming.set(false);fixture.page.csvExporting.set(true);await fixture.page.markReviewedBatchAsLoaded();fixture.page.csvExporting.set(false);});await tick();
 assert.equal(await page.evaluate(()=>fixture.downloads.length),downloadsBefore);assert.equal(await page.evaluate(()=>fixture.sent.some(command=>command.targetId==='I')),false);pass('Generating and confirming are mutually exclusive and cannot replace the selected CSV mid-command');
 await page.evaluate(()=>fixture.repo.assignments.set([]));await tick();await expect(follow).toHaveCount(0);await expect(dialog).toHaveCount(0);pass('Deleting the final member removes and closes active follow-up without command or invented completion receipt');
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}catch(e){if(page)await page.screenshot({path:join(out,'failure.png')});throw e;}
finally{if(browser)await browser.close();await writeFile(join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),cases,errors,network,realDataWrites:0,port4225Accessed:false,humanAcceptance:false,scope:'Local mocked provider responses; actual production R04 component/services; no real Moodle upload'},null,2)+'\n');console.log(JSON.stringify({cases,errors,network},null,2));}
