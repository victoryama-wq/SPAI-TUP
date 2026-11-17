import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {config,isolatedTest,localEnvironment,root} from '../local/config.mjs';
import {fixtures} from '../local/fixtures.mjs';

assert.ok(isolatedTest);assert.equal(config.projectId,'demo-spai-tup');assert.equal(config.firestore,24080);
Object.assign(process.env,localEnvironment());
const req=createRequire(resolve(root,'functions/package.json'));
const app=req('firebase-admin').initializeApp({projectId:config.projectId},'capture-deletion-tests');
const name='r04-capture-'+randomUUID().slice(0,12),db=req('firebase-admin/firestore').getFirestore(app,name);
const {createR04Service,captureDeletionId}=req('./r04/service'),service=createR04Service(db);
const sys={uid:'demo-sistemas'}, coord={uid:'demo-coord-a'}, foreign={uid:'demo-coord-b'}, aux={uid:'demo-auxiliar'};
const cycle=db.doc('ciclos/capture-27-1'),fence=db.doc('ciclo_control/operativo'),delegation=db.doc('delegaciones/capture-aux');
const docs=fixtures().filter(x=>!x.path.startsWith('asignaciones/')&&!x.path.startsWith('ciclos/')&&!x.path.startsWith('solicitudes_'));
const base=fixtures().find(x=>x.path==='asignaciones/demo-asignacion-a').data;
const get=async p=>(await db.doc(p).get()).data();
const command=(id,extra={})=>({action:'r04.delete.capture',operationId:randomUUID(),targetId:id,expectedRevision:1,
  reason:'Baja definitiva ficticia para prueba R04',payload:{confirmed:true,expectedCycleRevision:1},...extra});
