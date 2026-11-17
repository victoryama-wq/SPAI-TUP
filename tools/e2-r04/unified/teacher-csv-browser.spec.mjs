// Original R04 teacher panel + repository CSV method; entirely fictitious transport.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
const root=resolve(import.meta.dirname,'../../..'),out=resolve(process.argv[2]);await mkdir(out,{recursive:true});
const entry=`
import 'zone.js';
import '@angular/compiler';
import {signal,provideZoneChangeDetection} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {TeachersPageComponent} from './src/app/features/teachers/pages/teachers-page.component.r04';
import {TeachersRepository} from './src/app/features/teachers/data/teachers.repository';
import {UsersRepository} from './src/app/features/users/data/users.repository';
import {ModulePermissionService} from './src/app/features/users/data/module-permission.service';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {AuditLogRepository} from './src/app/core/data/audit-log.repository';
import {SystemNotificationsRepository} from './src/app/core/data/system-notifications.repository';
import {CyclesRepository} from './src/app/features/cycles/data/cycles.repository';
import {SystemRequestsRepository} from './src/app/features/system-requests/data/system-requests.repository';
import {ConfirmationDialogService} from './src/app/shared/confirmation/confirmation-dialog.service';
const profile=(id,role,name)=>({id,authUid:id,email:id+'@fixture.invalid',name,role,baseRole:role,status:'Activo',permissionSchemaVersion:2,assignedPrograms:[],scope:{programs:[],cycles:['*'],teachers:[],fields:[]},permissions:{docentes:'EDIT',asignaciones:'NONE'}});
const systems=profile('systems','ADMIN_GENERAL','Sistemas ficticio'),intake=profile('intake','ALTA_DOCENTES','Alta ficticia'),coord=profile('coord','COORDINACION_ACADEMICA','Coordinación ficticia');
const users=signal([systems,intake,coord]),session=signal({authUid:systems.id,appUser:systems}),teachers=signal([]),commands=[],receipts=new Map();let loseSecond=true;
const repo=Object.create(TeachersRepository.prototype);
Object.assign(repo,{teachers,ready:()=>true,readState:()=> 'ready',teachersReadError:signal(''),readMessage:()=>'',c05:{importTeacherCsv:async input=>{
 commands.push(structuredClone(input));
 if(receipts.has(input.operationId))return receipts.get(input.operationId);
 const result={state:'CONFIRMED',id:input.id,operation:'CREAR',updatedAt:'2026-11-17T20:00:00.000Z',receiptId:'fixture-'+input.operationId};
 receipts.set(input.operationId,result);
 teachers.update(rows=>[...rows,{id:input.id,...input.values,normalizedName:input.values.fullName.toLowerCase(),moodleUser:input.id,normalizedMoodleUser:input.id,origin:'CSV',createdBy:'systems',createdByName:systems.name,createdByRole:systems.baseRole,createdByPrograms:[],createdAt:result.updatedAt,updatedAt:result.updatedAt,notes:'',
 assignedCoordinatorIds:input.responsibleIds.filter(id=>id==='coord'),assignedCoordinatorNames:input.responsibleIds.includes('coord')?[coord.name]:[],
 assignedIntakeIds:input.responsibleIds.filter(id=>id==='intake'),assignedIntakeNames:input.responsibleIds.includes('intake')?[intake.name]:[]}]);
 if(input.id==='fixture-second'&&loseSecond){loseSecond=false;throw Error('Respuesta perdida ficticia');}
 return result;
 }}});
bootstrapApplication(TeachersPageComponent,{providers:[provideZoneChangeDetection(),
 {provide:TeachersRepository,useValue:repo},{provide:UsersRepository,useValue:{users}},
 {provide:UserSessionService,useValue:{session}},{provide:ModulePermissionService,useValue:new ModulePermissionService()},
 {provide:CyclesRepository,useValue:{activeCycle:signal({id:'fiction',code:'29-2',status:'Captura'}),contextReady:()=>true,captureMessage:()=>''}},
 {provide:AuditLogRepository,useValue:{register:()=>{throw Error('Client audit must not substitute server receipt');}}},
 {provide:SystemNotificationsRepository,useValue:{}},{provide:SystemRequestsRepository,useValue:{}},{provide:ConfirmationDialogService,useValue:{confirm:async()=>false}}
]}).then(app=>globalThis.fixture={app,users,session,teachers,commands,receipts,intake,coord,systems,component:app.components[0].instance});
`;
const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'teacher-csv-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'original-panel-with-fictional-services',setup(b){
 b.onResolve({filter:/environments\/environment$/},args=>({path:resolve(root,'src/environments/environment.prod.ts')}));
 b.onLoad({filter:/teachers-page\.component\.r04\.ts$/},async args=>{
 let source=(await readFile(args.path,'utf8')).replaceAll('\r\n','\n').replace(/providers:\s*\[[\s\S]*?\],/,'');
 for(const m of [...source.matchAll(/templateUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'template: '+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8')));
 for(const m of [...source.matchAll(/styleUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'styles: ['+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8'))+']');
 return {contents:source,loader:'ts',resolveDir:dirname(args.path)};
 });
}}]});
let browser,page;const errors=[],network=[],cases=[];const pass=name=>cases.push({name,state:'PASS'});
const csv=(header='responsable_docente')=>'nombre_completo,usuario_moodle,estatus,correo,'+header+'\nDOCENTE PRIMERO,fixture-first,ACTIVO,fixture-first@tecplayacar.edu.mx,intake@fixture.invalid\nDOCENTE SEGUNDO,fixture-second,PENDIENTE,fixture-second@tecplayacar.edu.mx,coord@fixture.invalid\n';
try{
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});await context.route('**/*',route=>{network.push(route.request().url());return route.abort();});page=await context.newPage();page.on('pageerror',e=>errors.push(e.stack));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.setContent('<spai-teachers-page/>');await page.addStyleTag({content:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')});await page.addScriptTag({content:compiled.outputFiles[0].text});await page.waitForFunction(()=>globalThis.fixture);
 await page.locator('input[type=file]').setInputFiles({name:'docentes-ficticios.csv',mimeType:'text/csv',buffer:Buffer.from(csv())});
 await expect(page.locator('.preview-actions')).toContainText('2 validas');await expect(page.locator('section[aria-label="Carga CSV de docentes"]')).toContainText('Alta de Docentes');
 const payload=await page.evaluate(()=>fixture.component.previewRows.map(r=>r.payload));assert.deepEqual(payload.map(p=>p.csvResponsibleIds),[['intake'],['coord']]);assert(payload.every(p=>p.createdBy==='systems'&&p.csvExpectedUpdatedAt===null&&p.csvOperationId));
 await page.screenshot({path:join(out,'csv-responsibles-desktop.png'),fullPage:true});pass('Original CSV file input accepts Intake and Coordination emails, preview retains importer and distinct operation IDs');
 const aliases=await page.evaluate(text=>fixture.component.createPreviewRows(fixture.component.parseCsvRows(text)).map(r=>r.observations),csv('coordinador_responsable'));assert.deepEqual(aliases,[[],[]]);
 const ambiguities=await page.evaluate(()=>{
  const p=fixture.intake;fixture.users.update(rows=>[...rows,{...p,id:'same-name',authUid:'same-name',email:'other@fixture.invalid'}]);
  const result=fixture.component.resolveCsvCoordinatorAssignments(['Alta ficticia']);fixture.users.update(rows=>rows.filter(p=>p.id!=='same-name'));return result;
 });assert.deepEqual(ambiguities,[]);pass('Legacy coordinator column remains valid; ambiguous names are rejected rather than silently choosing a person');
 await page.getByRole('button',{name:'Guardar válidas pendientes',exact:true}).click();await expect(page.locator('.import-panel .has-errors')).toContainText('1 filas confirmadas');
 assert.equal((await page.evaluate(()=>fixture.commands)).length,2);await expect(page.locator('.preview-actions')).toContainText('1 validas');
 await page.getByRole('button',{name:'Guardar válidas pendientes',exact:true}).click();await expect(page.locator('.import-panel')).toContainText('1 docentes creados');
 const calls=await page.evaluate(()=>fixture.commands);assert.equal(calls.length,3);assert.equal(calls[1].operationId,calls[2].operationId);assert.equal(calls[0].id,'fixture-first');assert.equal(calls[2].id,'fixture-second');assert.equal(await page.evaluate(()=>fixture.receipts.size),2);
 pass('Partial result identifies confirmed row; retry excludes it and reuses exact operation ID of uncertain row without a duplicate');
 await page.evaluate(()=>fixture.session.set({authUid:fixture.intake.id,appUser:fixture.intake}));
 await expect(page.getByRole('button',{name:'Mis docentes',exact:true})).toBeVisible();await page.getByRole('button',{name:'Mis docentes',exact:true}).click();
 await expect(page.locator('section[aria-label="Tabla de docentes"]')).toContainText('DOCENTE PRIMERO');await expect(page.locator('section[aria-label="Tabla de docentes"]')).not.toContainText('DOCENTE SEGUNDO');
 const scope=await page.evaluate(()=>{const c=fixture.component,rows=fixture.teachers();return {own:c.canEditTeacher(rows[0]),foreign:c.canEditTeacher(rows[1]),validate:c.canChangeTeacherStatus('VALIDADO'),remove:c.canDeleteTeacher(rows[0]),assignments:fixture.session().appUser.permissions.asignaciones,creator:rows[0].createdBy};});
 assert.deepEqual(scope,{own:true,foreign:false,validate:false,remove:false,assignments:'NONE',creator:'systems'});pass('Linked Intake sees own list and ordinary edit only; foreign edit, validation, logical withdrawal and assignments stay denied');
 await page.setViewportSize({width:900,height:1100});await page.screenshot({path:join(out,'csv-intake-tablet.png'),fullPage:true});
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);pass('Desktop/tablet original panel renders without page errors or external calls');
}catch(e){if(page)await page.screenshot({path:join(out,'failure.png'),fullPage:true});cases.push({name:'CSV browser checks',state:'FAIL',error:e.stack});process.exitCode=1;}
finally{if(browser)await browser.close();await writeFile(join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',cases,errors,network,realDataWrites:0,port4225Accessed:false,humanAcceptance:false},null,2)+'\n');console.log(JSON.stringify({cases,errors,network},null,2));}
