import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
import ts from 'typescript';
import {root,config,localEnvironment} from '../local/config.mjs';
if(config.firestore!==24080||process.env.SPAI_LOCAL_TEST_SLOT!=='r04-revision')throw Error('Sólo R04 aislada.');
Object.assign(process.env,localEnvironment());
const require=createRequire(resolve(root,'functions/package.json')),admin=require('firebase-admin'),app=admin.initializeApp({projectId:'demo-spai-tup'},'r04-style'),db=app.firestore();
const svc=require('./r04/service').createR04Service(db),get=async p=>(await db.doc(p).get()).data(),base=await get('asignaciones/r04-revision-a');
assert.equal((await get('demo_escenario/r04')).synthetic,true);
const results=[],run=Date.now().toString(36),sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),fixtureIds=[];
async function test(id,fn){try{await fn();results.push({id,result:'PASS'});console.log('PASS '+id);}catch(e){results.push({id,result:'FAIL',error:e.message});console.error('FAIL '+id,e.message);}}
async function setup(name){const id='style-'+run+'-'+name;fixtureIds.push(id);await db.doc('asignaciones/'+id).create({...base,moodleId:id,normalizedMoodleId:id,status:'EN_REVISION',revision:1,pendingDeletionRequestId:null});
 const r=await svc.execute({uid:'demo-coord-a'},{action:'r04.delete.request',targetId:id,operationId:randomUUID(),expectedRevision:1,reason:'Solicitud ficticia de regresión visual',payload:{}});
 return {id,rid:r.requestId};
}
async function command(rid,result,decision='APPROVE'){const r=await get('solicitudes_baja_r04/'+rid),a=await get('asignaciones/'+r.assignmentId);return {action:'r04.delete.resolve',targetId:rid,operationId:randomUUID(),expectedRevision:r.revision,expectedAssignmentRevision:a.revision,reason:'Motivo ficticio de verificación sin recapturar ID',payload:{decision,result,confirmed:true,simulated:true}};}
try{
 for(const outcome of ['NO_EXISTE_MOODLE','ELIMINACION_CONFIRMADA','PENDIENTE_VERIFICACION_RETIRO'])await test('ID-AUTOMATICO-'+outcome,async()=>{
  const {id,rid}=await setup(outcome),c=await command(rid,outcome,outcome==='PENDIENTE_VERIFICACION_RETIRO'?'FOLLOW_UP':'APPROVE');assert.equal(Object.hasOwn(c.payload,'verifiedMoodleId'),false);
  await svc.execute({uid:'demo-sistemas'},c);const request=await get('solicitudes_baja_r04/'+rid),audit=await get('bitacora/r04_demo-sistemas_'+c.operationId);
  assert.equal(request.verification.verifiedMoodleId,id);assert.equal(audit.moodleId,id);assert.equal(audit.verification.verifiedMoodleId,id);assert.equal(audit.verification.result,outcome);assert.equal(audit.actorId,'demo-sistemas');assert.equal(audit.reason,c.reason);assert.ok(Date.parse(audit.createdAt));
  if(outcome==='PENDIENTE_VERIFICACION_RETIRO'){assert.equal((await get('asignaciones/'+id)).status,'EN_REVISION');assert.equal((await get('asignaciones/'+id)).pendingDeletionRequestId,rid);const bad=await command(rid,outcome);await assert.rejects(()=>svc.execute({uid:'demo-sistemas'},bad),e=>e.code==='failed-precondition');}
  else assert.equal(await get('asignaciones/'+id),undefined);
 });
 await test('RECHAZA-ID-LEGADO-DISTINTO',async()=>{const {id,rid}=await setup('bad-echo'),c=await command(rid,'NO_EXISTE_MOODLE');c.payload.verifiedMoodleId='otro-id';const before=await get('asignaciones/'+id);await assert.rejects(()=>svc.execute({uid:'demo-sistemas'},c),e=>e.code==='aborted');assert.deepEqual(await get('asignaciones/'+id),before);});
 await test('RECHAZA-REVISION-OBSOLETA-SIN-CAMPO-ID',async()=>{const {id,rid}=await setup('stale'),c=await command(rid,'NO_EXISTE_MOODLE');await db.doc('asignaciones/'+id).update({revision:3});await assert.rejects(()=>svc.execute({uid:'demo-sistemas'},c),e=>e.code==='aborted');assert.equal((await get('solicitudes_baja_r04/'+rid)).status,'PENDIENTE');});
 await test('BITACORA-PRESENTACION-SIN-REESCRITURA',async()=>{const source=readFileSync(resolve(root,'src/app/core/data/audit-display.ts'),'utf8'),exports={};vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports});
  const old={id:'viejo',action:'r04.delete.resolve',description:'Original',actorName:'Responsable histórico',reason:'Motivo histórico'},before=JSON.stringify(old);const shown=exports.auditPresentation(old,[old]);assert.equal(JSON.stringify(old),before);assert.equal(shown.metadata['ID Moodle'],undefined);assert.equal(shown.user,'Responsable histórico');
  const record={...old,moodleId:'id-del-servidor',verification:{result:'NO_EXISTE_MOODLE',verifiedMoodleId:'id-del-servidor',actorName:'Actor verificador',at:'2026-11-06T22:00:00.000Z'}};const display=exports.auditPresentation(record,[record]);assert.equal(display.metadata['ID Moodle'],'id-del-servidor');assert.equal(display.metadata['Verificado por'],'Actor verificador');
 });
}finally{
 await app.delete();const folder=resolve(root,'docs/evidence/r04-seguimiento-estilo',sha.slice(0,12));mkdirSync(folder,{recursive:true});writeFileSync(resolve(folder,'server-id.json'),JSON.stringify({sha,node:process.version,at:new Date().toISOString(),fixtures:fixtureIds,scope:'Only new fictitious assignments; no existing requests/cycles/profiles modified',results},null,2));
 console.log(JSON.stringify({total:results.length,pass:results.filter(x=>x.result==='PASS').length}));process.exitCode=results.some(x=>x.result==='FAIL')?1:0;
}
