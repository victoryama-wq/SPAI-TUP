import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { accounts, config, localEnvironment, password, root } from '../local/config.mjs';
import { fixtures } from '../local/fixtures.mjs';

const slot = process.env.SPAI_LOCAL_TEST_SLOT;
const uiReview = slot === 'r04-ui-review';
const seed = process.argv.includes('--seed');
assert.ok(slot === 'r04-conciliation' || (uiReview && seed), 'La demo de revisión sólo admite preparación vacía.');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC, 'true');
assert.equal(config.firestore, uiReview ? 28080 : 25080);
const runtime = JSON.parse(readFileSync(resolve(root,'.local',slot,'runtime.json'),'utf8'));
const hub = 'http://127.0.0.1:'+config.hub;
const [info, services] = await Promise.all(['/', '/emulators'].map(path => fetch(hub+path).then(r=>r.json())));
assert.equal(info.pid, runtime.pid, 'El hub debe pertenecer a esta candidata.');
for (const name of ['firestore','auth','functions','storage']) {
  assert.equal(services[name]?.host, '127.0.0.1');
  assert.equal(services[name]?.port, config[name]);
}
Object.assign(process.env,localEnvironment());
const require = createRequire(resolve(root,'functions/package.json'));
const admin = require('firebase-admin'), app = admin.initializeApp({projectId:config.projectId},'r04-14');
const database = seed ? '(default)' : 'r04-conciliation-'+randomUUID().slice(0,12);
const db = require('firebase-admin/firestore').getFirestore(app,database);
const {createR04Service}=require('./r04/service');
const {correction}=require('./r03/moodle-id');
const r04=createR04Service(db);
const sys={uid:'demo-sistemas'}, aux={uid:'demo-auxiliar'}, coord={uid:'demo-coord-a'};
const capability='RECONCILE_RESTORED_MOODLE_COURSE';
const grantPath='delegaciones/r04-14-demo';
const cyclePath='ciclos/demo-27-1';
const grant={id:'r04-14-demo',userId:aux.uid,status:'ACTIVE',
  permissions:{dashboard:'VIEW',moodle:'VIEW',asignaciones:'VIEW',ciclos:'VIEW'},
  scope:{programs:['ADM'],cycles:['27-1'],teachers:['demo-docente-1'],fields:[]},
  capabilities:[capability],expiresAtMillis:Date.now()+7*86400000,grantedBy:sys.uid};
