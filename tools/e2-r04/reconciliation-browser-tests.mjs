import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { config, localEnvironment, root } from '../local/config.mjs';

assert.equal(process.env.SPAI_LOCAL_TEST_SLOT,'r04-conciliation');
assert.equal(config.firestore,25080);
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC,'true');
Object.assign(process.env,localEnvironment());
const origin='http://127.0.0.1:4218', version=await fetch(origin+'/demo-version.json').then(r=>r.json());
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
assert.equal(version.sha,sha);assert.equal(version.scenario,'r04-conciliation');
const require=createRequire(resolve(root,'functions/package.json')),admin=require('firebase-admin');
const app=admin.initializeApp({projectId:config.projectId},'r04-14-browser'),db=app.firestore();
const get=async path=>(await db.doc(path).get()).data();
assert.equal((await get('demo_escenario/r04-14')).slot,'r04-conciliation');
const browser=await chromium.launch({channel:'msedge',headless:true});
const results=[],blocked=new Set(),contexts=[];
const folder=resolve(root,'docs/evidence/r04-14',sha.slice(0,12),'browser');
mkdirSync(folder,{recursive:true});
const id='r04-14-navegador', rowPath='asignaciones/'+id, requestPath='solicitudes_sistemas/id-'+id;
const check=expect.configure({timeout:25000});
let page, modal, row;
async function test(id,fn){
  try{await fn();results.push({id,result:'PASS'});}
  catch(error){results.push({id,result:'FAIL',error:error.message});process.exitCode=1;}
  console.log(JSON.stringify(results.at(-1)));
}
try{
  const ctx=await browser.newContext({viewport:{width:1650,height:1000}});contexts.push(ctx);
  await ctx.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='127.0.0.1'||![4218,25080,26099,22001,26199].includes(+u.port)){
      blocked.add(u.origin);return route.abort();
    }
    return route.continue();
  });
  page=await ctx.newPage();
  const before=await get(rowPath), request=await get(requestPath);
  assert.equal(before.moodleRetirement.requiresReconciliation,true);
  await test('R04-14-UI-01-MODAL-CANCELACION-Y-CONFIRMACION-EXPLICITA',async()=>{
    await page.goto(origin);
    await page.getByLabel('Cuenta ficticia del emulador').selectOption('demo.sistemas@tecplayacar.edu.mx');
    await page.getByRole('button',{name:'Ingresar a DEMO'}).click();
    await check(page.locator('nav')).toBeVisible({timeout:60000});
    await page.goto(origin+'/moodle?tab=lotes');
    row=page.locator('tbody tr').filter({hasText:id});
    await check(row).toBeVisible();
    await check(row.getByRole('checkbox')).toBeDisabled();
    await row.getByRole('button',{name:'Conciliar tras restaurar'}).click();
    modal=page.getByRole('dialog',{name:'Conciliación tras restaurar'});
    await check(modal).toBeVisible();
    assert.equal(await modal.evaluate(d=>d.matches(':modal')),true,'El diálogo debe quedar sobre el encabezado fijo de SPAI.');
    await page.setViewportSize({width:390,height:520});
    const layout=await modal.evaluate(d=>{
      const close=d.querySelector('.close-action'), footer=d.querySelector('.modal-actions'), body=d.querySelector('.r04-restoration-body');
      const c=close.getBoundingClientRect(), f=footer.getBoundingClientRect();
      return {closeAccessible:close.contains(document.elementFromPoint(c.x+c.width/2,c.y+c.height/2)),
        footerVisible:f.bottom<=window.innerHeight,bodyScrolls:body.scrollHeight>body.clientHeight};
    });
    assert.deepEqual(layout,{closeAccessible:true,footerVisible:true,bodyScrolls:true});
    await page.setViewportSize({width:1650,height:1000});
    const checkbox=modal.getByRole('checkbox',{name:/^Confirmo que el curso/}), confirm=modal.getByRole('button',{name:'Registrar declaración'});
    await check(checkbox).not.toBeChecked();await check(confirm).toBeDisabled();
    await modal.getByLabel('Identificador o referencia del curso en Moodle').fill('curso-ficticio-884');
    await modal.getByLabel('Motivo obligatorio').fill('Declaración de prueba de navegador, sin consultar Moodle');
    await check(confirm).toBeDisabled();
    await modal.screenshot({path:resolve(folder,'01-modal.png')});
    await modal.getByRole('button',{name:'Cancelar',exact:true}).click();
    await check(modal).toBeHidden();
    assert.deepEqual(await get(rowPath),before);
  });
  await test('R04-14-UI-02-RECIBO-Y-REFRESCO-SIN-RECARGA',async()=>{
    assert.ok(row&&modal,'El modal debe haberse alcanzado.');
    await row.getByRole('button',{name:'Conciliar tras restaurar'}).click();
    const checkbox=modal.getByRole('checkbox',{name:/^Confirmo que el curso/});
    await check(checkbox).not.toBeChecked();
    await modal.getByLabel('Identificador o referencia del curso en Moodle').fill('curso-ficticio-884');
    await modal.getByLabel('Motivo obligatorio').fill('Declaración de prueba de navegador, sin consultar Moodle');
    await checkbox.check();
    let navigations=0;page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations++;});
    const response=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/r04Command')&&r.request().method()==='POST');
    await modal.getByRole('button',{name:'Registrar declaración'}).click();
    const received=await response, payload=await received.json();
    assert.equal(received.ok(),true,JSON.stringify(payload));
    assert.equal(payload.result.state,'CONFIRMED');
    await check(modal).toBeHidden();
    await check(row).not.toContainText('Conciliación pendiente');
    const pendingButton=row.locator('td[data-label="Materia"]').getByRole('button',{name:'Cambios pendientes',exact:true});
    await pendingButton.click();
    const pendingDialog=page.getByRole('dialog',{name:'Cambios pendientes',exact:true});
    await check(pendingDialog).toContainText('ID Moodle por actualizar');
    await check(pendingDialog).toContainText('Matrícula pendiente');
    await check(pendingDialog).not.toContainText('Conciliación tras restaurar');
    await pendingDialog.getByRole('button',{name:'Cerrar',exact:true}).click();
    await check(pendingButton).toBeFocused();
    await check(row.locator('td[data-label="Estado"]').getByRole('button',{name:'Confirmar actualización'})).toBeVisible();
    assert.equal(navigations,0);
    const after=await get(rowPath);
    assert.equal(after.moodleRetirement.requiresReconciliation,false);
    assert.deepEqual(after.camposPendientesMoodle,before.camposPendientesMoodle);
    assert.deepEqual(await get(requestPath),request);
    assert.equal((await get('bitacora/r04_demo-sistemas_'+payload.result.operationId)).declaration.courseReference,'curso-ficticio-884');
    await row.screenshot({path:resolve(folder,'02-despues.png')});
  });
  for(const key of ['r04-14-revision-propietaria','r04-14-revision-auxiliar'])
    assert.equal((await get('asignaciones/'+key)).moodleRetirement.requiresReconciliation,true);
}finally{
  for(const ctx of contexts)await ctx.close();await browser.close();await app.delete();
  writeFileSync(resolve(folder,'results.json'),JSON.stringify({sha,compilation:version.compilation,
    target:origin,execution:'PLAYWRIGHT_AUTOMATIZADO_NO_ACEPTACION_HUMANA',externalOriginsBlocked:[...blocked],results},null,2)+'\n');
  console.log(`${results.filter(x=>x.result==='PASS').length}/${results.length} PASS navegador`);
}
