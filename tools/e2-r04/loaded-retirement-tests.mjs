import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { root, config, localEnvironment } from '../local/config.mjs';
import { fixtures } from '../local/fixtures.mjs';

if (config.firestore !== 24080 || process.env.SPAI_LOCAL_TEST_SLOT !== 'r04-revision' ||
    process.env.SPAI_LOCAL_TEST_ISOLATED !== 'true' || process.env.SPAI_LOCAL_SYNTHETIC !== 'true') throw Error('Sólo emulador R04 aislado.');
Object.assign(process.env, localEnvironment());
const require = createRequire(resolve(root, 'functions/package.json'));
const admin = require('firebase-admin'), projectId = 'demo-spai-tup';
const database = 'r04-loaded-' + randomUUID().slice(0, 12);
const app = admin.initializeApp({projectId}, 'r04-loaded');
const db = require('firebase-admin/firestore').getFirestore(app, database);
assert.equal(db.databaseId, database);
assert.equal((await db.listCollections()).length, 0, 'La base aislada debe estar vacía.');
const {createR04Service, loadedRecoveryId} = require('./r04/service');
const r04 = createR04Service(db), r03 = require('./r03/service').createR03Service(db);
const sys = {uid:'demo-sistemas'}, aux = {uid:'demo-auxiliar'}, coord = {uid:'demo-coord-a'};
const docs = fixtures().filter(x=>!x.path.startsWith('asignaciones/')&&!x.path.startsWith('ciclos/')&&!x.path.startsWith('solicitudes_'));
const cycle = db.doc('ciclos/demo-27-1'), delegation = db.doc('delegaciones/loaded-grant');
const capabilities = ['DELETE_LOADED_ASSIGNMENTS','CONFIRM_MOODLE_RETIREMENT','VIEW_DELETED_ASSIGNMENTS','RECOVER_DELETED_RECORDS'];
const grant = {id:delegation.id,userId:aux.uid,status:'ACTIVE',permissions:{asignaciones:'EDIT'},
  scope:{programs:['ADM'],cycles:['27-1'],teachers:['demo-docente-1'],fields:[]},capabilities,expiresAtMillis:Date.now()+86400000};
docs.find(x=>x.path==='usuarios/demo-auxiliar').data.delegationId = delegation.id;
docs.push({path:cycle.path,data:{code:'27-1',status:'Captura',revision:1,specialsEnabled:false}},
  {path:'ciclo_control/operativo',data:{state:'READY',cycleId:cycle.id,specialsEnabled:false}},{path:delegation.path,data:grant});