const base=fixtures().find(x=>x.path==='asignaciones/demo-asignacion-a').data;
const get=async path=>(await db.doc(path).get()).data();
const doc=path=>db.doc(path);
const exportRow=(id,actor=sys)=>r04.exportCheck(actor,{ids:[id],cycle:'27-1'});
const results=[];
async function test(id, fn){
  try { await fn(); results.push({id,result:'PASS'}); }
  catch (error) { results.push({id,result:'FAIL',error:error.stack}); process.exitCode=1; }
  console.log(JSON.stringify(results.at(-1)));
}
async function setup(id,extra={}){
  const requestId='id-'+id;
  const subjectName='CONCILIACIÓN DEMO · '+id;
  const {next,request}=correction({
    old:{...base,moodleId:'anterior-'+id,status:'CARGADO_MOODLE',subjectName,versionConciliacionMoodle:5,revision:2,...extra},
    targetId:id,newId:id,op:'fixture-id-'+id,requestId,now:'2026-11-09T13:00:00.000Z',
    identity:{actorId:coord.uid,actorName:'Coordinación A DEMO',actorRole:'COORDINACION_ACADEMICA'},
    why:'Cambio ficticio de ID para el escenario de conciliación',
  });
  const row={...base,moodleId:id,normalizedMoodleId:id,subjectName:'CONCILIACIÓN DEMO · '+id,
    status:'CARGADO_MOODLE',revision:4,versionConciliacionMoodle:7,
    restoredAt:'2026-11-09T14:00:00.000Z',recoveryGeneration:'fixture-'+id,
    moodleRetirement:{status:'CONFIRMED',requiresReconciliation:true},
    moodleIdFollowUp:next.moodleIdFollowUp,lastMoodleIdCorrection:next.lastMoodleIdCorrection,camposPendientesMoodle:['moodleId','studentEnrollments'],
    estadoConciliacionMoodle:'PENDIENTE_ACTUALIZACION_MOODLE',...extra};
  const batch=db.batch();batch.create(doc('asignaciones/'+id),row);batch.create(doc('solicitudes_sistemas/'+requestId),request);
  await batch.commit();
  return {id,row,request,requestId};
}
function command(x, extra={}){
  return {action:'r04.moodleRestoration.reconcile',operationId:randomUUID(),targetId:x.id,expectedRevision:x.row.revision,
    reason:'Disponibilidad declarada en prueba ficticia',payload:{expectedMoodleId:x.id,courseReference:'curso-ficticio-884',confirmed:true},...extra};
}
const auditPath=(who,c)=>'bitacora/r04_'+who.uid+'_'+c.operationId;
const receiptPath=(who,c)=>'operaciones_r04/'+who.uid+'_'+c.operationId;
async function deny(who,x,c,code){
  const before=await get('asignaciones/'+x.id);
  await assert.rejects(()=>r04.execute(who,c),{code});
  assert.deepEqual(await get('asignaciones/'+x.id),before);
  assert.equal(await get(auditPath(who,c)),undefined);
  assert.equal(await get(receiptPath(who,c)),undefined);
}
try {
  assert.equal((await db.listCollections()).length,0,'No se cargan fixtures en una base con datos.');
  if(seed)assert.equal((await app.auth().listUsers(1)).users.length,0,'El emulador de Auth debe estar vacío.');
  const docs=fixtures().filter(x=>!['26-2','26-3','27-2'].some(code=>x.path.includes(code)||x.data.cycle===code||x.data.cycleCode===code));
  docs.find(x=>x.path==='usuarios/'+aux.uid).data.delegationId=grant.id;
  Object.assign(docs.find(x=>x.path===cyclePath).data,{revision:1,specialsEnabled:false});
  const batch=db.batch();
  for(const d of docs)batch.create(doc(d.path),d.data);
  batch.create(doc(grantPath),grant);
  batch.create(doc('demo_escenario/r04-14'),{synthetic:true,slot});
  await batch.commit();
  if(seed){
    for(const a of accounts)await app.auth().createUser({uid:a.uid,email:a.email,displayName:a.name,password,emailVerified:true});
    await require('./cycles/service').createCycleService(db).inspect(sys);
    if(uiReview){
      await setup('r04-ui-pendientes',{moodleRetirement:{status:'CONFIRMED',requiresReconciliation:false}});
      await setup('r04-ui-restauracion');
    }else for(const key of ['r04-14-revision-propietaria','r04-14-revision-auxiliar','r04-14-navegador'])await setup(key);
    console.log('Fixtures nuevos en '+config.firestore+'. Las filas de revisión humana permanecen pendientes.');
  }else{
    await test('R04-14-00-SOLICITUD-DEMO-CONSULTABLE',async()=>{
      const x=await setup('solicitud-consultable');
      const result=await db.collection('solicitudes_sistemas').orderBy('createdAt','desc').get();
      const r=result.docs.find(d=>d.id===x.requestId)?.data();
      assert.equal(r?.type,'SEGUIMIENTO_ID_MOODLE');
      assert.equal(r.status,'PENDIENTE');
      assert.equal(r.idCorrection.requestId,x.requestId);
      assert.equal(r.idCorrection.operationId,x.row.lastMoodleIdCorrection.operationId);
      assert.equal(r.requestedProgram,x.row.program);
    });
    await test('R04-14-01-SISTEMAS-R03-COEXISTE',async()=>{
      const x=await setup('sistemas'),c=command(x);
      await assert.rejects(()=>exportRow(x.id),{code:'failed-precondition',message:/Concilia el curso/});
      const result=await r04.execute(sys,c),after=await get('asignaciones/'+x.id);
      assert.equal(result.state,'CONFIRMED');assert.equal(after.revision,5);
      assert.equal(after.moodleRetirement.status,'CONFIRMED');assert.equal(after.moodleRetirement.requiresReconciliation,false);
      const declaration=after.moodleRetirement.reconciliation;
      for(const [k,v] of Object.entries({actorId:sys.uid,assignmentId:x.id,moodleId:x.id,courseReference:c.payload.courseReference,
        assignmentRevision:4,revision:5,result:'CURSO_DISPONIBLE_DECLARADO',reason:c.reason,operationId:c.operationId,simulated:true,externalVerification:false}))assert.equal(declaration[k],v);
      assert.ok(Number.isFinite(Date.parse(declaration.at)));
      assert.deepEqual((await get(auditPath(sys,c))).declaration,declaration);
      assert.deepEqual((await get(receiptPath(sys,c))).result,result);
      assert.deepEqual(await get('solicitudes_sistemas/'+x.requestId),x.request);
      for(const k of ['moodleId','status','studentEnrollments','moodleIdFollowUp','camposPendientesMoodle','estadoConciliacionMoodle','versionConciliacionMoodle'])
        assert.deepEqual(after[k],x.row[k]);
      assert.equal((await exportRow(x.id)).rows.length,1);
    });
    await test('R04-14-02-AUXILIAR-DELEGADO',async()=>{
      const x=await setup('auxiliar'),c=command(x);
      assert.equal((await r04.execute(aux,c)).state,'CONFIRMED');
      assert.equal((await get(auditPath(aux,c))).actorId,aux.uid);
    });
    await test('R04-14-03-COORDINACION-DENEGADA',async()=>{
      const x=await setup('coord');await deny(coord,x,command(x),'permission-denied');
    });
    await test('R04-14-04-AUXILIAR-SIN-FACULTAD',async()=>{
      const x=await setup('sin-cap');
      await doc(grantPath).update({capabilities:['CONFIRM_MOODLE_UPDATE','CONFIRM_MOODLE_RETIREMENT']});
      try{await deny(aux,x,command(x),'permission-denied');}finally{await doc(grantPath).set(grant);}
    });
    await test('R04-14-05-FUERA-DE-AMBITO-Y-VINCULO-REAL',async()=>{
      const foreign=await setup('foranea',{program:'DER',group:'27-1 DER 11 01'});
      await deny(aux,foreign,command(foreign),'permission-denied');
      const shared=await setup('compartida',{shared:true,sharedGroups:['27-1 DER 11 01'],sharedPrograms:[]});
      await deny(aux,shared,command(shared),'permission-denied');
    });
    await test('R04-14-06-REVOCACION-ANTES-DE-CONFIRMAR',async()=>{
      const x=await setup('revocada'),c=command(x);
      await doc(grantPath).update({status:'REVOKED'});
      try{await deny(aux,x,c,'permission-denied');}finally{await doc(grantPath).set(grant);}
    });
    await test('R04-14-07-VERSION-E-ID-OBSOLETOS',async()=>{
      const x=await setup('obsoleta'),c=command(x);
      await doc('asignaciones/'+x.id).update({revision:5});
      await deny(sys,x,c,'aborted');
      await deny(sys,x,{...c,expectedRevision:5,payload:{...c.payload,expectedMoodleId:'id-anterior'}},'aborted');
    });
    await test('R04-14-08-REINTENTO-Y-RECIBO-CON-PERMISO-VIGENTE',async()=>{
      const x=await setup('reintento'),c=command(x);
      const [a,b]=await Promise.all([r04.execute(aux,c),r04.execute(aux,c)]);assert.deepEqual(a,b);
      assert.deepEqual(await r04.result(aux,{operationId:c.operationId}),a);
      assert.equal((await get('asignaciones/'+x.id)).revision,5);
      for(const collection of ['bitacora','eventos_r03','operaciones_r04']){
        const key=collection==='operaciones_r04'?'result.operationId':'operationId';
        assert.equal((await db.collection(collection).where(key,'==',c.operationId).get()).size,1);
      }
      await assert.rejects(()=>r04.execute(aux,{...c,reason:'Parámetros cambiados'}),{code:'already-exists'});
      await doc(grantPath).update({status:'REVOKED'});
      try{await assert.rejects(()=>r04.result(aux,{operationId:c.operationId}),{code:'permission-denied'});}
      finally{await doc(grantPath).set(grant);}
    });
    await test('R04-14-09-OTRO-BLOQUEO-EXPORTACION',async()=>{
      const x=await setup('otro-bloqueo',{pendingDeletionRequestId:'pendiente-ficticio'});
      await r04.execute(sys,command(x));
      assert.equal((await get('asignaciones/'+x.id)).pendingDeletionRequestId,'pendiente-ficticio');
      await assert.rejects(()=>exportRow(x.id),{code:'failed-precondition',message:/BAJA_PENDIENTE/});
    });
    await test('R04-14-10-MOTIVO-REFERENCIA-CONFIRMACION',async()=>{
      const x=await setup('requisitos'),c=command(x);
      for(const next of [{...c,reason:' '},{...c,payload:{...c.payload,courseReference:' '}},{...c,payload:{...c.payload,confirmed:false}}])
        await deny(sys,x,next,'invalid-argument');
    });
    await test('R04-14-11-HISTORICO-SIN-ESCRITURA',async()=>{
      const x=await setup('historico');await doc(cyclePath).update({status:'Cerrado'});
      try{await deny(sys,x,command(x),'failed-precondition');}
      finally{await doc(cyclePath).update({status:'Captura'});}
    });
    await test('R04-14-12-FALLO-BITACORA-ATOMICO',async()=>{
      const x=await setup('atomicidad'),c=command(x);
      const wrapper={doc,collection:k=>db.collection(k),runTransaction:fn=>db.runTransaction(tx=>fn(new Proxy(tx,{get(t,k){
        if(k==='create')return (ref,value)=>{if(ref.path.startsWith('bitacora/'))throw Error('Fallo de auditoría simulado');return t.create(ref,value);};
        const value=t[k];return typeof value==='function'?value.bind(t):value;
      }})))};
      await assert.rejects(()=>createR04Service(wrapper).execute(sys,c),/Fallo de auditoría simulado/);
      assert.deepEqual(await get('asignaciones/'+x.id),x.row);
      assert.equal(await get(auditPath(sys,c)),undefined);assert.equal(await get(receiptPath(sys,c)),undefined);
    });
  }
}finally{
  await app.delete();
  if(!seed){
    const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
    const folder=resolve(root,'docs/evidence/r04-14',sha.slice(0,12));mkdirSync(folder,{recursive:true});
    writeFileSync(resolve(folder,'server.json'),JSON.stringify({sha,database,fixture:'Sintético; base nombrada inicialmente vacía',results},null,2)+'\n');
    console.log(`${results.filter(x=>x.result==='PASS').length}/${results.length} PASS`);
  }
}
