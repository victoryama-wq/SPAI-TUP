// Actual SPAI UI against the caller's owned, fixture-only local services.
// This module neither starts a backend nor reads/imports any accepted demo.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';

export async function runBrowser({url,output,afterConfirm,afterAdvance,beforeReload,
  email='sistemas.l03@example.invalid',cycleId='z-anterior',
  allowedPorts=[24080,25099,21001,25199]}) {
  const origin=new URL(url);
  assert.equal(origin.hostname,'127.0.0.1','Only owned loopback laboratory URLs');
  assert.equal(origin.protocol,'http:');
  const out=resolve(output);await mkdir(out,{recursive:true});
  const ports=new Set([+origin.port,...allowedPorts]),calls=[],blocked=[],errors=[],results=[];
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1480,height:1000},acceptDownloads:false});
  await context.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='127.0.0.1'||!ports.has(+u.port)){blocked.push(u.origin);return route.abort();}
    return route.continue();
  });
  const page=await context.newPage();page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',request=>{
    if(request.method()==='POST'&&request.url().endsWith('/c05RetirementOperator')){
      const input=request.postDataJSON()?.data;calls.push({action:input?.action,operationId:input?.operationId,planId:input?.planId,expectedCursor:input?.expectedCursor});
    }
  });
  const responseFor=action=>page.waitForResponse(response=>response.url().endsWith('/c05RetirementOperator')
    &&response.request().method()==='POST'&&response.request().postDataJSON()?.data?.action===action,{timeout:90000});
  const clickAction=async(action,button)=>{
    const waiting=responseFor(action);await button.click();const response=await waiting;const body=await response.json();
    assert.ok(response.ok(),JSON.stringify(body));assert.ok(!body.error,JSON.stringify(body));return body.result;
  };
  const mutations=()=>calls.filter(x=>['prepare','confirm','advance'].includes(x.action));
  const test=async(id,run)=>{try{results.push({id,status:'PASS',evidence:await run()});}
    catch(e){await page.screenshot({path:resolve(out,id+'-failure.png')});await writeFile(resolve(out,id+'-failure.txt'),await page.locator('body').innerText());results.push({id,status:'FAIL',error:e.stack});throw e;}};
  let plan,job;
  try{
    await page.goto(origin.origin);
    await page.getByLabel('Cuenta ficticia del emulador').selectOption(email);
    await page.getByRole('button',{name:'Ingresar a DEMO',exact:true}).click();
    await expect(page.locator('nav')).toBeVisible();
    await page.goto(origin.origin+'/ciclos');
    await test('L03-UI-ENTRY-PREPARE-CANCEL',async()=>{
      await page.getByRole('link',{name:'OPERADOR DE RETIRO · ENSAYO LOCAL',exact:true}).click();
      await expect(page).toHaveURL(/\/ciclos\/retiro-local$/);
      await expect(page.getByRole('button',{name:'PREPARAR RETIRO LOCAL',exact:true})).toBeEnabled();
      await page.getByRole('button',{name:'PREPARAR RETIRO LOCAL',exact:true}).click();
      const prepare=page.getByRole('dialog',{name:'Preparar copia del histórico',exact:true});
      await prepare.getByRole('combobox').selectOption(cycleId);
      const result=await clickAction('prepare',prepare.getByRole('button',{name:'PREPARAR COPIA',exact:true}));
      plan=result.plan;assert.equal(plan.state,'VERIFICADO_ENSAYO_LOCAL',JSON.stringify(plan));
      await expect(prepare).not.toBeVisible();
      const row=page.locator('tbody tr').filter({hasText:plan.planId});
      await expect(row).toContainText('Copia verificada');
      await row.getByRole('button',{name:'CONFIRMAR RETIRO LOCAL',exact:true}).click();
      const confirmation=page.getByRole('dialog',{name:'Confirmar retiro local',exact:true});
      await expect(confirmation.getByRole('checkbox')).not.toBeChecked();
      await expect(confirmation.getByRole('button',{name:'INICIAR RETIRO LOCAL',exact:true})).toBeDisabled();
      await confirmation.screenshot({path:resolve(out,'L03-confirmation-before-cancel.png')});
      const before=mutations().length;
      await confirmation.getByRole('button',{name:'CANCELAR',exact:true}).click();
      await expect(confirmation).not.toBeVisible();assert.equal(mutations().length,before);
      await expect(row).toContainText('Sin ejecutar');
      return{planId:plan.planId,copySha:plan.copySha,manifestSha:plan.manifestSha,cancelSentCommand:false,confirmationPreselected:false};
    });
    await test('L03-UI-CONFIRM-EXPLICIT-BATCH',async()=>{
      const row=page.locator('tbody tr').filter({hasText:plan.planId});
      await row.getByRole('button',{name:'CONFIRMAR RETIRO LOCAL',exact:true}).click();
      const confirmation=page.getByRole('dialog',{name:'Confirmar retiro local',exact:true});
      const reason=confirmation.locator('#retirement-reason');
      await expect(reason).toHaveAttribute('maxlength','1000');
      await reason.fill('x'.repeat(1001));assert.equal((await reason.inputValue()).length,1000);
      await confirmation.locator('#retirement-reason').fill('Ensayo L03: retiro del histórico ficticio con copia verificada');
      await confirmation.getByRole('checkbox').check();
      const start=await clickAction('confirm',confirmation.getByRole('button',{name:'INICIAR RETIRO LOCAL',exact:true}));
      job=start.job??start.plan?.job;assert.equal(job.status,'EN_RETIRO');assert.equal(job.cursor,0);assert.equal(job.slotReleased,false);
      await expect(confirmation).not.toBeVisible();await expect(row).toContainText('Retiro local en curso');
      await afterConfirm?.({plan,job,page});
      await row.getByRole('button',{name:'REANUDAR SIGUIENTE LOTE',exact:true}).click();
      const next=page.getByRole('dialog',{name:'Reanudar el trabajo',exact:true});
      await expect(next.getByRole('checkbox')).not.toBeChecked();
      await next.locator('#retirement-reason').fill('Ensayo L03: siguiente lote explícito');
      await next.getByRole('checkbox').check();
      const step=await clickAction('advance',next.getByRole('button',{name:'CONFIRMAR SIGUIENTE LOTE',exact:true}));
      const advanced=step.job??step.plan?.job;assert.equal(advanced.jobId,job.jobId);assert.equal(advanced.cursor,1);assert.equal(advanced.slotReleased,false);
      job=advanced;await expect(next).not.toBeVisible();await expect(row).toContainText('1 /');
      await page.screenshot({path:resolve(out,'L03-one-batch-confirmed.png')});
      await afterAdvance?.({plan,job,page});
      return{jobId:job.jobId,planId:plan.planId,cursor:job.cursor,slotReleased:job.slotReleased,explicitBatches:1,reasonMaxLength:1000};
    });
    await test('L03-UI-RELOAD-SAME-JOB-NO-EXECUTION',async()=>{
      const before=mutations().length;
      await beforeReload?.({plan,job,page});
      await page.reload();
      const row=page.locator('tbody tr').filter({hasText:plan.planId});
      await expect(row).toContainText('1 /');
      const refreshed=await clickAction('status',row.getByRole('button',{name:'VER AVANCE',exact:true}));
      const persisted=refreshed.job??refreshed.plan?.job;
      assert.equal(persisted.jobId,job.jobId);assert.equal(persisted.cursor,job.cursor);
      assert.equal(refreshed.plan.copySha,plan.copySha);assert.equal(refreshed.plan.manifestSha,plan.manifestSha);
      assert.equal(mutations().length,before,'Reload or progress query must not execute');
      await expect(page.getByRole('region',{name:'Detalle del plan'})).toContainText(job.jobId);
      await page.screenshot({path:resolve(out,'L03-after-reload-same-work.png')});
      return{jobId:persisted.jobId,cursor:persisted.cursor,copyUnchanged:true,manifestUnchanged:true,mutationsDuringReload:0};
    });
    await test('L03-UI-LOST-RESPONSE-RELOAD-RECEIPT-ONLY',async()=>{
      const row=page.locator('tbody tr').filter({hasText:plan.planId});
      const cursorBefore=job.cursor,commandsBefore=mutations().length;
      assert.equal(job.status,'EN_RETIRO','Fixture must have an unfinished batch available');
      let lostOperation,serverResult,intercepted=0;
      const lostResponse=async route=>{
        const input=route.request().postDataJSON()?.data;
        if(input?.action!=='advance')return route.continue();
        intercepted++;lostOperation=input.operationId;
        const response=await route.fetch(),body=await response.json();
        assert.ok(response.ok(),JSON.stringify(body));assert.ok(!body.error,JSON.stringify(body));
        serverResult=body.result;
        // The actual command completed; only its response to the UI is lost.
        await route.abort('failed');
      };
      await page.route('**/c05RetirementOperator',lostResponse);
      await row.getByRole('button',{name:'REANUDAR SIGUIENTE LOTE',exact:true}).click();
      const next=page.getByRole('dialog',{name:'Reanudar el trabajo',exact:true});
      await next.locator('#retirement-reason').fill('Ensayo L03: respuesta perdida tras confirmar un lote');
      await next.getByRole('checkbox').check();
      await next.getByRole('button',{name:'CONFIRMAR SIGUIENTE LOTE',exact:true}).click();
      await expect(next).not.toBeVisible();
      await expect(page.getByRole('alert')).toContainText('Resultado desconocido');
      assert.equal(intercepted,1);assert.ok(lostOperation);
      const committed=serverResult.job??serverResult.plan?.job;
      assert.equal(committed.jobId,job.jobId);assert.equal(committed.cursor,cursorBefore+1);
      await page.screenshot({path:resolve(out,'L03-response-lost-before-reload.png')});
      await page.unroute('**/c05RetirementOperator',lostResponse);
      await page.reload();
      await expect(page.getByRole('button',{name:'CONSULTAR RECIBO',exact:true})).toBeVisible();
      await expect(page.locator('.unknown')).toContainText(lostOperation);
      await expect(page.getByRole('button',{name:'PREPARAR RETIRO LOCAL',exact:true})).toBeDisabled();
      await expect(page.getByRole('button',{name:'REANUDAR SIGUIENTE LOTE',exact:true})).toBeDisabled();
      const recovered=await clickAction('receipt',page.getByRole('button',{name:'CONSULTAR RECIBO',exact:true}));
      assert.equal(recovered.state,'CONFIRMED');
      const receiptJob=recovered.result?.job??recovered.result?.plan?.job;
      assert.equal(receiptJob.jobId,job.jobId);assert.equal(receiptJob.cursor,cursorBefore+1);job=receiptJob;
      await expect(page.getByText('Resultado confirmado por el recibo original. No se repitió la operación.',{exact:true})).toBeVisible();
      await expect(row).toContainText(`${job.cursor} /`);
      assert.equal(mutations().length,commandsBefore+1,'Reload and receipt must not repeat the command');
      assert.equal(calls.filter(c=>c.action==='advance'&&c.operationId===lostOperation).length,1);
      await page.screenshot({path:resolve(out,'L03-response-recovered-after-reload.png')});
      return{jobId:job.jobId,operationId:lostOperation,cursorBefore,cursorAfter:job.cursor,commandPosts:1,receiptOnlyAfterReload:true};
    });
    await test('L03-UI-REJECTED-RECEIPT-MOTIVE-SURVIVES-REFRESH',async()=>{
      const row=page.locator('tbody tr').filter({hasText:plan.planId});
      const cursorBefore=job.cursor,commandsBefore=mutations().length;
      assert.equal(job.status,'EN_RETIRO','The rejected request must leave the existing job unchanged');
      let rejectedOperation,rejectionMessage,intercepted=0;
      const invalidReasonThenLoseResponse=async route=>{
        const input=route.request().postDataJSON()?.data;
        if(input?.action!=='advance')return route.continue();
        intercepted++;rejectedOperation=input.operationId;
        // Controlled invalid input goes to the real authenticated local server.
        // No response or receipt is mocked: server must persist its actual rejection.
        const response=await route.fetch({postData:JSON.stringify({data:{...input,reason:'x'.repeat(1001)}})});
        const body=await response.json();
        assert.ok(!response.ok(),JSON.stringify(body));assert.equal(body.error?.details?.noEffects,true,JSON.stringify(body));
        rejectionMessage=body.error.message;
        await route.abort('failed');
      };
      await page.route('**/c05RetirementOperator',invalidReasonThenLoseResponse);
      await row.getByRole('button',{name:'REANUDAR SIGUIENTE LOTE',exact:true}).click();
      const next=page.getByRole('dialog',{name:'Reanudar el trabajo',exact:true});
      await next.locator('#retirement-reason').fill('Ensayo L03: recuperar el rechazo persistido tras perder la respuesta');
      await next.getByRole('checkbox').check();
      await next.getByRole('button',{name:'CONFIRMAR SIGUIENTE LOTE',exact:true}).click();
      await expect(next).not.toBeVisible();
      await expect(page.getByRole('alert')).toContainText('Resultado desconocido');
      assert.equal(intercepted,1);assert.ok(rejectedOperation);assert.ok(rejectionMessage);
      await page.unroute('**/c05RetirementOperator',invalidReasonThenLoseResponse);
      await page.reload();
      await expect(page.locator('.unknown')).toContainText(rejectedOperation);
      const recovered=await clickAction('receipt',page.getByRole('button',{name:'CONSULTAR RECIBO',exact:true}));
      assert.equal(recovered.state,'REJECTED');assert.equal(recovered.message,rejectionMessage);
      const explanation=`Operación rechazada; no se aplicó el paso. ${rejectionMessage}`;
      await expect(page.getByText(explanation,{exact:true})).toBeVisible();
      await expect(row).toContainText(`${cursorBefore} /`);
      await expect(page.getByRole('button',{name:'CONSULTAR RECIBO',exact:true})).toHaveCount(0);
      await clickAction('list',page.getByRole('button',{name:'ACTUALIZAR CONSULTA',exact:true}));
      await expect(page.getByText(explanation,{exact:true})).toBeVisible();
      const status=await clickAction('status',row.getByRole('button',{name:'VER AVANCE',exact:true}));
      const unchanged=status.job??status.plan?.job;
      assert.equal(unchanged.jobId,job.jobId);assert.equal(unchanged.cursor,cursorBefore);
      assert.equal(mutations().length,commandsBefore+1);
      assert.equal(calls.filter(c=>c.action==='advance'&&c.operationId===rejectedOperation).length,1);
      await page.screenshot({path:resolve(out,'L03-rejected-receipt-after-read-only-refresh.png')});
      return{jobId:job.jobId,operationId:rejectedOperation,cursorBefore,cursorAfter:unchanged.cursor,
        invalidReasonLength:1001,source:'Actual server rejection persisted before execution; response lost by transport interception',
        receiptState:recovered.state,rejectionMessage,preservedAfterListRefresh:true,commandPosts:1};
    });
    await test('L03-UI-CONFIRMED-REFRESH-FAILED-READ-ONLY-RETRY',async()=>{
      const row=page.locator('tbody tr').filter({hasText:plan.planId});
      const cursorBefore=job.cursor,commandsBefore=mutations().length;
      assert.equal(job.status,'EN_RETIRO','Fixture must have a further unfinished batch available');
      let failedLists=0,shouldFail=true;
      const failRefresh=route=>{
        if(route.request().postDataJSON()?.data?.action==='list'&&shouldFail){shouldFail=false;failedLists++;return route.abort('failed');}
        return route.continue();
      };
      await page.route('**/c05RetirementOperator',failRefresh);
      await row.getByRole('button',{name:'REANUDAR SIGUIENTE LOTE',exact:true}).click();
      const next=page.getByRole('dialog',{name:'Reanudar el trabajo',exact:true});
      await next.locator('#retirement-reason').fill('Ensayo L03: confirmación preservada frente a consulta fallida');
      await next.getByRole('checkbox').check();
      const result=await clickAction('advance',next.getByRole('button',{name:'CONFIRMAR SIGUIENTE LOTE',exact:true}));
      const confirmedJob=result.job??result.plan?.job;
      assert.equal(confirmedJob.jobId,job.jobId);assert.equal(confirmedJob.cursor,cursorBefore+1);job=confirmedJob;
      await expect(next).not.toBeVisible();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByText('Paso confirmado. La consulta no ejecuta otro lote.',{exact:true})).toBeVisible();
      assert.equal(failedLists,1);
      await expect(page.getByRole('button',{name:'CONSULTAR RECIBO',exact:true})).toHaveCount(0);
      await expect(page.getByRole('button',{name:'PREPARAR RETIRO LOCAL',exact:true})).toBeDisabled();
      await page.screenshot({path:resolve(out,'L03-confirmed-with-failed-refresh.png')});
      await page.unroute('**/c05RetirementOperator',failRefresh);
      await clickAction('list',page.getByRole('button',{name:'ACTUALIZAR CONSULTA',exact:true}));
      await expect(row).toContainText(`${job.cursor} /`);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(page.getByText('Paso confirmado. La consulta no ejecuta otro lote.',{exact:true})).toBeVisible();
      assert.equal(mutations().length,commandsBefore+1,'Retry must query only; no second confirmed command');
      await page.screenshot({path:resolve(out,'L03-confirmed-read-only-refresh-recovered.png')});
      return{jobId:job.jobId,cursorBefore,cursorAfter:job.cursor,confirmationPreserved:true,failedListQueries:1,mutationPosts:1,retryAction:'list'};
    });
  }catch(e){errors.push(e.message);}
  finally{
    const report={browser:{name:'Microsoft Edge',version:browser.version(),mode:'headless',viewport:{width:1480,height:1000}},url:origin.origin,scope:'Actual SPAI Angular UI, own fictional Auth/Firestore + authenticated local operator adapter; no deployed services',results,calls,blocked,errors,finalJob:job,planId:plan?.planId};
    await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));
    await context.close();await browser.close();
  }
  return {results,calls,blocked,errors,plan,job,output:resolve(out,'browser-results.json')};
}
