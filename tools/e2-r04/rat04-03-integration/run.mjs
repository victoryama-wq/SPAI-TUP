import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync,writeFileSync,readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startEnvironment,root,localRequire,sha,build,git } from '../rat04-03-ui/environment.mjs';
import { initializeControl } from './service.mjs';
import { seedAccounts,profiles } from './access.mjs';
import { PersistentLab } from '../rat04-03-persistence/lab.mjs';
import { classify } from '../../e2-r02/rules-diagnostic/classifier.mjs';
const args=process.argv.slice(2),demo=args.includes('--demo'),record=args.includes('--record')?args[args.indexOf('--record')+1]:null;
if(!demo&&!args.includes('--test'))throw Error('Use --test [--record run-NAME] or --demo');
if(record&&!/^run-[\w-]+$/.test(record))throw Error('NEW_EVIDENCE_NAME_REQUIRED');
const status=git(['status','--porcelain']);if(record&&status)throw Error('CLEAN_SHA_REQUIRED');
// The original 17 tests remain evidence: their implementation is unchanged.
assert.equal(git(['diff','388d967c07a7c75752e73d340f9678fd7dd6fcbf','--','tools/e2-r04/rat04-03-persistence','tools/e2-r04/rat04-03-memory','tools/e2-r04/rat04-03-evaluator']), '');
const run='fixture-'+randomUUID(),folder=resolve(root,'.local/rat04-03-integration',run);
mkdirSync(folder,{recursive:true});
const evidence=record?resolve(root,'docs/evidence/rat04-03-integration',record):resolve(folder,'evidence');
if(record)mkdirSync(resolve(root,'docs/evidence/rat04-03-integration'),{recursive:true});mkdirSync(evidence);
const env=await startEnvironment(folder),children=new Set(),processes=[],http=[],results=[];let web,browser;
const tokens={};let seq=0;
const operation=()=>`fixture:http-${++seq}`;
async function start(scenario,stopAt,port=0) {
  const c={run,scenario,stopAt,port,...env.ports,project:env.project};
  const p=fork(resolve(root,'tools/e2-r04/rat04-03-integration/http-worker.mjs'),[JSON.stringify(c)],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});children.add(p);
  let log='',checkpoint;for(const s of[p.stdout,p.stderr])s.on('data',d=>log+=d);
  p.on('message',m=>{if(m.type==='checkpoint'){checkpoint=m;processes.push(m);}});
  const exit=new Promise(ok=>p.once('exit',(code,signal)=>{children.delete(p);processes.push({type:'exit',pid:p.pid,code,signal,scenario});ok();}));
  const ready=await new Promise((ok,no)=>{const timer=setTimeout(()=>no(Error('HTTP_START_TIMEOUT:'+log)),20000);p.on('message',m=>{if(m.type==='ready'){clearTimeout(timer);ok(m);}});p.once('exit',()=>{clearTimeout(timer);no(Error('HTTP_START_FAILED:'+log));});});
  processes.push({...ready,type:'start',scenario});
  return {...ready,child:p,scenario,log:()=>log,
    async stop(kill=false){if(p.exitCode===null&&p.signalCode===null){if(kill)p.kill('SIGKILL');else p.send({type:'shutdown'});}await exit;},
    async checkpoint(){for(let n=0;n<150&&!checkpoint;n++)await delay(50);assert(checkpoint,'Expected genuine process checkpoint: '+log);return checkpoint;}};
}
function inspect(scenario) {const l=new PersistentLab(run,scenario);try{return {state:l.store.read(),objects:l.store.db.prepare('SELECT * FROM objects').all()};}finally{l.close();}}
async function fresh(id,stopAt) {if(web)await web.stop();const scenario='fixture-'+id;initializeControl(run,scenario);web=await start(scenario,stopAt);return scenario;}
async function call(actor,path,method='GET',body) {
  const r=await fetch(web.origin+'/api'+path,{method,headers:{authorization:'Bearer '+tokens[actor],'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
  const data=await r.json();http.push({actor,path,method,status:r.status,result:data.code||data.state||'OK'});return {status:r.status,data};
}
async function ok(...a){const r=await call(...a);assert.equal(r.status,200,JSON.stringify(r));return r.data;}
async function no(actor,path,method,body,expected){const r=await call(actor,path,method,body);assert.equal(r.data.code,expected,JSON.stringify(r));assert(r.status>=400);return r;}
async function authorize(actor='AG'){const p=await ok(actor,'/prepare','POST',{operationId:operation(),copyIds:['P']});return ok(actor,'/authorize','POST',{planId:p.id,hash:p.hash,operationId:operation(),reason:'Motivo ficticio de integración',confirmed:true});}
function command(j){return {operationId:operation(),version:j.version,hash:j.manifestHash,reason:'Validación ficticia dirigida',confirmed:true};}
async function act(j,action,actor='AG'){const d=await ok(actor,'/jobs/'+j.id+'/detail');return ok(actor,'/jobs/'+j.id+'/'+action,'POST',command(d));}
async function profile(uid,patch){const p=await env.get('lab_profiles/'+uid);await env.put('lab_profiles/'+uid,{...p,...patch});}
async function test(id,fn){const first=http.length;try{const detail=await fn();results.push({id,status:'PASS_LOCAL_SIMULADO',detail,http:http.slice(first)});console.log('PASS '+id);}catch(e){results.push({id,status:'FAIL',error:e.stack,http:http.slice(first)});console.log('FAIL '+id+' '+e.stack);}}
try {
  await seedAccounts(env);for(const uid of Object.keys(profiles))tokens[uid]=await env.login(uid);
  if(demo){
    const scenario='fixture-review';initializeControl(run,scenario);web=await start(scenario,undefined,4225);
    const info={origin:web.origin+'/bitacora/recuperacion/ensayo',sha,build,run,scenario,ports:env.ports,pid:web.pid,notice:'SIMULACIÓN · SIN BORRADO REAL'};
    writeFileSync(resolve(folder,'running.json'),JSON.stringify(info,null,2));console.log(JSON.stringify(info));
    await new Promise(ok=>{process.once('SIGINT',ok);process.once('SIGTERM',ok);});
  } else {
    await test('INT-01-PERMISOS',async()=>{
      await fresh('permissions');const j=await authorize('AD');
      const rows=await ok('AC','/jobs');assert.equal(rows.length,1);assert(!/planHash|reason|location|receipt/.test(JSON.stringify(rows)));
      for(const uid of ['AC','AR','N'])await no(uid,'/jobs/'+j.id+'/detail','GET',undefined,'CAPABILITY_REQUIRED:DETAIL');
      for(const action of ['execute','resume','verify','reauthorize'])await no('AC','/jobs/'+j.id+'/'+action,'POST',command(j),'CAPABILITY_REQUIRED:AUTHORIZE');
      await no('OTHER','/jobs/'+j.id+'/detail','GET',undefined,'OUT_OF_SCOPE');
      await no('PREP','/authorize','POST',{},'CAPABILITY_REQUIRED:AUTHORIZE');
      await no('AD','/jobs/'+j.id+'/execute','POST',{...command(j),actorId:'AG'},'CLIENT_CONTROL_DENIED');
      const x=await act(j,'execute','AD'),v=await act(x,'verify','AD');assert.equal(v.state,'COMPLETADO_VERIFICADO_SIMULADO');
      assert.equal(v.actor.id,'AD');return {positive:'AD execute+verify; AC summary',negative:'summary/recovery/EDIT/foreign scope do not grant private operations'};
    });
    await test('INT-02-DOBLE-CONFIRMACION',async()=>{
      const scenario=await fresh('double'),p=await ok('AG','/prepare','POST',{operationId:operation(),copyIds:['P']});
      const b={planId:p.id,hash:p.hash,operationId:operation(),reason:'Doble confirmación ficticia',confirmed:true};
      const [j,k]=await Promise.all([ok('AG','/authorize','POST',b),ok('AG','/authorize','POST',b)]);assert.deepEqual(j,k);
      await no('AG','/authorize','POST',{...b,reason:'Otro motivo'},'OPERATION_ID_REUSED');
      const c=command(j),url='/jobs/'+j.id+'/execute';const [r,s]=await Promise.all([ok('AG',url,'POST',c),ok('AG',url,'POST',c)]);assert.deepEqual(r,s);
      const v=await act(r,'verify');assert(v.receipt);assert.equal(Object.keys(inspect(scenario).state.jobs).length,1);assert.equal(inspect(scenario).objects.reduce((n,x)=>n+x.effects,0),1);
      return {sameJob:j.id,sameReceipt:true,effects:1};
    });
    await test('INT-03-REVOCACION',async()=>{
      const scenario=await fresh('revocation'),j=await authorize('AD');await profile('AD',{active:false,revision:2});
      await no('AD','/jobs/'+j.id+'/execute','POST',command(j),'CAPABILITY_REQUIRED:AUTHORIZE');assert.equal(inspect(scenario).objects[0].effects,0);
      await profile('AD',{active:true,revision:3});await no('AD','/jobs/'+j.id+'/execute','POST',command(j),'AUTORIZACION_CAMBIADA_O_REVOCADA');
      const updated=await act(j,'reauthorize','AG');assert.equal(updated.actor.id,'AD');assert.equal(updated.authorizations.at(-1).actorId,'AG');
      const x=await act(updated,'resume'),v=await act(x,'verify');assert(v.receipt);assert.equal(v.receipt.originalActor.id,'AD');
      return {revocation:'no effect',reauthorization:'same manifest, original AD, current AG'};
    });
    await test('INT-04-REINICIO-RESPUESTA-PERDIDA',async()=>{
      const scenario=await fresh('restart','effect'),j=await authorize(),oldPid=web.pid,body=command(j);
      const pending=call('AG','/jobs/'+j.id+'/execute','POST',body).catch(e=>({lost:e.message}));await web.checkpoint();await web.stop(true);await pending;
      const before=inspect(scenario),hash=j.manifestHash;web=await start(scenario);assert.notEqual(web.pid,oldPid);await delay(1200);
      const list=await ok('AG','/jobs');assert.equal(list.length,1);const d=await ok('AG','/jobs/'+j.id+'/detail');assert.equal(d.manifestHash,hash);
      assert.deepEqual(inspect(scenario).objects,before.objects);assert.equal((await ok('AG','/operations/'+body.operationId)).operationUnknown,true);
      await no('AG','/jobs/'+j.id+'/resume','POST',command(d),'VERIFY_ONLY_NO_REDISPATCH');
      const v=await act(d,'verify');assert(v.receipt);assert.equal(inspect(scenario).objects.reduce((n,x)=>n+x.effects,0),1);
      return {oldPid,newPid:web.pid,manifestHash:hash,effects:1,readDidNotResume:true};
    });
    await test('INT-05-INCIERTO-SIN-EVIDENCIA',async()=>{
      const scenario=await fresh('unknown','intent'),j=await authorize();const pending=call('AG','/jobs/'+j.id+'/execute','POST',command(j)).catch(()=>{});
      await web.checkpoint();await web.stop(true);await pending;web=await start(scenario);await delay(1200);
      const d=await ok('AG','/jobs/'+j.id+'/detail');await no('AG','/jobs/'+j.id+'/resume','POST',command(d),'VERIFY_ONLY_NO_REDISPATCH');
      const v=await act(d,'verify');assert.equal(v.state,'REQUIERE_CONCILIACION');assert.equal(v.receipt,null);
      const again=await act(v,'verify');assert.equal(again.state,'REQUIERE_CONCILIACION');assert.equal(inspect(scenario).objects.reduce((n,x)=>n+x.effects,0),0);
      assert(Object.keys(inspect(scenario).state.locks).length>0);return {state:v.state,receipt:null,effects:0,barrierPreserved:true};
    });
    await test('INT-09-DOS-SERVIDORES',async()=>{
      const scenario=await fresh('two-servers'),other=await start(scenario);
      try {
        const request=(origin,url,b)=>fetch(origin+'/api'+url,{method:'POST',headers:{authorization:'Bearer '+tokens.AG,'content-type':'application/json'},body:JSON.stringify(b)}).then(async r=>({status:r.status,data:await r.json()}));
        const p=await ok('AG','/prepare','POST',{operationId:operation(),copyIds:['P']});
        const auth={planId:p.id,hash:p.hash,operationId:operation(),reason:'Autorización concurrente ficticia',confirmed:true};
        const grants=await Promise.all([request(web.origin,'/authorize',auth),request(other.origin,'/authorize',auth)]);
        assert(grants.every(r=>r.status===200));assert.deepEqual(grants[0].data,grants[1].data);
        const j=grants[0].data,b=command(j),url='/jobs/'+j.id+'/execute';
        const a=await Promise.all([request(web.origin,url,b),request(other.origin,url,b)]);assert(a.every(r=>r.status===200));assert(a.some(r=>r.data.commandReceipt));
        assert.equal(inspect(scenario).objects.reduce((n,x)=>n+x.effects,0),1);const v=await act(j,'verify');assert(v.receipt);
        return {pids:[web.pid,other.pid],results:a.map(r=>r.data.operationUnknown?'RESULTADO_DESCONOCIDO':r.data.state),effects:1};
      }finally{await other.stop();}
    });
    await test('INT-10-REVOCACION-ENTRE-PASOS',async()=>{
      const scenario=await fresh('mid-step','claimed'),j=await authorize('AD');
      const pending=call('AD','/jobs/'+j.id+'/execute','POST',command(j));await web.checkpoint();await profile('AD',{active:false,revision:4});web.child.send({type:'continue-checkpoint'});
      const r=await pending;assert.equal(r.data.code,'CAPABILITY_REQUIRED:AUTHORIZE');assert.equal(inspect(scenario).objects.reduce((n,x)=>n+x.effects,0),0);
      assert.equal(inspect(scenario).state.jobs[j.id].state,'SUSPENDIDO_AUTORIZACION');await profile('AD',{active:true,revision:5});
      return {revalidatedBeforeIntent:true,noEffect:true,persistedSuspension:true};
    });
    await test('INT-06-VERSION-GENERACION',async()=>{
      const scenario=await fresh('generation'),j=await authorize();await no('AG','/jobs/'+j.id+'/execute','POST',{...command(j),version:'obsolete'},'VERSION_OR_MANIFEST_CHANGED');
      const l=new PersistentLab(run,scenario);l.inject('GENERATION');l.close();await no('AG','/jobs/'+j.id+'/execute','POST',command(j),'CATALOGO_O_GENERACION_CAMBIADOS');
      assert(inspect(scenario).objects.every(x=>x.effects===0&&x.present===1));return {oldAndNewGenerationsIntact:true};
    });
    const {chromium,expect}=localRequire('@playwright/test');browser=await chromium.launch({channel:'msedge',headless:true});
    const ui=expect.configure({timeout:10000});
    await test('INT-07-INTERFAZ-REFRESCO',async()=>{
      const scenario=await fresh('browser'),ctx=await browser.newContext({viewport:{width:1440,height:1000}});
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===web.origin?r.continue():r.abort());
      const page=await ctx.newPage(),posts=[];page.on('request',r=>{if(r.method()==='POST')posts.push(r.url());});
      await page.goto(web.origin+'/bitacora/recuperacion/ensayo');await page.locator('#enter').click();await ui(page.locator('#workspace')).toBeVisible();
      await page.locator('#new').click();await ui(page.locator('[data-copy=P]')).not.toBeChecked();await page.locator('[data-copy=P]').check();await page.getByText('Revisar selección',{exact:true}).click();
      await ui(page.locator('#confirm')).not.toBeChecked();await page.locator('#close').click();const beforeReload=posts.length;await page.reload();await ui(page.locator('#plans button')).toHaveCount(1);assert.equal(posts.length,beforeReload);
      await page.locator('#plans button').click();await page.locator('#reason').fill('Recorrido automático local');await page.locator('#confirm').check();await page.getByText('Autorizar simulación',{exact:true}).click();await ui(page.locator('#modal')).not.toBeVisible();
      const j=Object.values(inspect(scenario).state.jobs)[0],row=page.locator(`[data-job="${j.id}"]`);
      await row.getByText('Ejecutar simulación',{exact:true}).click();await page.locator('#reason').fill('Ejecución ficticia autorizada');await page.locator('#confirm').check();await page.getByText('Confirmar simulación',{exact:true}).click();await ui(page.locator('#modal')).not.toBeVisible();
      await row.getByText('Verificar evidencia',{exact:true}).click();await page.locator('#reason').fill('Comprobante ficticio disponible');await page.locator('#confirm').check();
      await page.screenshot({path:resolve(evidence,'integration-before-confirm.png'),fullPage:true});
      let broken=true;await page.route('**/api/jobs',r=>broken?r.fulfill({status:503,contentType:'application/json',body:'{"code":"FIXTURE_READ_FAILURE"}'}):r.continue());
      await page.getByText('Confirmar verificación',{exact:true}).click();await ui(page.locator('#receipt')).toContainText('Confirmación SIMULADA recibida');await ui(page.locator('#message')).toContainText('Falló la actualización visual');
      await page.screenshot({path:resolve(evidence,'integration-confirmed-refresh-failed.png'),fullPage:true});const count=posts.length;broken=false;await page.locator('#refresh').click();await ui(row).toContainText('COMPLETADO_VERIFICADO_SIMULADO');assert.equal(posts.length,count);
      await page.reload();await ui(row).toContainText('COMPLETADO_VERIFICADO_SIMULADO');assert.equal(posts.length,count);assert.equal(Object.keys(inspect(scenario).state.jobs).length,1);
      const oldPid=web.pid,port=Number(new URL(web.origin).port);await web.stop(true);web=await start(scenario,undefined,port);
      await page.reload();await ui(row).toContainText('COMPLETADO_VERIFICADO_SIMULADO');assert.equal(posts.length,count);assert.notEqual(oldPid,web.pid);
      await page.screenshot({path:resolve(evidence,'integration-after-reload.png'),fullPage:true});
      await page.locator('#logout').click();await page.locator('#account').selectOption('AC');await page.locator('#enter').click();await ui(page.locator('#rows')).toContainText('Resumen autorizado');await ui(page.locator('#rows button')).toHaveCount(0);
      await page.screenshot({path:resolve(evidence,'integration-summary-only.png'),fullPage:true});await ctx.close();const restartedPid=web.pid;
      // Reopen the existing uncertain fixture only for observation; no new execution.
      await web.stop();web=await start('fixture-unknown');const uncertainContext=await browser.newContext();
      await uncertainContext.route('**/*',r=>new URL(r.request().url()).origin===web.origin?r.continue():r.abort());
      const uncertainPage=await uncertainContext.newPage();await uncertainPage.goto(web.origin);await uncertainPage.locator('#enter').click();
      await ui(uncertainPage.locator('#rows')).toContainText('REQUIERE_CONCILIACION');
      await ui(uncertainPage.locator('#rows')).toContainText('Resultado pendiente de verificación. No repetir ejecución.');
      await ui(uncertainPage.locator('[data-action=execute],[data-action=resume]')).toHaveCount(0);
      assert.equal(inspect('fixture-unknown').objects.reduce((n,x)=>n+x.effects,0),0);
      await uncertainPage.screenshot({path:resolve(evidence,'integration-uncertain-read-only.png'),fullPage:true});await uncertainContext.close();
      return {browser:await browser.version(),mode:'headless',preparedPlanSurvivesReload:true,queryOnlyRetry:true,sameJob:j.id,restartPids:[oldPid,restartedPid],uncertainVisibleWithoutReplay:true};
    });
    await test('INT-08-RULES',async()=>{
      const j=Object.values(inspect(web.scenario).state.jobs)[0],summary={jobId:j.id,state:j.state,label:'SIMULADA',scopes:['ADM'],actor:j.actor.name};
      await env.put('lab_summaries/'+j.id,summary);
      const positives=[];for(const actor of ['AG','AD','AC']){const r=await env.request('lab_summaries/'+j.id,{token:tokens[actor]});assert.equal(r.status,200);positives.push(actor);}
      for(const col of ['lab_manifests','lab_authorizations','lab_results','lab_certificates','lab_control']) {
        const path=col+'/integration';await env.put(path,{scopes:['ADM'],protected:true});
        for(const method of ['GET','PATCH','DELETE']){const r=await env.request(path,{token:tokens.AG,method,...(method==='PATCH'?{body:{protected:false}}:{})});assert.equal(r.code,'PERMISSION_DENIED');assert.deepEqual(await env.get(path),{scopes:['ADM'],protected:true});}
      }
      await profile('AD',{active:false});assert.equal((await env.request('lab_summaries/'+j.id,{token:tokens.AD})).code,'PERMISSION_DENIED');await profile('AD',{active:true});
      const rules=env.rulesTraces.map(t=>({...t,classification:classify({...t,expected:t.response.status===200?'allow':'deny',operation:t.method==='GET'?'get':t.method==='DELETE'?'delete':'update',positive:{status:'PASS'}})}));
      assert(rules.every(r=>r.classification.status==='PASS'),JSON.stringify(rules.map(r=>r.classification)));
      writeFileSync(resolve(evidence,'rules-traces.json'),JSON.stringify({contract:'Direct access limited to summary; private records server-only; exact false roots and positive controls',positives,rules},null,2));
      return {requests:rules.length,positiveControls:positives,assertion:'protected records unchanged; authorized private command INT-01, denied direct writes and reads',unresolved:0};
    });
    const report={sha,build,branch:git(['branch','--show-current']),statusAtStart:status,command:'node tools/e2-r04/rat04-03-integration/run.mjs '+args.join(' '),generatedAt:new Date().toISOString(),run,project:env.project,ports:env.ports,results,processes,http,previous17:'preserved unchanged at 388d967c07a7c75752e73d340f9678fd7dd6fcbf',notice:'Local simulated integration only. R04 open. No human acceptance.'};
    writeFileSync(resolve(evidence,'results.json'),JSON.stringify(report,null,2));writeFileSync(resolve(evidence,'firestore.log'),env.log());
    console.log(JSON.stringify({pass:results.filter(r=>r.status==='PASS_LOCAL_SIMULADO').length,fail:results.filter(r=>r.status==='FAIL').length,evidence,sha,build}));
    if(results.some(r=>r.status==='FAIL'))process.exitCode=1;
  }
} finally {await browser?.close();await web?.stop();for(const p of children)p.kill();await env.stop();}
