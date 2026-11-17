// Existing notification markup and reconciliation component, no institutional calls.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
const root=resolve(import.meta.dirname,'../../..'),out=resolve(process.argv[2]);await mkdir(out,{recursive:true});
const appHtml=await readFile(join(root,'src/app/app.component.html'),'utf8');
const list=appHtml.match(/<div class="notifications-list">([\s\S]*?)<\/div>\s*<\/div>/);assert(list);
const entry=`
import '@angular/compiler';
import {Component,signal,provideZonelessChangeDetection} from '@angular/core';
import {bootstrapApplication} from '@angular/platform-browser';
import {EffectReconciliationComponent} from './src/app/features/audit/pages/effect-reconciliation.component';
import {UserSessionService} from './src/app/core/auth/user-session.service';
import {FIREBASE_FUNCTIONS} from './src/app/core/firebase/firebase.tokens';
import {notificationPresentation} from './src/app/core/data/notification-display';
const notification=Object.freeze({id:'fixture-notice',title:'Operación académica confirmada',message:'gtu · COORDINACION_ACADEMICA: r04.delete.request. Ciclo 27-2.',actorName:'gtu',actorRole:'COORDINACION_ACADEMICA',actorArea:'',r03EventId:'fixture-event',emailStatus:'PENDIENTE_VALIDACION_EXTERNA',emailAttempts:0,emailError:'Transporte real no autorizado.'});
const calls=[],opened=[];globalThis.responseMode='disabled';
globalThis.fakeCallable=async payload=>{calls.push(payload);if(globalThis.responseMode==='disabled')throw Object.assign(new Error('PUBLICACION_NO_PREPARADA: conciliación no habilitada.'),{code:'functions/failed-precondition'});if(globalThis.responseMode==='network')throw Object.assign(new Error('INTERNAL_TRANSPORT_DETAIL'),{code:'functions/unavailable'});return {data:{entries:[]}};};
@Component({selector:'spai-notice-fixture',imports:[EffectReconciliationComponent],template:${JSON.stringify('<div class="notifications-menu"><strong>Notificaciones</strong><div class="notifications-list">'+list[1]+'</div></div><spai-effect-reconciliation/>')}})
class Fixture {readonly notificationPresentation=notificationPresentation;readonly unreadSystemNotifications=()=>[notification];isNotificationUnread=()=>true;openNotification=n=>opened.push(n.id);}
bootstrapApplication(Fixture,{providers:[provideZonelessChangeDetection(),{provide:FIREBASE_FUNCTIONS,useValue:{}},{provide:UserSessionService,useValue:{session:signal({authUid:'fixture-systems',appUser:{baseRole:'ADMIN_GENERAL',status:'Activo'}})}}]}).then(app=>globalThis.fixture={app,calls,opened,notification,notificationPresentation});
`;
const compiled=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'r04-notices-fixture.ts',loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',target:'chrome120',tsconfigRaw:{compilerOptions:{experimentalDecorators:true,useDefineForClassFields:false}},plugins:[{name:'real-markup-fake-callable-boundary',setup(b){b.onLoad({filter:/\.component\.ts$/},async args=>{
 let source=(await readFile(args.path,'utf8')).replaceAll('\r\n','\n');
 for(const m of [...source.matchAll(/templateUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'template: '+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8')));
 for(const m of [...source.matchAll(/styleUrl:\s*'([^']+)'/g)])source=source.replace(m[0],'styles: ['+JSON.stringify(await readFile(resolve(dirname(args.path),m[1]),'utf8'))+']');
 if(args.path.endsWith('effect-reconciliation.component.ts'))source=source.replace("import { httpsCallable } from 'firebase/functions';","const httpsCallable=(...args:unknown[])=>globalThis.fakeCallable;");
 return {contents:source,loader:'ts',resolveDir:dirname(args.path)};
});}}]});
let browser,page;const cases=[],errors=[],network=[];const record=name=>cases.push({name,status:'PASS'});
try{
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});await context.route('**/*',r=>{network.push(r.request().url());return r.abort();});
 page=await context.newPage();page.on('pageerror',e=>errors.push(e.stack));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.setContent('<spai-notice-fixture/>');
 await page.addStyleTag({content:(await readFile(join(root,'src/styles.css'),'utf8')).replace(/@import[^;]+;/g,'')+'\n'+await readFile(join(root,'src/app/app.component.css'),'utf8')+'\n.notifications-menu{position:relative!important;top:auto!important;right:auto!important;margin:20px;}'});
 await page.addScriptTag({content:compiled.outputFiles[0].text});await page.waitForFunction(()=>!!globalThis.fixture);
 const notification=page.getByRole('menuitem'),panel=page.locator('spai-effect-reconciliation');
 await expect(notification).toContainText('Solicitud de baja de asignación');await expect(notification).toContainText('gtu (Coordinación académica) solicitó la baja de una asignación del ciclo 27-2.');
 assert(!/r04\.|COORDINACION_|PENDIENTE_|Intentos:|Transporte/.test(await notification.innerText()));
 await notification.click();assert.deepEqual(await page.evaluate(()=>fixture.opened),['fixture-notice']);
 const formats=await page.evaluate(()=>{
  const n=fixture.notification,format=fixture.notificationPresentation;
  return {resolve:format({...n,message:n.message.replace('r04.delete.request','r04.delete.resolve')}),unknown:format({...n,message:n.message.replace('r04.delete.request','future.unknown')}),plain:format({...n,r03EventId:undefined,title:'Aviso existente',message:'Mensaje legible conservado.'}),correctedId:format({...n,title:'Corrección de ID Moodle',message:'gtu · 27-2: A → B. Seguimiento en Solicitudes.'}),original:n};
 });
 assert(!/aprob|eliminad|confirmad/i.test(formats.resolve.message));assert(!formats.unknown.message.includes('future.unknown'));assert.equal(formats.plain.message,'Mensaje legible conservado.');assert.equal(formats.correctedId.message,'gtu · 27-2: A → B. Seguimiento en Solicitudes.');assert.equal(formats.original.emailStatus,'PENDIENTE_VALIDACION_EXTERNA');assert(formats.original.message.includes('r04.delete.request'));
 record('Notification uses captured actor and readable action, preserves historical data/click binding and never infers approval, Moodle action or email delivery');
 await expect(panel.getByRole('status')).toContainText('Conciliación no habilitada');await expect(panel.getByRole('alert')).toHaveCount(0);await expect(panel.getByRole('checkbox')).toHaveCount(0);await expect(panel).not.toContainText('No hay operaciones que coincidan');await expect(panel).not.toContainText('PUBLICACION_NO_PREPARADA');
 await panel.getByRole('button',{name:'Comprobar disponibilidad'}).click();await expect(panel.getByRole('status')).toContainText('Conciliación no habilitada');
 assert.deepEqual(await page.evaluate(()=>fixture.calls),[{action:'list'},{action:'list'}]);await page.screenshot({path:join(out,'notices-desktop.png'),fullPage:true});
 await page.setViewportSize({width:820,height:1180});await page.screenshot({path:join(out,'notices-tablet.png'),fullPage:true});
 record('Disabled capability is an explanatory state, with no resolve action, misleading empty result or activation call');
 await page.evaluate(()=>globalThis.responseMode='network');await panel.getByRole('button',{name:'Comprobar disponibilidad'}).click();await expect(panel.getByRole('alert')).toContainText('No se pudo consultar');await expect(panel).not.toContainText('INTERNAL_TRANSPORT_DETAIL');await expect(panel).not.toContainText('No hay operaciones que coincidan');
 await page.evaluate(()=>globalThis.responseMode='available');await panel.getByRole('button',{name:'Actualizar seguimiento'}).click();await expect(panel.getByRole('alert')).toHaveCount(0);await expect(panel).toContainText('No hay operaciones que coincidan');await expect(panel.getByRole('checkbox')).toBeVisible();
 assert((await page.evaluate(()=>fixture.calls)).every(c=>c.action==='list'));
 record('Communication failure remains distinct from disabled capability and a successful empty query; all fake calls are read-only list');
 assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
}catch(e){if(page)await page.screenshot({path:join(out,'failure.png'),fullPage:true});throw e;}
finally{if(browser)await browser.close();await writeFile(join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),cases,errors,network,realDataWrites:0,port4225Accessed:false,humanAcceptance:false},null,2)+'\n');console.log(JSON.stringify({cases,errors,network},null,2));}
