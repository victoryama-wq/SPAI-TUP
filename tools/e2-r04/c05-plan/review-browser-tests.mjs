import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,mkdtempSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {config,verifyHub,root} from '../../local/config.mjs';

assert.equal(process.env.SPAI_LOCAL_TEST_SLOT,'c05-operations');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC,'true');
assert.equal(config.firestore,56080);
await verifyHub();
const origin='http://127.0.0.1:4221';
const version=await fetch(origin+'/demo-version.json',{signal:AbortSignal.timeout(5000)}).then(r=>r.json());
assert.equal(version.scenario,'c05-operations');
assert.equal(version.sha,execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim());
const folder=resolve(root,'.local/r04-c05-plan');mkdirSync(folder,{recursive:true});
const out=mkdtempSync(join(folder,'browser-')),cases=[];
const browser=await chromium.launch({channel:'msedge',headless:true});
const check=expect.configure({timeout:18000});
const subjectsOnly=process.argv.includes('--subjects-only');
const context=await browser.newContext({viewport:{width:1440,height:900}});
const ports=[4221,config.auth,config.firestore,config.functions,config.storage];
await context.route('**/*',route=>{const u=new URL(route.request().url());
  return u.hostname==='127.0.0.1'&&ports.includes(Number(u.port))?route.continue():route.abort();
});
async function login(name){
  const page=await context.newPage();await page.goto(origin);
  await page.getByLabel('Cuenta ficticia del emulador').selectOption('demo.'+name+'@tecplayacar.edu.mx');
  await page.getByRole('button',{name:'Ingresar a DEMO'}).click();
  await check(page.locator('nav')).toBeVisible({timeout:45000});return page;
}
async function record(id,fn){try{cases.push({id,result:'PASS',observation:await fn()});}
  catch(e){cases.push({id,result:'FAIL',observation:e.message});}console.log(JSON.stringify(cases.at(-1)));}
try{
  const page=await login('sistemas');
  if(!subjectsOnly)await record('UI-C05-01-MODAL-RESOLUCION',async()=>{
    await page.goto(origin+'/bitacora');
    await page.getByRole('button',{name:'Conciliación de operaciones',exact:true}).click();
    await check(page.getByRole('row').filter({hasText:'Aviso con acuse'})).toContainText('Confirmado');
    await check(page.getByRole('row').filter({hasText:'Aviso rechazado'})).toContainText('Fallido');
    const row=page.getByRole('row').filter({hasText:'Aviso para prueba automática'});
    await check(row).toContainText('Resultado incierto');
    await row.getByRole('button',{name:'Revisar y resolver'}).click();
    const dialog=page.getByRole('dialog',{name:'Correo institucional'});
    await check(dialog.getByLabel('Resultado comprobado')).toHaveValue('');
    await check(dialog.getByRole('button',{name:'Registrar resolución'})).toBeDisabled();
    await page.setViewportSize({width:390,height:535});
    const box=await dialog.boundingBox();assert.ok(box&&box.y>=0&&box.y+box.height<=535.5);
    await dialog.screenshot({path:join(out,'modal.png')});
    await page.keyboard.press('Escape');
    await check(row.getByRole('button',{name:'Revisar y resolver'})).toBeFocused();
    await page.setViewportSize({width:1440,height:900});
    await row.getByRole('button',{name:'Revisar y resolver'}).click();
    await dialog.getByLabel('Resultado comprobado').selectOption('CONFIRMED');
    await dialog.getByLabel('Motivo obligatorio').fill('Comprobación ficticia C05 en navegador.');
    await dialog.getByLabel('Referencia de evidencia').fill('Acuse sintético de laboratorio C05-UI.');
    await dialog.getByLabel(/Verifiqué/).check();
    await dialog.getByRole('button',{name:'Registrar resolución'}).click();
    await check(row).toContainText('Confirmado por declaración');
    await check(page.getByRole('status').filter({hasText:'Resolución registrada en Bitácora'})).toBeVisible();
    await row.screenshot({path:join(out,'resultado.png')});
    await check(page.getByRole('row').filter({hasText:'Aviso para tu recorrido'})).toContainText('Resultado incierto');
    return 'Modal accesible, sin preselección y evidencia obligatoria; confirma vía callable, sin recarga, conservando el caso de la propietaria.';
  });
  if(!subjectsOnly)await record('UI-C05-02-LECTOR-NO-RESUELVE',async()=>{
    const viewer=await browser.newContext();
    await viewer.route('**/*',route=>{const u=new URL(route.request().url());
      return u.hostname==='127.0.0.1'&&ports.includes(Number(u.port))?route.continue():route.abort();
    });
    try{
      const q=await viewer.newPage();await q.goto(origin);
      await q.getByLabel('Cuenta ficticia del emulador').selectOption('demo.auxiliar@tecplayacar.edu.mx');
      await q.getByRole('button',{name:'Ingresar a DEMO'}).click();await check(q.locator('nav')).toBeVisible({timeout:45000});
      await q.goto(origin+'/bitacora');await q.getByRole('button',{name:'Conciliación de operaciones',exact:true}).click();
      const r=q.getByRole('row').filter({hasText:'Aviso para tu recorrido'});
      await check(r).toContainText('No disponible en esta vista');
      await r.getByRole('button',{name:'Ver detalle'}).click();
      await check(q.getByRole('button',{name:'Registrar resolución'})).toHaveCount(0);
    }finally{await viewer.close();}
    return 'Auxiliar con permiso de consulta abre detalle redactado sin controles de resolución.';
  });
  await record('UI-C05-03-MATERIA-CON-REFERENCIA-Y-LIBRE',async()=>{
    await page.goto(origin+'/asignaturas');
    const used=page.getByRole('row').filter({hasText:'DEMO101'});
    await used.getByRole('button',{name:'Eliminar asignatura'}).click();
    await page.getByRole('button',{name:'Eliminar',exact:true}).click();
    await check(page.getByText(/No se pudo eliminar la asignatura/)).toBeVisible();
    await check(used).toBeVisible();
    const free=page.getByRole('row').filter({hasText:'C05NAVEGADOR'});
    await free.getByRole('button',{name:'Eliminar asignatura'}).click();
    await page.getByRole('button',{name:'Eliminar',exact:true}).click();
    await check(free).toHaveCount(0);
    await check(page.getByRole('row').filter({hasText:'C05REVISION'})).toBeVisible();
    return 'La interfaz reporta rechazo para materia con dependencia y confirma la baja de una materia libre distinta de la de revisión.';
  });
}finally{await browser.close();}
const passed=cases.filter(c=>c.result==='PASS').length;
const output=join(out,'browser-results.json');writeFileSync(output,JSON.stringify({version,passed,failed:cases.length-passed,cases},null,2)+'\n');
console.log(JSON.stringify({output,passed,failed:cases.length-passed}));process.exitCode=passed===(subjectsOnly?1:3)?0:1;
