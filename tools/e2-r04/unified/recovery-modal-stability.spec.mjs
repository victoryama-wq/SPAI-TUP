// Actual R04 recovery component/styles; controlled time and fictitious services only.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
const root=resolve(import.meta.dirname,'../../..'),out=resolve(process.argv[2]),baseline=process.argv.includes('--baseline');
await mkdir(out,{recursive:true});
const entry=`
import '@angular/compiler';
import {signal,provideZonelessChangeDetection} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {provideRouter,withDisabledInitialNavigation} from '@angular/router';
import './src/app/features/assignments/pages/assignments-page.component';
import {AssignmentRecoveryPageComponent} from './src/app/features/audit/pages/assignment-recovery-page.component';
import {R04RecoveryService} from './src/app/core/data/r04-recovery.service';
import {UserSessionService} from './src/app/core/auth/user-session.service';
const actor={authUid:'fixture-systems',appUser:{id:'fixture-systems',baseRole:'ADMIN_GENERAL',role:'Sistemas',status:'Activo',permissionSchemaVersion:2,scope:{programs:['*'],cycles:['*']}}};
const session=signal(actor),pending=[],commands=[];
const record={id:'fixture-archive',assignmentId:'fixture-assignment',moodleId:'FICTICIO-MODAL',subjectName:'Materia ficticia',cycle:'29-2',group:'29-2 FICT 11 01',state:'RECOVERABLE',revision:1,deletedAt:'2026-11-16T00:00:00Z',deletedByName:'Sistemas ficticio',deletedReason:'Caso local de estabilidad',restoreBefore:'2026-12-16T00:00:00Z',restoredAt:null,retirementStatus:null};
const detail={record:{...record,generation:'fixture-generation',requestId:'fixture-request',snapshot:{moodleId:record.moodleId,status:'EN_REVISION',revision:1,teacherName:'Docente ficticio'}},readAccess:{generation:'fixture-generation',revision:1,fingerprint:'fixture-fingerprint',epoch:1},archiveHash:'fixture-hash',cycleRevision:1,cycleStatus:'Captura',academicAllowed:true,restoreBlockedReason:'',retirement:null,retirementBlockedReason:''};
const noWrite=name=>async()=>{commands.push(name);throw Error('Unexpected effect: '+name);};
const flow={records:signal([record]),error:signal(''),notice:signal(''),loading:signal(false),ready:signal(true),busy:signal(false),unknown:signal(null),refresh:async()=>{},detail:async()=>structuredClone(detail),checkDetail:async d=>new Promise((resolve,reject)=>pending.push({resolve,reject,binding:d.readAccess})),restore:noWrite('restore'),destroyLocal:noWrite('destroy'),confirmRetirement:noWrite('retirement'),query:noWrite('query'),retry:noWrite('retry')};
bootstrapApplication(AssignmentRecoveryPageComponent,{providers:[provideZonelessChangeDetection(),provideRouter([],withDisabledInitialNavigation()),{provide:UserSessionService,useValue:{session}},{provide:R04RecoveryService,useValue:flow}]}).then(app=>globalThis.fixture={app,flow,actor,session,pending,commands});
`;
const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'recovery-modal-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'actual-component-fictitious-read-services',setup(b){
 b.onLoad({filter:/[\\/]environments[\\/]environment\.ts$/},()=>({contents:'export const environment = '+JSON.stringify({mode:'production',production:true,r04FirebasePrepared:true,demoAccounts:[],firebase:{projectId:'spai-6ef68'}}),loader:'ts'}));
 b.onLoad({filter:/\.component\.ts$/},async args=>{
  let source=(await readFile(args.path,'utf8')).replaceAll('\r\n','\n');
  for(const m of [...source.matchAll(/templateUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'template: '+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8')));
  for(const m of [...source.matchAll(/styleUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'styles: ['+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8'))+']');
  // esbuild does not emit Angular signal-query metadata. Resolve the same
  // ElementRef using a JIT ViewChild setter; production behavior is unchanged.
  if(args.path.endsWith('assignment-recovery-page.component.ts'))source="import {ViewChild} from '@angular/core';\n"+source.replace("readonly dialog=viewChild<ElementRef<HTMLDialogElement>>('recoveryDialog');","readonly dialog=signal<ElementRef<HTMLDialogElement>|undefined>(undefined); @ViewChild('recoveryDialog') set fixtureDialog(value:ElementRef<HTMLDialogElement>|undefined){this.dialog.set(value);}");
  return {contents:source,loader:'ts',resolveDir:dirname(args.path)};
 });
}}]});
let browser,page;const cases=[],errors=[],network=[];
const record=name=>cases.push({name,status:'PASS'});
try{
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
 await context.route('**/*',r=>{network.push(r.request().url());return r.abort();});page=await context.newPage();page.on('pageerror',e=>errors.push(e.stack));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.clock.install({time:new Date('2026-11-17T00:00:00Z')});
 await page.setContent('<spai-assignment-recovery/>');await page.addStyleTag({content:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')});await page.addScriptTag({content:compiled.outputFiles[0].text});
 await page.waitForFunction(()=>!!globalThis.fixture);
 const component=()=>ng.getComponent(document.querySelector('spai-assignment-recovery'));
 const dialog=page.getByRole('dialog',{name:'Asignación eliminada'}),content=dialog.locator('.private-detail');
 const tick=async()=>{await page.evaluate(()=>fixture.app.tick());};
 const advance=async ms=>{await page.clock.runFor(ms);await tick();};
 const pending=()=>page.evaluate(()=>fixture.pending.length);
 const resolveCheck=async value=>{await page.evaluate(v=>{const p=fixture.pending.shift();if(!p)throw Error('No pending check');p.resolve(v||{checkedAt:Date.now(),validForMs:6000});},value);await tick();};
 const open=async()=>{await page.getByRole('button',{name:'Ver detalle de asignación eliminada'}).click();await expect(dialog).toBeVisible();assert.equal(await pending(),1);await expect(content).toHaveCount(0);await resolveCheck();await expect(content).toBeVisible();};
 await open();
 await dialog.getByRole('combobox').selectOption('restore');await dialog.getByLabel('Motivo de restauración').fill('Consulta ficticia sin confirmar');await dialog.getByRole('checkbox').check();
 const textarea=dialog.getByLabel('Motivo de restauración');await textarea.focus();
 await dialog.locator('.modal-body').evaluate(e=>e.scrollTop=e.scrollHeight);
 await page.evaluate(()=>{globalThis.retainedTextarea=document.querySelector('dialog textarea');globalThis.retainedSelector=document.querySelector('dialog select');});
 const before=await dialog.boundingBox(),scrollBefore=await dialog.locator('.modal-body').evaluate(e=>e.scrollTop);
 await advance(3050);assert.equal(await pending(),1);
 if(baseline){
  await expect(content).toBeHidden();await expect(dialog.getByRole('combobox')).toHaveCount(0);await page.screenshot({path:join(out,'baseline-hidden.png')});
  record('Reproduced: routine access heartbeat hides the private content and removes the action selector');
 }else{
  await expect(content).toBeVisible();await expect(dialog.getByRole('combobox')).toHaveValue('restore');await expect(textarea).toHaveValue('Consulta ficticia sin confirmar');await expect(textarea).toBeFocused();
  await expect(dialog.getByRole('button',{name:'Restaurar asignación',exact:true})).toBeDisabled();
  assert.deepEqual(await dialog.boundingBox(),before);assert.equal(await dialog.locator('.modal-body').evaluate(e=>e.scrollTop),scrollBefore);
  assert(await page.evaluate(()=>retainedTextarea===document.querySelector('dialog textarea')&&retainedSelector===document.querySelector('dialog select')));
  await page.screenshot({path:join(out,'renewal-desktop.png')});
  await page.evaluate(()=>ng.getComponent(document.querySelector('spai-assignment-recovery')).restore());assert.deepEqual(await page.evaluate(()=>fixture.commands),[]);
  await resolveCheck();await expect(dialog.getByRole('button',{name:'Restaurar asignación',exact:true})).toBeEnabled();
  for(let i=0;i<2;i++){await advance(3050);await expect(content).toBeVisible();await expect(textarea).toBeFocused();await resolveCheck();}
  record('Repeated valid renewals preserve modal size, content, DOM, focus, scroll, selected action and text; effect blocked during a pending check');
  await page.setViewportSize({width:820,height:1180});await advance(3050);await expect(content).toBeVisible();assert(await dialog.evaluate(e=>e.getBoundingClientRect().left>=0&&e.getBoundingClientRect().right<=innerWidth));await page.screenshot({path:join(out,'renewal-tablet.png')});await resolveCheck();
  record('Tablet keeps the same visible modal within the viewport during renewal');
  // Holding a renewal cannot extend the last confirmed access interval.
  await advance(3050);assert.equal(await pending(),1);await advance(3050);await expect(content).toHaveCount(0);await expect(dialog.getByRole('alert')).toContainText('revalidar');await resolveCheck();await expect(content).toHaveCount(0);
  record('A stalled renewal expires within the last confirmed six-second interval; its late response cannot resurrect content');
  const retry=async()=>{await dialog.getByRole('button',{name:'Reintentar consulta privada'}).click();assert.equal(await pending(),1);await expect(content).toHaveCount(0);await resolveCheck();await expect(content).toBeVisible();};
  for(const code of ['COPY_RESERVED','COPY_VIEW_CHANGED','permission-denied']){
   await retry();await advance(3050);await page.evaluate(code=>fixture.pending.shift().reject(Object.assign(new Error(code),{code})),code);await tick();await expect(content).toHaveCount(0);await expect(dialog.getByRole('alert')).toBeVisible();
  }
  record('Reservation, generation change and revoked authorization each clear private content and actions');
  await retry();await advance(3050);await context.setOffline(true);await expect(content).toHaveCount(0);await context.setOffline(false);await resolveCheck();await expect(content).toHaveCount(0);
  record('Offline clears immediately; an old successful reply does not restore private data');
  await retry();await advance(3050);await dialog.getByRole('button',{name:'Cerrar recuperación'}).click();await expect(dialog).toBeHidden();await resolveCheck();await expect(dialog).toBeHidden();assert.equal(await pending(),0);
  await open();await page.evaluate(()=>fixture.session.set({...fixture.actor,appUser:{...fixture.actor.appUser,status:'Inactivo'}}));await tick();await expect(dialog).toHaveCount(0);
  record('X closes during renewal and ignores late delivery; a real profile change removes the modal');
  assert.deepEqual(await page.evaluate(()=>fixture.commands),[]);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}catch(e){if(page)await page.screenshot({path:join(out,'failure.png'),fullPage:true});throw e;}
finally{
 if(browser)await browser.close();const files=await Promise.all(['ts','html','css'].map(async ext=>{const path='src/app/features/audit/pages/assignment-recovery-page.component.'+ext;return{path,sha256:createHash('sha256').update(await readFile(join(root,path))).digest('hex')};}));
 await writeFile(join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),baseline,cases,errors,network,files,realDataWrites:0,port4225Accessed:false,humanAcceptance:false},null,2)+'\n');console.log(JSON.stringify({baseline,cases,errors,network},null,2));
}
