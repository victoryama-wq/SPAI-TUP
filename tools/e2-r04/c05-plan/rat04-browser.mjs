import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {config,root,verifyHub,password,localEnvironment} from '../../local/config.mjs';

assert.equal(process.env.SPAI_LOCAL_TEST_SLOT,'rat04-01');assert.equal(config.firestore,60080);
await verifyHub();
const origin='http://127.0.0.1:4223',base=resolve(root,'.local/rat04-01');
const version=await fetch(origin+'/demo-version.json').then(r=>r.json());assert.equal(version.scenario,'rat04-01');
await mkdir(base,{recursive:true});const out=await mkdtemp(join(base,'browser-'));
const browser=await chromium.launch({channel:'msedge',headless:true});
const check=expect.configure({timeout:16000}),cases=[];
const aux='demo.auxiliar@tecplayacar.edu.mx',system='demo.sistemas@tecplayacar.edu.mx',coord='demo.coordinacion.a@tecplayacar.edu.mx';
async function login(email){
  const ctx=await browser.newContext({viewport:{width:1440,height:900}});
  await ctx.route('**/*',route=>{
    const u=new URL(route.request().url());
    return u.hostname==='127.0.0.1'&&[4223,config.auth,config.firestore,config.functions,config.storage].includes(Number(u.port))
      ? route.continue():route.abort();
  });
  const page=await ctx.newPage();await page.goto(origin);
  await page.getByLabel('Cuenta ficticia del emulador').selectOption(email);
  await page.getByRole('button',{name:'Ingresar a DEMO'}).click();await check(page.locator('nav')).toBeVisible({timeout:45000});
  return page;
}
const url='/bitacora/recuperacion';
const tab=p=>p.getByRole('button',{name:'Ciclos retirados',exact:true});
const opener=p=>p.getByRole('button',{name:'Abrir consulta privada'});
async function visit(p){await p.goto(origin+url);await tab(p).click();await opener(p).click();}
const loginToken=async email=>{
  const r=await fetch('http://127.0.0.1:'+config.auth+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=ficticia',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true}),
  });
  assert.equal(r.status,200);return (await r.json()).idToken;
};
async function invoke(token,data){
  const u='http://127.0.0.1:'+config.functions+'/'+config.projectId+'/us-central1/rat04RetiredCycleQuery';
  const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({data})});
  return {status:r.status,body:await r.json()};
}
async function run(id,fn){
  try{cases.push({id,result:'PASS',observation:await fn()});}
  catch(e){cases.push({id,result:'FAIL',error:e.message,stack:e.stack});}
  console.log(JSON.stringify(cases.at(-1)));
}
try{
  const sys=await loginToken(system),op=await loginToken(aux),unauthorized=await loginToken(coord);
  let expiry;
  await run('RAT-UI-01 · archivo, paginación, recarga y bitácora',async()=>{
    const p=await login(system);await visit(p);
    await check(p.getByRole('heading',{name:'Consulta privada · Sólo lectura'})).toBeVisible();
    const table=p.getByRole('table',{name:'Grupos del ciclo retirado'});
    await check(table.locator('tbody tr')).toHaveCount(20);
    await p.getByRole('button',{name:'Siguiente',exact:true}).click();
    await check(table.locator('tbody tr')).toHaveCount(3);
    await p.getByRole('button',{name:'Asignaciones',exact:true}).click();
    const archived=p.getByRole('table',{name:'Asignaciones del ciclo retirado'});
    await check(archived).toContainText('CURSO-01');await check(archived).toContainText('Compartidos:');
    await p.locator('spai-retired-cycle-query').screenshot({path:join(out,'consulta.png')});
    const before=await invoke(sys,{action:'check',cycleId:'z-anterior'});
    assert.equal(before.status,200);expiry=before.body.result.expiresAt;
    await visit(p);await check(table).toBeVisible();
    const after=await invoke(sys,{action:'check',cycleId:'z-anterior'});assert.equal(after.body.result.expiresAt,expiry);
    await p.goto(origin+'/bitacora');
    await check(p.getByText('Apertura de consulta privada · 26-3',{exact:true})).toBeVisible();
    await p.context().close();
    return {expiresAt:expiry,archiveOnly:true,reloadKeptOriginalWindow:true};
  });
  await run('RAT-UI-02 · revocación retira datos visibles',async()=>{
    const p=await login(aux);await visit(p);
    const rows=p.getByRole('table',{name:'Grupos del ciclo retirado'});
    await check(rows).toBeVisible();
    assert.equal((await invoke(op,{action:'check',cycleId:'z-anterior'})).body.result.expiresAt,expiry);
    Object.assign(process.env,localEnvironment());
    const require=createRequire(resolve(root,'functions/package.json'));
    const {initializeApp,deleteApp}=require('firebase-admin/app');
    const {getFirestore}=require('firebase-admin/firestore');
    const app=initializeApp({projectId:config.projectId},'rat04-browser'),db=getFirestore(app);
    const grant=db.doc('delegaciones/rat04-01-auxiliar'),original=(await grant.get()).data();
    try{
      await grant.update({status:'REVOKED'});
      await check(rows).toHaveCount(0,{timeout:9000});
      const denied=await invoke(op,{action:'page',cycleId:'z-anterior',offset:20});
      assert.equal(denied.body.error.status,'PERMISSION_DENIED');
    }finally{await grant.set(original);await db.terminate();await deleteApp(app);await p.context().close();}
    return 'Delegación ficticia revocada: filas retiradas de la sesión y página posterior denegada; se repuso sólo el permiso del fixture.';
  });
  await run('RAT-UI-03 · accesos directos denegados y controles positivos',async()=>{
    const no=await invoke(unauthorized,{action:'list'});assert.equal(no.body.error.status,'PERMISSION_DENIED');
    const write=await invoke(sys,{action:'download',cycleId:'z-anterior'});assert.equal(write.body.error.status,'INVALID_ARGUMENT');
    const project='http://127.0.0.1:'+config.firestore+'/v1/projects/'+config.projectId+'/databases/(default)/documents/';
    const headers={authorization:'Bearer '+sys,'content-type':'application/json'};
    const live=await fetch(project+'ciclos/demo-27-1',{headers});assert.equal(live.status,200);
    for(const path of ['ciclos_retirados/id_z-anterior','consultas_ciclos_retirados/z-anterior']){
      const read=await fetch(project+path,{headers});assert.equal((await read.json()).error.status,'PERMISSION_DENIED');
      const update=await fetch(project+path,{method:'PATCH',headers,body:JSON.stringify({fields:{forbidden:{booleanValue:true}}})});
      assert.equal((await update.json()).error.status,'PERMISSION_DENIED');
    }
    const archived=await fetch(project+'ciclos/z-anterior',{headers});assert.equal(archived.status,404);
    assert.equal((await fetch(origin+'/copia.json')).status,404);
    assert.equal((await fetch(origin+'/manifiesto.json')).status,404);
    const storage=await fetch('http://127.0.0.1:'+config.storage+'/v0/b/'+config.projectId+'.appspot.com/o/copia.json?alt=media',
      {headers:{authorization:'Firebase '+sys}});
    assert.equal(storage.status,403);
    const intact=await invoke(sys,{action:'check',cycleId:'z-anterior'});assert.equal(intact.body.result.expiresAt,expiry);
    return 'Lectura operativa permitida; metadatos privados no legibles ni editables por Rules; copia no servida por web ni Storage.';
  });
}finally{
  await browser.close();
  const path=join(out,'rat04-browser-results.json');
  await writeFile(path,JSON.stringify({version,cases},null,2)+'\n',{flag:'wx'});console.log(path);
}
if(cases.some(c=>c.result!=='PASS'))process.exitCode=1;