const op=(actor,c)=>actor.uid+'_'+c.operationId;
async function seed(id,extra={}){
  const row={...base,moodleId:id,normalizedMoodleId:id,revision:1,status:'EN_CAPTURA',createdBy:coord.uid,
    shared:false,sharedGroups:[],sharedPrograms:[],sourceAssignmentId:'',pendingDeletionRequestId:null,...extra};
  await db.doc('asignaciones/'+id).create(row);return row;
}
async function reject(actor,c,code,instance=service){
  const before=await get('asignaciones/'+c.targetId);
  await assert.rejects(()=>instance.execute(actor,c),code);
  assert.deepEqual(await get('asignaciones/'+c.targetId),before);
  assert.equal(await get('bitacora/r04_'+op(actor,c)),undefined);
  assert.equal(await get('eventos_r03/r04_'+op(actor,c)),undefined);
  assert.equal(await get('operaciones_r04/'+op(actor,c)),undefined);
}
const cases=[];
async function test(id,fn){try{await fn();cases.push({id,status:'PASS'});}catch(e){cases.push({id,status:'FAIL',error:e.stack});process.exitCode=1;}console.log(JSON.stringify(cases.at(-1)));}
try{
  assert.equal(db.databaseId,name);assert.equal((await db.listCollections()).length,0);
  docs.find(x=>x.path==='usuarios/'+aux.uid).data.delegationId=delegation.id;
  const grant={id:delegation.id,userId:aux.uid,status:'ACTIVE',permissions:{asignaciones:'EDIT'},
    scope:{programs:['ADM'],cycles:['27-1'],teachers:['demo-docente-1'],fields:[]},capabilities:['OPERATE_EXCEPTIONAL_CHANGE'],expiresAtMillis:Date.now()+86400000};
  await db.runTransaction(async tx=>{
    for(const d of docs)tx.create(db.doc(d.path),d.data);
    tx.create(cycle,{code:'27-1',status:'Captura',revision:1,specialsEnabled:false});
    tx.create(fence,{state:'READY',code:'27-1',cycleId:cycle.id,status:'Captura',specialsEnabled:false});
    tx.create(delegation,grant);
  });
  await test('CAPTURA-01-BAJA-SIN-PAPELERA-AUDITADA-E-IDEMPOTENTE',async()=>{
    await seed('individual');const c=command('individual');
    const [one,two]=await Promise.all([service.execute(coord,c),service.execute(coord,c)]);
    assert.deepEqual(one,two);assert.deepEqual(await service.result(coord,{operationId:c.operationId}),one);
    assert.equal(await get('asignaciones/individual'),undefined);
    assert.equal((await db.collection('recuperacion_asignaciones').get()).size,0);
    assert.equal((await db.collection('retiros_moodle_r04').get()).size,0);
    const marker=await get('bajas_captura_r04/'+captureDeletionId('individual',1));assert.deepEqual(marker,{assignmentId:'individual',revision:1,operationId:c.operationId});
    const audit=await get('bitacora/r04_'+op(coord,c));assert.equal(audit.actorId,coord.uid);assert.equal(audit.reason,c.reason);
    assert.equal((await db.collection('bitacora').where('operationId','==',c.operationId).get()).size,1);
    assert.equal((await db.collection('eventos_r03').where('operationId','==',c.operationId).get()).size,1);
    await assert.rejects(()=>service.execute(coord,{...c,reason:'Motivo distinto'}),{code:'already-exists'});
  });
  await test('CAPTURA-02-COMPARTIDA-CREADORA-Y-AVISO-A-DER',async()=>{
    await seed('canonical',{shared:true,sharedGroups:['27-1 DER 11 01'],sharedPrograms:['DER']});
    await reject(foreign,command('canonical'),{code:'permission-denied'});
    await reject(aux,command('canonical'),{code:'permission-denied'});
    const c=command('canonical');await service.execute(coord,c);
    const event=await get('eventos_r03/r04_'+op(coord,c));
    assert.deepEqual(event.affectedGroups,['27-1 ADM 11 01','27-1 DER 11 01']);
    assert.ok(event.recipients.some(r=>r.uid===foreign.uid));assert.ok(event.recipients.some(r=>r.uid===sys.uid));
    assert.equal(await get('asignaciones/canonical'),undefined);assert.equal((await db.collection('recuperacion_asignaciones').get()).size,0);
  });
  await test('CAPTURA-03-LEGADA-Y-VINCULOS-AMBIGUOS-NO-CAMBIAN',async()=>{
    await seed('legacy',{shared:true,sharedGroups:['27-1 DER 11 01'],sharedPrograms:['DER']});
    const child=await seed('legacy-child',{program:'DER',group:'27-1 DER 11 01',shared:true,sourceAssignmentId:'legacy',status:'EN_REVISION'});
    await reject(sys,command('legacy'),{code:'failed-precondition'});
    assert.deepEqual(await get('asignaciones/legacy-child'),child);
    await seed('bad-ref',{shared:true,sharedGroups:['27-1 GRUPO INEXISTENTE'],sharedPrograms:['DER']});
    await reject(sys,command('bad-ref'),{code:'failed-precondition'});
    await seed('bad-scope',{shared:true,sharedGroups:['27-1 DER 11 01'],sharedPrograms:['ADM']});
    await reject(sys,command('bad-scope'),{code:'failed-precondition'});
  });
  await test('CAPTURA-04-MOTIVO-VERSION-CICLO-Y-DELEGACION',async()=>{
    await seed('guards');
    await reject(sys,command('guards',{reason:''}),{code:'invalid-argument'});
    await reject(sys,command('guards',{payload:{confirmed:false,expectedCycleRevision:1}}),{code:'invalid-argument'});
    await reject(sys,command('guards',{expectedRevision:0}),{code:'aborted'});
    await reject(sys,command('guards',{payload:{confirmed:true,expectedCycleRevision:0}}),{code:'aborted'});
    await cycle.update({status:'Captura cerrada'});try{await reject(sys,command('guards'),{code:'failed-precondition'});}finally{await cycle.update({status:'Captura'});}
    await delegation.update({status:'REVOKED'});try{await reject(aux,command('guards'),{code:'permission-denied'});}finally{await delegation.set(grant);}
    await service.execute(aux,command('guards'));assert.equal(await get('asignaciones/guards'),undefined);
  });
  await test('CAPTURA-05-FALLO-SIN-BAJA-NI-EFECTOS-PARCIALES',async()=>{
    await seed('rollback',{shared:true,sharedGroups:['27-1 DER 11 01'],sharedPrograms:['DER']});
    const broken=createR04Service(db,{beforeCommit:()=>{throw Error('Fallo simulado antes de confirmar');}});
    await reject(coord,command('rollback'),/Fallo simulado/,broken);
    assert.equal(await get('bajas_captura_r04/'+captureDeletionId('rollback',1)),undefined);
  });
  await test('CAPTURA-06-ESPECIALES-SOLO-CON-APERTURA',async()=>{
    const group='27-1 ADM 70 C.A';
    await db.doc('grupos/TEST_CAPTURE_SPECIAL').create({fullGroup:group,cycleCode:'27-1',programAbbreviation:'ADM',status:'Activo',modality:'Especiales',section:'C.A'});
    await seed('special',{group,assignmentType:'ESPECIAL'});
    await cycle.update({status:'Captura cerrada',specialsEnabled:true,revision:2});
    const c=command('special',{payload:{confirmed:true,expectedCycleRevision:2}});
    await reject(sys,c,{code:'failed-precondition'});
    await fence.update({specialsEnabled:true,specialGroups:[group]});
    await service.execute(sys,c);assert.equal(await get('asignaciones/special'),undefined);
  });
  console.log(JSON.stringify({database:name,passed:cases.filter(x=>x.status==='PASS').length,total:cases.length}));
}finally{await app.delete();}
