import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {config,root,verifyHub} from '../../local/config.mjs';

assert.equal(process.env.SPAI_LOCAL_TEST_SLOT,'c05-operations');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC,'true');
assert.equal(config.firestore,56080);
await verifyHub();
const origin='http://127.0.0.1:4221';
const version=await fetch(origin+'/demo-version.json',{signal:AbortSignal.timeout(5000)}).then(r=>r.json());
assert.equal(version.scenario,'c05-operations');
assert.equal(version.sha,'f2793afdfbe18ab41aa623ee7e6680ac8a87e6cb');
const base=resolve(root,'.local/r04-c05-plan');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'reserved-notice-')),cases=[],writes=[];
const browser=await chromium.launch({channel:'msedge',headless:true});
const check=expect.configure({timeout:15000});
async function run(id,fn){try{cases.push({id,result:'PASS',observation:await fn()});}catch(e){cases.push({id,result:'FAIL',observation:e.message});}console.log(JSON.stringify(cases.at(-1)));}
async function open(role){
  const ctx=await browser.newContext({viewport:{width:1440,height:900}});
  await ctx.route('**/*',route=>{
    const r=route.request(),u=new URL(r.url()),port=Number(u.port);
    if(u.hostname!=='127.0.0.1'||![4221,config.auth,config.firestore,config.functions,config.storage].includes(port))return route.abort();
    if(port===config.functions&&u.pathname.endsWith('/c05ReconcileEffect')&&r.method()==='POST'&&r.postDataJSON()?.data?.action==='resolve'){
      writes.push('c05ReconcileEffect.resolve');return route.abort();
    }
    return route.continue();
  });
  const page=await ctx.newPage();
  await page.goto(origin);
  await page.getByLabel('Cuenta ficticia del emulador').selectOption('demo.'+role+'@tecplayacar.edu.mx');
  await page.getByRole('button',{name:'Ingresar a DEMO'}).click();
  await check(page.locator('nav')).toBeVisible({timeout:45000});
  await page.goto(origin+'/bitacora');
  await page.getByRole('button',{name:'Conciliación de operaciones',exact:true}).click();
  return {page,ctx};
}
try{
  const {page,ctx}=await open('sistemas');
  const reserved=page.getByRole('row').filter({hasText:'Aviso para tu recorrido'});
  await run('MANUAL-01-MODAL-Y-CANCELACION',async()=>{
    await check(reserved).toContainText('Resultado incierto');
    await reserved.getByRole('button',{name:'Revisar y resolver'}).click();
    const modal=page.getByRole('dialog',{name:'Correo institucional'});
    await check(modal).toContainText('pruebas@example.invalid');
    await check(modal).toContainText('Acuse no recibido (fixture)');
    await check(modal).toContainText(/no reenvía correos ni elimina cuentas/);
    const save=modal.getByRole('button',{name:'Registrar resolución'});
    await check(modal.getByLabel('Resultado comprobado')).toHaveValue('');
    await check(save).toBeDisabled();
    await modal.getByLabel('Resultado comprobado').selectOption('CONFIRMED');
    await modal.getByLabel(/Verifiqué/).check();
    await check(save).toBeDisabled();
    await modal.getByLabel('Motivo obligatorio').fill('Texto de prueba que se cancelará.');
    await check(save).toBeDisabled();
    await modal.getByLabel('Motivo obligatorio').fill('');
    await modal.getByLabel('Referencia de evidencia').fill('Texto de prueba que se cancelará.');
    await check(save).toBeDisabled();
    await modal.screenshot({path:join(out,'reserved-modal.png')});
    await modal.getByRole('button',{name:'Cerrar',exact:true}).last().click();
    await check(modal).not.toBeVisible();
    await page.getByRole('button',{name:'Actualizar seguimiento'}).click();
    await check(reserved).toContainText('Resultado incierto');
    await reserved.getByRole('button',{name:'Revisar y resolver'}).click();
    await check(modal.getByLabel('Resultado comprobado')).toHaveValue('');
    await check(modal.getByLabel('Motivo obligatorio')).toHaveValue('');
    await check(modal.getByLabel('Referencia de evidencia')).toHaveValue('');
    await page.keyboard.press('Escape');
    return 'Folio, destinatario y falta de acuse visibles. Desenlace, motivo y evidencia no precargados. Cerrar equivale a cancelar: tras consultar, sigue incierto.';
  });
  await run('MANUAL-02-RESOLUCION-EXISTENTE-Y-BITACORA',async()=>{
    const previous=page.getByRole('row').filter({hasText:'Aviso para prueba automática'});
    await check(previous).toContainText('Confirmado por declaración');
    await previous.getByRole('button',{name:'Ver detalle'}).click();
    const modal=page.getByRole('dialog',{name:'Correo institucional'});
    await check(modal).toContainText('Resolución registrada por Sistemas DEMO');
    await check(modal).toContainText('Comprobación ficticia C05 en navegador.');
    await check(modal).toContainText('Acuse sintético de laboratorio C05-UI.');
    const receipt=(await modal.locator('dd').allTextContents())[2];
    assert.ok(receipt.startsWith('c05-effect-legacy-'));
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Movimientos recientes',exact:true}).click();
    const event=page.getByText('Conciliación de efecto externo · LEGACY_MAIL · CONFIRMED',{exact:true});
    await check(event).toBeVisible();
    const card=page.locator('.audit-entry').filter({has:event});
    const detail=card.locator('details summary');
    if(await detail.count())await detail.click();
    const block=await card.innerText();
    const date=await card.locator('time').getAttribute('datetime');
    assert.ok(date&&Number.isFinite(Date.parse(date)));
    await page.screenshot({path:join(out,'audit.png')});
    return {folio:receipt,bitacora:block,date,
      auditVisible:{actor:/Sistemas DEMO/.test(block),motivo:/Comprobación ficticia C05 en navegador/.test(block),evidencia:/Acuse sintético de laboratorio C05-UI/.test(block)},
      resolvedModalContainsReasonAndEvidence:true};
  });
  await ctx.close();
  const aux=await open('auxiliar');
  await run('MANUAL-03-AUXILIAR-CONSULTA',async()=>{
    const row=aux.page.getByRole('row').filter({hasText:'Aviso para tu recorrido'});
    await check(row).toContainText('Resultado incierto');
    await check(row).toContainText('No disponible en esta vista');
    await row.getByRole('button',{name:'Ver detalle'}).click();
    const modal=aux.page.getByRole('dialog',{name:'Correo institucional'});
    await check(modal).toBeVisible();
    await check(modal.getByRole('button',{name:'Registrar resolución'})).toHaveCount(0);
    await check(modal.getByLabel('Resultado comprobado')).toHaveCount(0);
    return 'El auxiliar autorizado ve el estado y el resumen redactado, sin formulario ni acción de resolución.';
  });
  await aux.ctx.close();
  const audit=cases.find(c=>c.id==='MANUAL-02-RESOLUCION-EXISTENTE-Y-BITACORA')?.observation?.auditVisible;
  if(audit&&!Object.values(audit).every(Boolean))cases.push({id:'MANUAL-05-TRAZABILIDAD-VISIBLE-EN-BITACORA',
    result:'NO_CUMPLE',observation:audit});
  cases.push({id:'MANUAL-04-CONFIRMAR-AVISO-RESERVADO',result:'NO_COMPROBABLE',
    observation:'El fixture reservado documenta sólo falta de acuse; no acredita envío ni rechazo. No se registró un desenlace inventado.'});
}finally{
  await browser.close();
  const output=join(out,'review-results.json');
  const reviewGate=cases.every(x=>x.result==='PASS')&&writes.length===0?'PASS':'PENDIENTE';
  writeFileSync(output,JSON.stringify({version,reviewGate,cases,resolutionRequests:writes},null,2)+'\n');
  console.log(JSON.stringify({output,reviewGate,counts:Object.fromEntries(['PASS','FAIL','NO_CUMPLE','NO_COMPROBABLE'].map(status=>[status,cases.filter(x=>x.result===status).length]))}));
}
process.exitCode=cases.some(x=>x.result==='FAIL')||writes.length?1:cases.every(x=>x.result==='PASS')?0:2;
