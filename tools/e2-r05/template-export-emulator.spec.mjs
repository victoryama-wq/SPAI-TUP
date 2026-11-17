import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { withFirestoreLab } from '../e2-r04/c05-plan/firestore-lab.mjs';

const root=resolve(import.meta.dirname,'../..');
const admin=createRequire(resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const require=createRequire(import.meta.url);
const {createTemplateExportService}=require('../../functions/r05/template-export.js');
const {createTemplateCatalogService}=require('../../functions/r05/template-catalog.js');
const {createR03Service}=require('../../functions/r03/service.js');
const parent=resolve(root,'.local/r05-export-emulator');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'run-'));let app;
try {
 await withFirestoreLab(folder,async lab=>{
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
  app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'r05-export-'+Date.now());
  const db=app.firestore(),actor={uid:'systems'},catalog=createTemplateCatalogService(db),execute=createTemplateExportService(db);
  await db.doc('usuarios/systems').set({authUid:'systems',status:'Activo',permissionSchemaVersion:2,baseRole:'ADMIN_GENERAL',name:'Sistemas ficticio'});
  await db.doc('usuarios/denied').set({authUid:'denied',status:'Activo',permissionSchemaVersion:2,baseRole:'CUSTOM',name:'Consulta ficticia',permissions:{moodle:'VIEW'},scope:{programs:['*'],cycles:['*']}});
  await db.doc('r04_control/release-policy').set({schemaVersion:1,state:'READY',protectedCatalogs:true});
  await db.doc('moodle_plantillas/legacy').set({templateCourse:'LEGACY',name:'Plantilla anterior',status:'Activo'});
  const assignment=id=>({cycle:'27-1',program:'MAH',status:'EN_REVISION',revision:0,subjectName:id});
  await db.doc('asignaciones/legacy-a').set(assignment('legacy-a'));
  const input=(op,id,version,templateId,course,name,revision=0)=>({operationId:op,cycle:'27-1',activeVersionId:version,
    items:[{assignmentId:id,revision,templateId,templateCourse:course,templateName:name}]});
  const legacy=input('legacy-op','legacy-a',null,'legacy','LEGACY','Plantilla anterior');
  await assert.rejects(execute({uid:'denied'},legacy),e=>e.code==='permission-denied');
  await db.doc('configuracion/moodle_catalogo_plantillas').set({schemaVersion:1});
  await assert.rejects(execute(actor,legacy),e=>e.code==='failed-precondition');
  await db.doc('configuracion/moodle_catalogo_plantillas').delete(); // Sólo documento ficticio del emulador propio.
  const done=await execute(actor,legacy);assert.equal(done.state,'LISTO');
  await execute(actor,legacy);
  let row=(await db.doc('asignaciones/legacy-a').get()).data();assert.equal(row.revision,1);assert.equal(row.moodleTemplateHistory.length,1);
  assert.equal(row.moodleTemplateHistory[0].catalogOrigin,'LEGADO');assert.equal(row.moodleTemplateHistory[0].kind,'CSV_PREPARADO');
  const template={templateCourse:'NEW',name:'Nueva versión',modality:'Demo',programCode:'',status:'Activo'};
  const p=await catalog(actor,{action:'prepare',operationId:'catalog-prepare',rows:[template]});
  await catalog(actor,{action:'verify',operationId:'catalog-verify',lotId:p.lotId});
  await catalog(actor,{action:'activate',operationId:'catalog-activate',lotId:p.lotId,expectedActiveVersionId:null});
  row=(await db.doc('asignaciones/legacy-a').get()).data();
  assert.equal(row.moodleTemplateHistory[0].templateCourse,'LEGACY');assert.equal(row.moodleTemplateHistory[0].name,'Plantilla anterior');
  await assert.rejects(execute(actor,input('stale','legacy-a',null,'legacy','LEGACY','Plantilla anterior',1)),e=>e.code==='aborted');
  const activeRows=await db.collection('moodle_catalogos_plantillas').doc(p.lotId).collection('filas').get();const tid=activeRows.docs[0].id;
  await execute(actor,input('new-op','legacy-a',p.lotId,tid,'NEW','Nueva versión',1));
  row=(await db.doc('asignaciones/legacy-a').get()).data();assert.equal(row.moodleTemplateHistory.length,2);
  assert.equal(row.moodleTemplateHistory[1].catalogVersionId,p.lotId);
  const p2=await catalog(actor,{action:'prepare',operationId:'replace-prepare',rows:[{...template,templateCourse:'NEW2',name:'Siguiente'}]});
  await catalog(actor,{action:'verify',operationId:'replace-verify',lotId:p2.lotId});
  await catalog(actor,{action:'activate',operationId:'replace-activate',lotId:p2.lotId,expectedActiveVersionId:p.lotId});
  row=(await db.doc('asignaciones/legacy-a').get()).data();assert.equal(row.moodleTemplateHistory[1].catalogVersionId,p.lotId);
  assert.equal(row.moodleTemplateHistory[1].templateCourse,'NEW');assert.equal(row.moodleTemplateHistory[1].name,'Nueva versión');
  await db.doc('ciclos/cycle').set({code:'27-1',status:'Captura',revision:1});
  const selectedRef=createHash('sha256').update(JSON.stringify(['systems','new-op'])).digest('hex');
  await createR03Service(db).execute(actor,{action:'moodle.status',operationId:'confirm-loaded',targetId:'legacy-a',
    expectedRevision:row.revision,payload:{status:'CARGADO_MOODLE',templateExportRef:selectedRef}});
  row=(await db.doc('asignaciones/legacy-a').get()).data();assert.equal(row.status,'CARGADO_MOODLE');
  assert.equal(row.moodleTemplateHistory[1].catalogVersionId,p.lotId);
  const latest=(await db.collection('moodle_catalogos_plantillas').doc(p2.lotId).collection('filas').get()).docs[0].id;
  await db.doc('asignaciones/invalid').set(assignment('invalid'));
  await assert.rejects(execute(actor,input('bad','invalid',p2.lotId,latest,'FALSO','Siguiente')),e=>e.code==='aborted');
  assert.equal((await db.doc('asignaciones/invalid').get()).data().revision,0);
  const cancelled=input('cancel-test','invalid',p2.lotId,latest,'NEW2','Siguiente');
  const beforeStage=createTemplateExportService(db,{beforeChunk:async()=>{throw Error('respuesta interrumpida');}});
  await assert.rejects(beforeStage(actor,cancelled),/respuesta interrumpida/);
  assert.equal((await execute(actor,{action:'cancel',operationId:'cancel-test'})).state,'CANCELADO');
  await assert.rejects(execute(actor,cancelled),e=>e.code==='failed-precondition');
  assert.equal((await db.doc('asignaciones/invalid').get()).data().revision,0);
  if(process.argv.includes('--capacity-1000')) {
  for(let start=0;start<1000;start+=200){const batch=db.batch();for(let i=start;i<start+200;i++)batch.set(db.doc('asignaciones/c'+i),assignment('c'+i));await batch.commit();}
  const large={operationId:'capacity-1000',cycle:'27-1',activeVersionId:p2.lotId,items:Array.from({length:1000},(_,i)=>
    ({assignmentId:'c'+i,revision:0,templateId:latest,templateCourse:'NEW2',templateName:'Siguiente'}))};
  assert.equal((await execute(actor,large)).rowCount,1000);
  assert.equal((await db.doc('asignaciones/c999').get()).data().moodleTemplateHistory[0].catalogVersionId,p2.lotId);
  }
  if(!process.argv.includes('--status-only')&&!process.argv.includes('--capacity-1000')) {
  const bulk=db.batch();for(let i=0;i<201;i++)bulk.set(db.doc('asignaciones/a'+i),assignment('a'+i));await bulk.commit();
  const many={operationId:'many',cycle:'27-1',activeVersionId:p2.lotId,items:Array.from({length:201},(_,i)=>
    ({assignmentId:'a'+i,revision:0,templateId:latest,templateCourse:'NEW2',templateName:'Siguiente'}))};
  let interrupted=false;
  const interruptedExecute=createTemplateExportService(db,{beforeChunk:async({start})=>{if(start===100&&!interrupted){interrupted=true;throw Error('interrupción ficticia');}}});
  await assert.rejects(interruptedExecute(actor,many),/interrupción ficticia/);
  assert.equal((await db.doc('asignaciones/a0').get()).data().revision,1);
  assert.equal((await db.doc('asignaciones/a100').get()).data().revision,0);
  const resumed=await execute(actor,many);assert.equal(resumed.rowCount,201);
  assert.equal((await db.doc('asignaciones/a200').get()).data().moodleTemplateHistory[0].catalogVersionId,p2.lotId);
  await db.doc('asignaciones/race').set(assignment('race'));
  const first=input('race-1','race',p2.lotId,latest,'NEW2','Siguiente'),second={...first,operationId:'race-2'};
  const outcomes=await Promise.allSettled([execute(actor,first),execute(actor,second)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await db.doc('asignaciones/race').get()).data().moodleTemplateHistory.length,1);
  }
  console.log(process.argv.includes('--capacity-1000')
    ? 'template-export-emulator: PASS (1000 asignaciones ficticias)'
    : process.argv.includes('--status-only')
    ? 'template-export-emulator: PASS (historial conservado al confirmar estado CARGADO_MOODLE)'
    : 'template-export-emulator: PASS (permisos, legado, reemplazos, repetición, conflicto, 201 filas, interrupción y concurrencia)');
 },{realRules:true});
} finally {if(app)await app.delete();delete process.env.FIRESTORE_EMULATOR_HOST;}
