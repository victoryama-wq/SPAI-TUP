import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {root,config,localEnvironment} from '../local/config.mjs';
import {fixtures} from '../local/fixtures.mjs';
if(config.firestore!==24080||process.env.SPAI_LOCAL_TEST_SLOT!=='r04-revision')throw Error('Sólo R04 aislada ficticia.');
Object.assign(process.env,localEnvironment());
const require=createRequire(resolve(root,'functions/package.json')),admin=require('firebase-admin'),app=admin.initializeApp({projectId:'demo-spai-tup'},'r04-disabled'),db=app.firestore();
const r03=require('./r03/service').createR03Service(db),r04=require('./r04/service').createR04Service(db),get=async p=>(await db.doc(p).get()).data();
assert.equal((await get('demo_escenario/r04')).synthetic,true);
const base=fixtures().find(x=>x.path==='asignaciones/demo-asignacion-a').data,run=Date.now().toString(36),results=[],sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),ids=[];
async function test(id,fn){try{await fn();results.push({id,result:'PASS'});console.log('PASS '+id);}catch(e){results.push({id,result:'FAIL',error:e.message});console.error('FAIL '+id,e.message);}}
async function setup(suffix){const id='disabled-'+run+'-'+suffix;ids.push(id);await db.doc('asignaciones/'+id).create({...base,moodleId:id,normalizedMoodleId:id,status:'EN_REVISION',revision:1,pendingDeletionRequestId:null,sharedGroups:[],sharedPrograms:[],sourceAssignmentId:'',assignmentType:'REGULAR'});
 const out=await r04.execute({uid:'demo-coord-a'},{action:'r04.delete.request',operationId:randomUUID(),targetId:id,expectedRevision:1,reason:'Baja ficticia: prueba de inhabilitación',payload:{}});return {id,rid:out.requestId};}
async function decision(rid,action,result='NO_EXISTE_MOODLE'){const r=await get('solicitudes_baja_r04/'+rid),a=await get('asignaciones/'+r.assignmentId);return {action:'r04.delete.resolve',operationId:randomUUID(),targetId:rid,expectedRevision:r.revision,expectedAssignmentRevision:a.revision,reason:'Resolución ficticia de baja bloqueada',payload:{decision:action,result,confirmed:true,simulated:true}};}
try{
 for(const uid of ['demo-coord-a','demo-sistemas','demo-auxiliar'])await test('BLOQUEO-TODOS-LOS-CAMBIOS-'+uid,async()=>{
  const {id}=await setup(uid),before=await get('asignaciones/'+id),cycle=await get('ciclos/demo-27-1');
  const actions=[['assignment.edit',{observations:'Intento de edición durante baja'}],['assignment.correctMoodleId',{previousId:id,moodleId:id+'-nuevo',tab:'ORDINARIA'}],['enrollment.edit',{studentEnrollments:'otro-estudiante'}],['share.link',{group:'27-1 DER 11 01'}],['share.unlink',{group:'27-1 DER 11 01'}],['moodle.status',{status:'CARGADO_MOODLE'}],['moodle.confirm',{}]];
  for(const [action,payload] of actions){const operationId=randomUUID();await assert.rejects(()=>r03.execute({uid},{action,operationId,targetId:id,expectedRevision:before.revision,expectedCycleRevision:cycle.revision||0,reason:'Intento ficticio sobre asignación pendiente de baja',payload}),e=>e.code==='failed-precondition'&&/BAJA_PENDIENTE/.test(e.message));assert.deepEqual(await get('asignaciones/'+id),before);assert.equal(await get('operaciones_r03/'+uid+'_'+operationId),undefined);}
 });
 await test('PENDIENTE-CONSERVA-VISIBLE-E-INHABILITADA',async()=>{const {id,rid}=await setup('pending');await r04.execute({uid:'demo-sistemas'},await decision(rid,'FOLLOW_UP','PENDIENTE_VERIFICACION_RETIRO'));const a=await get('asignaciones/'+id);assert.equal(a.status,'EN_REVISION');assert.equal(a.pendingDeletionRequestId,rid);assert.equal((await get('solicitudes_baja_r04/'+rid)).status,'PENDIENTE');});
 await test('RECHAZO-RETIRA-SOLO-BLOQUEO-Y-PERMITE-EDITAR',async()=>{const {id,rid}=await setup('reject');await r04.execute({uid:'demo-sistemas'},await decision(rid,'REJECT'));const a=await get('asignaciones/'+id);assert.equal(a.status,'EN_REVISION');assert.equal(a.pendingDeletionRequestId,null);await r03.execute({uid:'demo-sistemas'},{action:'assignment.edit',operationId:randomUUID(),targetId:id,expectedRevision:a.revision,reason:'Edición legítima tras rechazo de la solicitud',payload:{observations:'Rehabilitada con captura y permisos vigentes'}});assert.equal((await get('asignaciones/'+id)).observations,'Rehabilitada con captura y permisos vigentes');});
 await test('APROBACION-RETIRA-ACTIVA-Y-CONSERVA-COPIA',async()=>{const {id,rid}=await setup('approve');const before=await get('asignaciones/'+id);await r04.execute({uid:'demo-sistemas'},await decision(rid,'APPROVE'));assert.equal(await get('asignaciones/'+id),undefined);assert.equal((await get('solicitudes_baja_r04/'+rid)).status,'APROBADA');const archive=await db.collection('recuperacion_asignaciones').where('requestId','==',rid).get();assert.equal(archive.size,1);assert.deepEqual(archive.docs[0].data().snapshot,before);});
}finally{await app.delete();const folder=resolve(root,'docs/evidence/r04-baja-inhabilitada',sha.slice(0,12));mkdirSync(folder,{recursive:true});writeFileSync(resolve(folder,'server.json'),JSON.stringify({sha,at:new Date().toISOString(),node:process.version,fixtures:ids,scope:'Only new synthetic records; existing requests, profiles and cycles untouched',results},null,2));console.log(JSON.stringify({total:results.length,pass:results.filter(x=>x.result==='PASS').length}));process.exitCode=results.some(x=>x.result==='FAIL')?1:0;}