const base = fixtures().find(x=>x.path==='asignaciones/demo-asignacion-a').data;
const get = async path => (await db.doc(path).get()).data();
const results = [];
async function test(id, fn) {
  try { await fn(); results.push({id,result:'PASS'}); }
  catch (e) { results.push({id,result:'FAIL',error:e.stack}); process.exitCode=1; }
  console.log(JSON.stringify(results.at(-1)));
}
async function setup(label, extra={}) {
  const id = 'loaded-'+label+'-'+randomUUID().slice(0, 8), subjectId='LOAD'+randomUUID().slice(0, 8).toUpperCase();
  const snapshot = {...base, subjectId, subjectName:'Materia ficticia '+label, moodleId:id,normalizedMoodleId:id,status:'CARGADO_MOODLE',revision:1,...extra};
  await db.doc('asignaturas/'+subjectId).create({subjectId,name:snapshot.subjectName,status:'Activo'});
  await db.doc('asignaciones/'+id).create(snapshot);
  return {id, rid:loadedRecoveryId(id,1), snapshot};
}
function baja(x, extra={}) {
  return {action:'r04.delete.loaded',operationId:randomUUID(),targetId:x.id,expectedRevision:1,reason:'Baja ficticia controlada',payload:{confirmed:true,expectedCycleRevision:1},...extra};
}
function declare(x, extra={}) {
  return {action:'r04.moodleRetirement.confirm',operationId:randomUUID(),targetId:x.rid,expectedRevision:1,reason:'Retiro declarado ficticio',payload:{confirmed:true,simulated:true},...extra};
}
async function restore(x) {
  const d=await r04.recoveryDetail(sys,{targetId:x.rid});
  return r04.execute(sys,{action:'r04.assignment.restore',operationId:randomUUID(),targetId:x.rid,expectedRevision:d.record.revision,
    expectedAssignmentRevision:d.record.snapshot.revision,reason:'Restauración ficticia controlada',
    payload:{confirmed:true,expectedCycleRevision:d.cycleRevision,generation:d.record.generation,archiveHash:d.archiveHash}});
}
const eventKey=(actor,c)=>'r04_'+actor.uid+'_'+c.operationId;
const archived=x=>get('recuperacion_asignaciones/'+x.rid);
const tracking=x=>get('retiros_moodle_r04/'+x.rid);
try {
  await db.runTransaction(async tx=>{for(const d of docs)tx.create(db.doc(d.path),d.data);});
  await test('R04-CARGADA-01-SEPARACION-REINTENTO-Y-NOTIFICACION',async()=>{
    const x=await setup('separate'),c=baja(x),key=eventKey(sys,c);
    const [first,second]=await Promise.all([r04.execute(sys,c),r04.execute(sys,c)]);
    assert.deepEqual(first,second);
    assert.equal((await r04.result(sys,{operationId:c.operationId})).state,'CONFIRMED');
    assert.equal(await get('asignaciones/'+x.id),undefined);
    assert.deepEqual((await archived(x)).snapshot,x.snapshot);
    assert.equal((await tracking(x)).status,'PENDING');
    await assert.rejects(()=>r04.exportCheck(sys,{ids:[x.id],cycle:'27-1'}));
    assert.equal((await db.collection('bitacora').where('operationId','==',c.operationId).get()).size,1);
    assert.equal((await db.collection('eventos_r03').where('operationId','==',c.operationId).get()).size,1);
    const calls=[],deliver=require('./r03/notifications').deliver;
    const transport={send:async p=>{calls.push(p.deduplicationKey);return {receiptId:p.deduplicationKey};}};
    for(let i=0;i<2;i++)await deliver(db,key,{local:true,transport});
    const event=await get('eventos_r03/'+key);
    assert.ok(event.recipients.length>0);assert.equal(calls.length,event.recipients.length);
    assert.equal(new Set(calls).size,calls.length);
    assert.equal((await db.collection('notificaciones').where('r03EventId','==',key).get()).size,calls.length);
    await assert.rejects(()=>r04.execute(sys,{...c,reason:'Otro motivo'}),{code:'already-exists'});
  });
  await test('R04-CARGADA-02-DELEGACION-CICLO-Y-VERSION',async()=>{
    const x=await setup('guards');
    await assert.rejects(()=>r04.execute(coord,baja(x)),{code:'permission-denied'});
    await assert.rejects(()=>r04.execute(sys,baja(x,{reason:'  '})),{code:'invalid-argument'});
    await assert.rejects(()=>r04.execute(sys,baja(x,{payload:{confirmed:false,expectedCycleRevision:1}})),{code:'invalid-argument'});
    await assert.rejects(()=>r04.execute(sys,baja(x,{expectedRevision:0})),{code:'aborted'});
    await assert.rejects(()=>r04.execute(sys,baja(x,{payload:{confirmed:true,expectedCycleRevision:0}})),{code:'aborted'});
    await cycle.update({status:'Captura cerrada'});
    try { await assert.rejects(()=>r04.execute(sys,baja(x)),{code:'failed-precondition'}); } finally { await cycle.update({status:'Captura'}); }
    await delegation.update({status:'REVOKED'});
    try { await assert.rejects(()=>r04.execute(aux,baja(x)),{code:'permission-denied'}); } finally { await delegation.set(grant); }
    assert.deepEqual(await get('asignaciones/'+x.id),x.snapshot);
    assert.equal(await archived(x),undefined);assert.equal(await tracking(x),undefined);
    await r04.execute(aux,baja(x));assert.equal((await archived(x)).deletedByUid,aux.uid);
  });
  await test('R04-CARGADA-03-VINCULOS-Y-CURSO-VIGENTE',async()=>{
    const x=await setup('shared',{shared:true,sharedGroups:['27-1 DER 11 01']});
    await assert.rejects(()=>r04.execute(aux,baja(x)),{code:'permission-denied'});
    const child=await setup('legacy-child',{sourceAssignmentId:x.id,shared:true});
    await assert.rejects(()=>r04.execute(sys,baja(x)),/Familia legada/);
    await db.doc('asignaciones/'+child.id).delete();
    const other=await setup('still-used',{moodleId:x.snapshot.moodleId.toUpperCase()});
    await r04.execute(sys,baja(x));
    assert.deepEqual((await archived(x)).snapshot.sharedGroups,x.snapshot.sharedGroups);
    assert.deepEqual(await get('asignaciones/'+other.id),other.snapshot);
    const d=await r04.recoveryDetail(sys,{targetId:x.rid});
    assert.match(d.retirementBlockedReason,/CURSO_EN_USO/);
    const c=declare(x);
    await assert.rejects(()=>r04.execute(sys,c),/CURSO_EN_USO/);
    assert.equal(await get('bitacora/'+eventKey(sys,c)),undefined);
    assert.equal((await tracking(x)).status,'PENDING');
  });
  await test('R04-CARGADA-04-DECLARACION-SEPARADA-Y-RESTAURACION',async()=>{
    const x=await setup('declare'),c=declare(x);
    await r04.execute(sys,baja(x));
    await delegation.update({capabilities:capabilities.filter(v=>v!=='CONFIRM_MOODLE_RETIREMENT')});
    try { await assert.rejects(()=>r04.execute(aux,c),{code:'permission-denied'}); } finally { await delegation.set(grant); }
    await assert.rejects(()=>r04.execute(aux,{...c,payload:{...c.payload,simulated:false}}),{code:'failed-precondition'});
    const first=await r04.execute(aux,c);assert.deepEqual(await r04.execute(aux,c),first);
    assert.equal((await db.collection('bitacora').where('operationId','==',c.operationId).get()).size,1);
    assert.equal((await db.collection('eventos_r03').where('operationId','==',c.operationId).get()).size,1);
    const track=await tracking(x);
    assert.equal(track.status,'CONFIRMED');assert.equal(track.declaration.actorId,aux.uid);
    assert.equal(track.declaration.reason,c.reason);assert.equal(track.declaration.simulated,true);
    assert.equal(track.declaration.externalVerification,false);assert.ok(Number.isFinite(Date.parse(track.declaration.at)));
    assert.equal(await get('asignaciones/'+x.id),undefined);
    await restore(x);
    const restored=await get('asignaciones/'+x.id);
    assert.equal(restored.status,'CARGADO_MOODLE');assert.equal(restored.moodleId,x.snapshot.moodleId);
    assert.deepEqual(restored.moodleRetirement,{status:'CONFIRMED',requiresReconciliation:true});
    assert.deepEqual(await tracking(x),track);assert.equal((await archived(x)).state,'RESTORED');
    await assert.rejects(()=>r04.exportCheck(sys,{ids:[x.id],cycle:'27-1'}),/Concilia el curso/);
    await assert.rejects(()=>r03.execute(sys,{action:'moodle.confirm',operationId:randomUUID(),targetId:x.id,expectedRevision:restored.revision,
      expectedMoodleVersion:0,reason:'Confirmación genérica ficticia'}),/retiro declarado requiere conciliación/i);
  });
  await test('R04-CARGADA-05-RESTAURACION-PENDIENTE-Y-ESTADO-LEGADO',async()=>{
    const x=await setup('legacy',{status:'VALIDADO'});
    await r04.execute(sys,baja(x));const pending=await tracking(x);
    await restore(x);const restored=await get('asignaciones/'+x.id);
    assert.equal(restored.status,'VALIDADO');assert.equal(restored.moodleRetirement.requiresReconciliation,false);
    assert.deepEqual(await tracking(x),pending);
    await assert.rejects(()=>r04.execute(sys,declare(x)),/restaurada en SPAI/);
    assert.equal((await tracking(x)).status,'PENDING');
  });
  await test('R04-CARGADA-06-FALLO-ATOMICO',async()=>{
    const x=await setup('failure'),c=baja(x);
    const fails=createR04Service(db,{beforeCommit:()=>{throw Error('fallo ficticio');}});
    await assert.rejects(()=>fails.execute(sys,c),/fallo ficticio/);
    assert.deepEqual(await get('asignaciones/'+x.id),x.snapshot);
    assert.equal(await archived(x),undefined);assert.equal(await tracking(x),undefined);
    assert.equal(await get('bitacora/'+eventKey(sys,c)),undefined);assert.equal(await get('eventos_r03/'+eventKey(sys,c)),undefined);
    assert.equal((await r04.result(sys,{operationId:c.operationId})).state,'UNKNOWN');
  });
  await test('R04-CARGADA-07-ESPECIALES-SOLO-CON-APERTURA-VIGENTE',async()=>{
    const group='27-1 ADM 70 C.A',fence=db.doc('ciclo_control/operativo');
    await db.doc('grupos/LOADED_SPECIAL').create({fullGroup:group,cycleCode:'27-1',programAbbreviation:'ADM',status:'Activo',modality:'Especiales',section:'C.A'});
    const x=await setup('special',{group,assignmentType:'ESPECIAL'}), c=baja(x,{payload:{confirmed:true,expectedCycleRevision:2}});
    await cycle.update({status:'Captura cerrada',specialsEnabled:true,revision:2});
    try{
      await assert.rejects(()=>r04.execute(sys,c),/CAPTURA_BLOQUEADA/);
      assert.equal(await archived(x),undefined);
      await fence.update({specialsEnabled:true,specialGroups:[group]});
      await r04.execute(sys,c);assert.equal((await archived(x)).snapshot.assignmentType,'ESPECIAL');
    }finally{
      await cycle.update({status:'Captura',specialsEnabled:false,revision:1});
      await fence.update({specialsEnabled:false,specialGroups:[]});
    }
  });
  console.log(JSON.stringify({database,sha:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
    passed:results.filter(r=>r.result==='PASS').length,total:results.length}));
} finally { await app.delete(); }
