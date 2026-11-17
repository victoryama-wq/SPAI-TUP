import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {writeFileSync,mkdirSync} from 'node:fs';
import {chromium,expect as assertion} from '@playwright/test';
import {root,config,localEnvironment} from '../local/config.mjs';
if(config.firestore!==24080||process.env.SPAI_LOCAL_TEST_SLOT!=='r04-revision')throw Error('Sólo candidata R04 aislada.');
Object.assign(process.env,localEnvironment());
const origin='http://127.0.0.1:4217',version=await fetch(origin+'/demo-version.json').then(r=>r.json()),sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();assert.equal(version.sha,sha);
const require=createRequire(resolve(root,'functions/package.json')),admin=require('firebase-admin'),app=admin.initializeApp({projectId:'demo-spai-tup'},'r04-browser'),db=app.firestore(),get=async p=>(await db.doc(p).get()).data();
assert.equal((await get('demo_escenario/r04')).synthetic,true);
const folder=resolve(root,'docs/evidence/r04-baja-inhabilitada',sha.slice(0,12),'browser');mkdirSync(folder,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true}),contexts=[],cases=[],traffic=[],blocked=[],run=Date.now().toString(36),expect=assertion.configure({timeout:20000});
async function login(email,path){const ctx=await browser.newContext({viewport:{width:1600,height:1050}});contexts.push(ctx);
 await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='127.0.0.1'||![4217,24080,25099,21001,25199].includes(Number(u.port))){blocked.push(u.origin);return route.abort();}traffic.push({method:route.request().method(),path:u.pathname,port:u.port});return route.continue();});
 const p=await ctx.newPage();p.setDefaultTimeout(20000);await p.goto(origin);await p.getByLabel('Cuenta ficticia del emulador').selectOption(email);await p.getByRole('button',{name:'Ingresar a DEMO'}).click();await expect(p.locator('nav')).toBeVisible({timeout:60000});await p.goto(origin+path);return p;
}
async function check(id,fn){try{await fn();cases.push({id,result:'PASS'});console.log('PASS '+id);}catch(e){cases.push({id,result:'FAIL',error:e.message});console.error('FAIL '+id,e.message);}}
const base=await get('asignaciones/r04-revision-a');let coord,systems;
try{
 coord=await login('demo.coordinacion.a@tecplayacar.edu.mx','/asignaciones');systems=await login('demo.sistemas@tecplayacar.edu.mx','/solicitudes');
 await systems.getByRole('button',{name:'Seguimiento de bajas',exact:true}).click();
 for(const [name,result] of [['NO-EXISTE','NO_EXISTE_MOODLE'],['RETIRO','ELIMINACION_CONFIRMADA'],['PENDIENTE','PENDIENTE_VERIFICACION_RETIRO']]){
  await check('R04-UI-'+name,async()=>{
   const id='browser-'+run+'-'+name,moodleId='ui-'+run+'-'+name,subjectName='PRUEBA R04 '+name+' '+run;
   await db.doc('asignaciones/'+id).create({...base,moodleId,normalizedMoodleId:moodleId,subjectName,revision:1,pendingDeletionRequestId:null});
   await coord.getByPlaceholder('ID Moodle, materia, docente, programa, grupo o estado').fill(moodleId);
   const row=coord.locator('tbody tr').filter({hasText:subjectName});await expect(row).toBeVisible();await row.getByRole('button',{name:'Eliminar asignacion',exact:true}).click();
   const requestModal=coord.getByRole('dialog',{name:'Solicitar baja de asignación'});await expect(requestModal.getByRole('button',{name:'Confirmar solicitud de baja'})).toBeDisabled();
   await requestModal.getByLabel('Motivo de solicitud de baja').fill('Solicitud ficticia R04 desde Coordinación '+name);await requestModal.screenshot({path:resolve(folder,name+'-solicitud.png')});
   await requestModal.getByRole('button',{name:'Confirmar solicitud de baja'}).click();await expect(requestModal).toHaveCount(0);await expect(row).toContainText('Baja solicitada');
   await expect(row).toContainText('asignación inhabilitada');await expect(row.getByRole('button',{name:'Editar asignacion',exact:true})).toBeDisabled();await expect(row.getByRole('button',{name:'Eliminar asignacion',exact:true})).toBeDisabled();await row.screenshot({path:resolve(folder,name+'-inhabilitada.png')});
   const pending=await get('asignaciones/'+id),rid=pending.pendingDeletionRequestId;assert.ok(rid);assert.equal(pending.status,'EN_REVISION');
   await systems.getByRole('button',{name:'Actualizar seguimiento',exact:true}).click();
   const table=systems.getByRole('table',{name:'Solicitudes de baja En revisión'});
   const card=table.locator('tbody tr').filter({hasText:moodleId});await expect(card).toBeVisible();await card.getByRole('button',{name:'Verificar y resolver'}).click();
   const modal=systems.getByRole('dialog',{name:'Verificación de baja'});await expect(modal.getByLabel('Resultado de verificación')).toHaveValue('');await expect(modal.getByRole('button',{name:'Aprobar baja recuperable'})).toBeDisabled();
   await expect(modal.getByLabel('ID Moodle verificado')).toHaveCount(0);await expect(modal.locator('.identity-strip')).toContainText(moodleId);
   await modal.getByLabel('Resultado de verificación').selectOption(result);await modal.getByLabel('Motivo de verificación').fill('Declaración ficticia: '+name+' comprobado en simulación R04');
   await modal.locator('input[type=checkbox]').check();await modal.screenshot({path:resolve(folder,name+'-verificacion.png')});
   let navigations=0;const onNav=f=>{if(f===systems.mainFrame())navigations++;};systems.on('framenavigated',onNav);
   if(name==='PENDIENTE'){
    await expect(modal.getByRole('button',{name:'Aprobar baja recuperable'})).toBeDisabled();await modal.getByRole('button',{name:'Guardar seguimiento',exact:true}).click();await expect(modal).toHaveCount(0);await expect(card).toContainText('Pendiente de verificación o retiro');
    const a=await get('asignaciones/'+id),r=await get('solicitudes_baja_r04/'+rid);assert.equal(a.status,'EN_REVISION');assert.equal(a.pendingDeletionRequestId,rid);assert.equal(r.status,'PENDIENTE');
   }else{
    await modal.getByRole('button',{name:'Aprobar baja recuperable',exact:true}).click();await expect(modal).toHaveCount(0);await expect(card).toContainText('Aprobada');await expect(row).toHaveCount(0);
    assert.equal(await get('asignaciones/'+id),undefined);assert.equal((await get('solicitudes_baja_r04/'+rid)).status,'APROBADA');assert.equal((await db.collection('recuperacion_asignaciones').where('requestId','==',rid).get()).size,1);
   }
   assert.equal(navigations,0,'El resultado debe actualizarse sin recarga manual');systems.off('framenavigated',onNav);await card.screenshot({path:resolve(folder,name+'-resultado.png')});
  });
 }
 await check('R04-UI-CERO-CONEXIONES-EXTERNAS',async()=>{assert.equal(blocked.length,0,JSON.stringify(blocked));assert.ok(traffic.some(x=>x.path.endsWith('/r04Command')));});
}finally{
 for(const ctx of contexts)await ctx.close();await browser.close();await app.delete();
 writeFileSync(resolve(folder,'results.json'),JSON.stringify({sha,compilation:version.compilation,at:new Date().toISOString(),cases,traffic,blocked,execution:'AUTOMATED_PLAYWRIGHT_NOT_OWNER_ACCEPTANCE'},null,2));
 console.log(JSON.stringify({total:cases.length,pass:cases.filter(x=>x.result==='PASS').length}));process.exitCode=cases.some(x=>x.result==='FAIL')?1:0;
}
