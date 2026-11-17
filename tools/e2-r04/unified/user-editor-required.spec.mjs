// Diagnose the existing R01 editor with fictitious identities; never call Firebase.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
const root=resolve(import.meta.dirname,'../../..'),out=resolve(process.argv[2]);await mkdir(out,{recursive:true});
const entry=`
import '@angular/compiler';
import {signal,provideZonelessChangeDetection} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import './src/app/features/assignments/pages/assignments-page.component';
import {SecurityConsoleComponent} from './src/app/features/users/components/security-console.component';
import {SecurityService} from './src/app/features/users/data/security.service';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {CyclesRepository} from './src/app/features/cycles/data/cycles.repository';
const actor={id:'fixture-admin',authUid:'fixture-admin',name:'Sistemas ficticio',email:'fixture-admin@example.invalid',role:'Sistemas',baseRole:'ADMIN_GENERAL',status:'Activo',permissionSchemaVersion:2,revision:1};
const target={id:'fixture-gtu',authUid:'fixture-gtu',name:'GTU ficticio',email:'fixture-gtu@example.invalid',role:'Coordinación Académica',baseRole:'COORDINACION_ACADEMICA',status:'Activo',permissionSchemaVersion:2,revision:1,permissions:{asignaciones:'EDIT',solicitudes:'EDIT',usuarios:'NONE',ciclos:'NONE',bitacora:'NONE'},scope:{programs:[],cycles:['*'],teachers:[],fields:[]},assignedPrograms:[],capabilities:[]};
const directory={usuarios:[actor,target],roles_personalizados:[],delegaciones:[],asignaciones_roles:[],revisiones_roles:[]},commands=[];
bootstrapApplication(SecurityConsoleComponent,{providers:[provideZonelessChangeDetection(),
 {provide:UserSessionService,useValue:{session:signal({authUid:actor.id,appUser:actor})}},
 {provide:SecurityService,useValue:{directory:async()=>directory,command:async c=>{commands.push(c);throw Error('No write allowed');}}},
 {provide:CyclesRepository,useValue:{ready:()=>true,readState:()=> 'ready',cycles:signal([{id:'fixture-cycle',code:'29-2',status:'Captura'}])}}
]}).then(app=>globalThis.fixture={app,target,commands});`;
const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'user-editor-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'actual-editor-with-in-memory-services',setup(b){b.onLoad({filter:/\.component\.ts$/},async args=>{
 let source=(await readFile(args.path,'utf8')).replaceAll('\r\n','\n');
 for(const m of [...source.matchAll(/templateUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'template: '+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8')));
 for(const m of [...source.matchAll(/styleUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'styles: ['+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8'))+']');
 if(args.path.endsWith('cycle-scope-picker.component.ts')){
  source="import {Input,Output} from '@angular/core';\n"+source;
  for(const p of ['selected','canGrantGlobal','disabled'])source=source.replace('readonly '+p+' = input','@Input({isSignal:true}) readonly '+p+' = input');
  source=source.replace('readonly selectionChange = output','@Output() readonly selectionChange = output');
 }
 return {contents:source,loader:'ts',resolveDir:dirname(args.path)};
});}}]});
let browser,page;const errors=[],network=[],cases=[];
try{
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
 await context.route('**/*',r=>{network.push(r.request().url());return r.abort();});page=await context.newPage();page.on('pageerror',e=>errors.push(e.stack));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.setContent('<spai-security-console/>');await page.addStyleTag({content:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')});await page.addScriptTag({content:compiled.outputFiles[0].text});
 await page.waitForFunction(()=>globalThis.fixture&&ng.getComponent(document.querySelector('spai-security-console')).directoryState()==='ready');
 await page.getByRole('row').filter({hasText:'fixture-gtu@example.invalid'}).getByRole('button',{name:'Editar',exact:true}).click();
 // esbuild JIT omits viewChild compilation; open the existing rendered native dialog in this fixture only.
 await page.locator('dialog').evaluate(d=>d.showModal());
 const next=page.getByRole('button',{name:'Revisar y confirmar',exact:true});await expect(next).toBeDisabled();
 const invalid=await page.locator('#security-editor').evaluate(f=>{const ngForm=ng.getDirectives(f).find(d=>d.form);return Object.entries(ngForm.form.controls).filter(([,c])=>c.invalid).map(([name,c])=>({name,errors:c.errors}));});
 assert.deepEqual(invalid,[{name:'area',errors:{required:true}}]);cases.push({name:'Existing migrated profile without area disables review solely because area is required',status:'PASS',invalid});
 await page.getByLabel('Programas (claves separadas por coma)').fill('ADEM');await expect(next).toBeDisabled();
 await page.getByLabel('Área institucional real').fill('Sistemas');await expect(next).toBeEnabled();
 await page.screenshot({path:join(out,'editor-completed-fictional.png'),fullPage:true});
 await next.click();await expect(page.getByRole('heading',{name:'Confirmar cambio de acceso'})).toBeVisible();
 const draft=await page.evaluate(()=>ng.getComponent(document.querySelector('spai-security-console')).confirmation.command);
 assert.equal(draft.action,'saveUser');assert.deepEqual(draft.value.scope.programs,['ADEM']);assert.deepEqual(draft.value.assignedPrograms,['ADEM']);assert.equal(draft.value.baseRole,'COORDINACION_ACADEMICA');assert.equal(draft.value.permissions.usuarios,'NONE');assert.deepEqual(draft.value.scope.cycles,['*']);
 assert.deepEqual(await page.evaluate(()=>fixture.commands),[]);cases.push({name:'Typing ADEM and the real area enables review; program representations agree, role/cycles/denials preserved; no confirmation or service writes',status:'PASS'});
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}catch(e){if(page)await page.screenshot({path:join(out,'failure.png'),fullPage:true});throw e;}
finally{if(browser)await browser.close();await writeFile(join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',cases,errors,network,realDataWrites:0,productionSourceModified:false,humanAcceptance:false},null,2)+'\n');console.log(JSON.stringify({cases,errors,network},null,2));}
