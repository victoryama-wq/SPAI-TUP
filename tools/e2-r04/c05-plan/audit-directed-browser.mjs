import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {config,verifyHub,root,password} from '../../local/config.mjs';
assert.equal(process.env.SPAI_LOCAL_TEST_SLOT,'c05-audit');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC,'true');
assert.equal(config.firestore,58080);await verifyHub();
const origin='http://127.0.0.1:4222';
const version=await fetch(origin+'/demo-version.json',{signal:AbortSignal.timeout(5000)}).then(r=>r.json());
assert.equal(version.scenario,'c05-audit');
assert.equal(version.sha,execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim());
const dir=resolve(root,'.local/r04-c05-audit');mkdirSync(dir,{recursive:true});
const out=mkdtempSync(join(dir,'browser-')),cases=[],mutations=[];
const browser=await chromium.launch({channel:'msedge',headless:true});
const check=expect.configure({timeout:18000});
const ports=[4222,config.auth,config.firestore,config.functions,config.storage];
async function open(role){
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  await context.route('**/*',route=>{
    const u=new URL(route.request().url()),port=Number(u.port);
    if(u.hostname!=='127.0.0.1'||!ports.includes(port))return route.abort();
    if(u.pathname.includes('accounts:delete')||u.pathname.endsWith('/userDeletionCommand')){
      mutations.push(u.pathname);return route.abort();
    }
    return route.continue();
  });
  const page=await context.newPage();await page.goto(origin);
  await page.getByLabel('Cuenta ficticia del emulador').selectOption('demo.'+role+'@tecplayacar.edu.mx');
  await page.getByRole('button',{name:'Ingresar a DEMO'}).click();
  await check(page.locator('nav')).toBeVisible({timeout:45000});
  await page.goto(origin+'/bitacora');return {page,context};
}
async function record(id,fn){try{cases.push({id,result:'PASS',observation:await fn()});}
  catch(e){cases.push({id,result:'FAIL',observation:e.message});}console.log(JSON.stringify(cases.at(-1)));}
let eventId,reference;
try{
  const {page,context}=await open('sistemas');
  const why='Confirmación dirigida con el registro del transporte local.';
  await record('AUD-UI-01-CONFIRMAR-Y-DETALLE',async()=>{
    let documentRequests=0;
    page.on('request',request=>{if(request.isNavigationRequest()&&request.resourceType()==='document'&&request.frame()===page.mainFrame())documentRequests++;});
    await page.getByRole('button',{name:'Conciliación de operaciones',exact:true}).click();
    const originalDocument=await page.evaluate(()=>performance.timeOrigin);
    const row=page.getByRole('row').filter({hasText:'Aviso verificado para automatización'});
    await check(row).toContainText('Resultado incierto');await row.getByRole('button',{name:'Revisar y resolver'}).click();
    const modal=page.getByRole('dialog',{name:'Correo institucional'});
    reference=(await modal.getByTestId('simulated-provider-proof').textContent())?.trim();
    assert.match(reference,/^SIM-ACEPTADO-[A-F0-9]{12}$/);
    await modal.getByLabel('Resultado comprobado').selectOption('CONFIRMED');
    await modal.getByLabel('Motivo obligatorio').fill(why);
    await modal.getByLabel('Referencia de evidencia').fill(reference);
    await modal.getByLabel(/Verifiqué/).check();
    await modal.getByRole('button',{name:'Registrar resolución'}).click();
    await check(row).toContainText('Confirmado por declaración');
    await check(page.getByRole('row').filter({hasText:'Aviso verificado para tu revisión'})).toContainText('Resultado incierto');
    await check(page.getByRole('row').filter({hasText:'Aviso para tu recorrido'})).toContainText('Resultado incierto');
    await page.getByRole('button',{name:'Movimientos recientes',exact:true}).click();
    const event=page.locator('.audit-entry').filter({hasText:'Conciliación de efecto externo · LEGACY_MAIL · CONFIRMED'});
    await check(event).toHaveCount(1);eventId=await event.getAttribute('data-entry-id');
    await check(event.getByText(reference)).toHaveCount(0);
    await event.getByRole('button',{name:'Ver detalle de conciliación'}).click();
    const detail=page.getByRole('dialog',{name:'Detalle de conciliación'});
    for(const text of ['Aviso verificado para automatización','pruebas@example.invalid','Sistemas DEMO','Confirmado por declaración',why,reference])
      await check(detail).toContainText(text);
    await check(detail.locator('dd').nth(3)).toHaveText(/\d{2}\/\d{2}\/\d{4} · \d{2}:\d{2}/);
    assert.equal(await page.evaluate(()=>performance.timeOrigin),originalDocument);
    assert.equal(documentRequests,0);
    await detail.screenshot({path:join(out,'bitacora-detalle.png')});
    await page.keyboard.press('Escape');
    await check(event.getByRole('button',{name:'Ver detalle de conciliación'})).toBeFocused();
    return {eventId,providerReference:reference,documentRequests,documentUnchanged:true,manualFixturesStillPending:true};
  });
  await context.close();
  await record('AUD-UI-02-AUXILIAR-SIN-EVIDENCIA',async()=>{
    const {page:aux,context:ctx}=await open('auxiliar');
    try{
      const row=aux.locator('.audit-entry').filter({hasText:'Conciliación de efecto externo · LEGACY_MAIL · CONFIRMED'});
      await check(row).toBeVisible();await check(row.getByRole('button',{name:'Ver detalle de conciliación'})).toHaveCount(0);
      await check(row.getByText(reference)).toHaveCount(0);
      assert.ok(eventId);
      const sign=await fetch('http://127.0.0.1:'+config.auth+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
        {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'demo.auxiliar@tecplayacar.edu.mx',password,returnSecureToken:true}),signal:AbortSignal.timeout(5000)});
      assert.equal(sign.status,200);const {idToken}=await sign.json();
      const reply=await fetch('http://127.0.0.1:'+config.functions+'/demo-spai-tup/us-central1/c05ReconcileEffect',
        {method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+idToken},
          body:JSON.stringify({data:{action:'auditDetail',eventId}}),signal:AbortSignal.timeout(5000)});
      assert.equal((await reply.json()).error?.status,'PERMISSION_DENIED');
      return 'El auxiliar lee el evento resumido; no recibe evidencia desde UI ni por llamada directa autenticada.';
    }finally{await ctx.close();}
  });
}finally{await browser.close();}
const passed=cases.filter(c=>c.result==='PASS').length,output=join(out,'browser.json');
writeFileSync(output,JSON.stringify({version,passed,failed:cases.length-passed,unexpectedAuthMutations:mutations,cases},null,2)+'\n');
console.log(JSON.stringify({passed,failed:cases.length-passed,output}));process.exitCode=passed===2&&mutations.length===0?0:1;
