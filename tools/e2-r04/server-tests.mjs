import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {initializeApp,deleteApp} from 'firebase/app';
import {getAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';
import {getFirestore,connectFirestoreEmulator,doc,getDocFromServer,setDoc,updateDoc,deleteDoc,terminate} from 'firebase/firestore';
import {root,config,localEnvironment,accounts,password} from '../local/config.mjs';
import {classify} from '../e2-r02/rules-diagnostic/classifier.mjs';
if(config.firestore!==24080||process.env.SPAI_LOCAL_TEST_SLOT!=='r04-revision')throw Error('Sólo R04 ficticia.');
Object.assign(process.env,localEnvironment());
const require=createRequire(resolve(root,'functions/package.json')),admin=require('firebase-admin'),app=admin.initializeApp({projectId:'demo-spai-tup'},'r04-tests'),db=app.firestore();
const {createR04Service}=require('./r04/service'),r04=createR04Service(db),r03=require('./r03/service').createR03Service(db);
const own={uid:'demo-coord-a'},foreign={uid:'demo-coord-b'},sys={uid:'demo-sistemas'},aux={uid:'demo-auxiliar'},run=Date.now().toString(36),results=[],clients=[];
const get=async path=>(await db.doc(path).get()).data(),base=await get('asignaciones/r04-revision-a'),cycle=await get('ciclos/demo-27-1'),grant=await get('delegaciones/r04-delegacion');
const rulesLog=resolve(root,'firestore-debug.log'),logStart=readFileSync(rulesLog,'utf8').length;
assert.equal((await get('demo_escenario/r04')).synthetic,true);
const uid=()=>randomUUID(),requestPath=id=>'solicitudes_baja_r04/'+id;
async function make(name,extra={}){const id='test-'+run+'-'+name;await db.doc('asignaciones/'+id).create({...base,moodleId:id,normalizedMoodleId:id,revision:1,pendingDeletionRequestId:null,...extra});return id;}
const ask=async id=>({action:'r04.delete.request',targetId:id,operationId:uid(),expectedRevision:(await get('asignaciones/'+id)).revision,reason:'Motivo ficticio de baja R04',payload:{}});
async function resolveCommand(id,decision='APPROVE',result='NO_EXISTE_MOODLE'){
 const r=await get(requestPath(id)),a=await get('asignaciones/'+r.assignmentId);return {action:'r04.delete.resolve',targetId:id,operationId:uid(),expectedRevision:r.revision,expectedAssignmentRevision:a?.revision||r.assignmentRevision,reason:'Verificación simulada ficticia R04',payload:{decision,result,verifiedMoodleId:r.moodleId,confirmed:true,simulated:true}};
}
async function requested(name,extra={}){const id=await make(name,extra),command=await ask(id),outcome=await r04.execute(own,command);return {id,command,outcome,rid:outcome.requestId};}
async function denied(who,c,code){const aid=c.action==='r04.delete.request'?c.targetId:(await get(requestPath(c.targetId))).assignmentId,before=await get('asignaciones/'+aid);await assert.rejects(()=>r04.execute(who,c),e=>!code||e.code===code);
 assert.deepEqual(await get('asignaciones/'+aid),before);assert.equal(await get('operaciones_r04/'+who.uid+'_'+c.operationId),undefined);}
async function test(id,fn){if(process.argv[2]&&process.argv[2]!==id)return;const t=Date.now();try{await fn();results.push({id,result:'PASS',ms:Date.now()-t});console.log('PASS '+id);}catch(e){results.push({id,result:'FAIL',error:e.message,stack:e.stack});console.error('FAIL '+id,e.message);}}
async function sdk(uid){const user=accounts.find(x=>x.uid===uid),app=initializeApp({apiKey:'demo-spai-tup-not-a-real-key',projectId:'demo-spai-tup'},'sdk-'+uid+'-'+run);const auth=getAuth(app);connectAuthEmulator(auth,'http://127.0.0.1:25099',{disableWarnings:true});await signInWithEmailAndPassword(auth,user.email,password);const fs=getFirestore(app);connectFirestoreEmulator(fs,'127.0.0.1',24080);clients.push({app,fs});return fs;}
try{
 await test('R04-51-NO-EXISTE',async()=>{
  const {id,rid}=await requested('no-existe'),before=await get('asignaciones/'+id),c=await resolveCommand(rid),out=await r04.execute(sys,c);
  assert.equal(await get('asignaciones/'+id),undefined);const r=await get(requestPath(rid));assert.equal(r.status,'APROBADA');assert.equal(r.verification.result,'NO_EXISTE_MOODLE');assert.equal(r.verification.actorId,sys.uid);assert.ok(Date.parse(r.verification.at));
  const archive=(await db.collection('recuperacion_asignaciones').where('requestId','==',rid).get()).docs;assert.equal(archive.length,1);assert.deepEqual(archive[0].data().snapshot,before);
  for(const path of ['bitacora/r04_','eventos_r03/r04_','operaciones_r04/'])assert.ok(await get(path+sys.uid+'_'+c.operationId));assert.equal(out.state,'CONFIRMED');
 });
 await test('R04-52-ELIMINACION-CONFIRMADA',async()=>{const {id,rid}=await requested('retiro'),c=await resolveCommand(rid,'APPROVE','ELIMINACION_CONFIRMADA');await r04.execute(sys,c);const r=await get(requestPath(rid));assert.equal(r.status,'APROBADA');assert.equal(r.verification.verifiedMoodleId,'test-'+run+'-retiro');assert.equal(r.verification.simulated,true);assert.equal(await get('asignaciones/'+id),undefined);});
 await test('R04-53-PENDIENTE',async()=>{const {id,rid}=await requested('pendiente');await r04.execute(sys,await resolveCommand(rid,'FOLLOW_UP','PENDIENTE_VERIFICACION_RETIRO'));const a=await get('asignaciones/'+id);assert.equal(a.status,'EN_REVISION');assert.equal(a.pendingDeletionRequestId,rid);assert.equal((await get(requestPath(rid))).status,'PENDIENTE');await denied(sys,await resolveCommand(rid,'APPROVE','PENDIENTE_VERIFICACION_RETIRO'),'failed-precondition');});
 await test('R04-42-SIN-PRESELECCION',async()=>{const {rid}=await requested('no-result'),c=await resolveCommand(rid);delete c.payload.result;await denied(sys,c,'invalid-argument');});
 await test('R04-42-CONFIRMACION-ID',async()=>{const {rid}=await requested('confirm');const c=await resolveCommand(rid);c.payload.confirmed=false;await denied(sys,c,'failed-precondition');const d=await resolveCommand(rid);d.payload.verifiedMoodleId='otro-id';await denied(sys,d,'aborted');});
 await test('R04-AUXILIAR-POSITIVO',async()=>{const {rid}=await requested('aux');await r04.execute(aux,await resolveCommand(rid));assert.equal((await get(requestPath(rid))).verification.actorId,aux.uid);});
 await test('R04-AUXILIAR-REVOCADO',async()=>{const {rid}=await requested('revoked'),c=await resolveCommand(rid);await db.doc('delegaciones/r04-delegacion').update({status:'REVOKED'});try{await denied(aux,c,'permission-denied');await assert.rejects(()=>r04.list(aux));}finally{await db.doc('delegaciones/r04-delegacion').set(grant);}});
 await test('R04-AUXILIAR-SIN-DELEGACION-ESPECIFICA',async()=>{const {rid}=await requested('no-cap');await db.doc('delegaciones/r04-delegacion').update({capabilities:['RECOVER_DELETED_RECORDS','CONFIRM_MOODLE_UPDATE']});try{await denied(aux,await resolveCommand(rid),'permission-denied');}finally{await db.doc('delegaciones/r04-delegacion').set(grant);}});
 await test('R04-01-SOLICITANTE-AMBITO-MOTIVO',async()=>{const id=await make('auth');const c=await ask(id);await denied(foreign,c,'permission-denied');await denied(sys,await ask(id),'permission-denied');const d=await ask(id);d.reason='';await denied(own,d,'invalid-argument');});
 await test('R04-39-SOLICITUD-GANA',async()=>{const {id,rid}=await requested('request-wins'),a=await get('asignaciones/'+id);await assert.rejects(()=>r03.execute(sys,{action:'moodle.status',targetId:id,operationId:uid(),expectedRevision:a.revision,payload:{status:'CARGADO_MOODLE'}}),e=>e.code==='failed-precondition');assert.equal((await get('asignaciones/'+id)).pendingDeletionRequestId,rid);});
 await test('R04-39-CARGA-GANA',async()=>{const id=await make('load-wins'),c=await ask(id);await r03.execute(sys,{action:'moodle.status',operationId:uid(),targetId:id,expectedRevision:1,payload:{status:'CARGADO_MOODLE'}});await denied(own,c,'failed-precondition');});
 await test('R04-39-CARRERA-SIMULTANEA',async()=>{const id=await make('race'),c=await ask(id);const r=await Promise.allSettled([r04.execute(own,c),r03.execute(sys,{action:'moodle.status',operationId:uid(),targetId:id,expectedRevision:1,payload:{status:'CARGADO_MOODLE'}})]);assert.equal(r.filter(x=>x.status==='fulfilled').length,1);const a=await get('asignaciones/'+id);assert.ok(a.status==='CARGADO_MOODLE'&&!a.pendingDeletionRequestId||a.status==='EN_REVISION'&&a.pendingDeletionRequestId);});
 await test('R04-40-EXPORTACION-CARGA',async()=>{const {id}=await requested('export');await assert.rejects(()=>r04.exportCheck(sys,{ids:[id],cycle:'27-1'}),e=>e.code==='failed-precondition');const good=await make('export-good');assert.equal((await r04.exportCheck(sys,{ids:[good],cycle:'27-1'})).rows.length,1);});
 await test('R04-41-RECHAZO-SOLO-SU-BLOQUEO',async()=>{const {id,rid}=await requested('reject',{moodleIdFollowUp:{requestId:'seguimiento-id',kind:'REVISION'},camposPendientesMoodle:['moodleId'],otroBloqueo:'conservar'});await r04.execute(sys,await resolveCommand(rid,'REJECT'));const a=await get('asignaciones/'+id);assert.equal(a.status,'EN_REVISION');assert.equal(a.pendingDeletionRequestId,null);assert.equal(a.otroBloqueo,'conservar');assert.equal(a.moodleIdFollowUp.requestId,'seguimiento-id');assert.equal((await get(requestPath(rid))).status,'RECHAZADA');});
 await test('R04-42-CIERRE-ENTRE-ABRIR-Y-GUARDAR',async()=>{const {rid}=await requested('closed'),c=await resolveCommand(rid);await db.doc('ciclos/demo-27-1').update({status:'Captura cerrada',specialsEnabled:false});try{await denied(sys,c,'failed-precondition');}finally{await db.doc('ciclos/demo-27-1').set(cycle);}});
 await test('R04-42-VERSION-OBSOLETA',async()=>{const {id,rid}=await requested('stale'),c=await resolveCommand(rid);await db.doc('asignaciones/'+id).update({revision:c.expectedAssignmentRevision+1});await denied(sys,c,'aborted');});
 await test('R04-42-ESTADO-CARGADO-NO-RECONVERTIR',async()=>{const {id,rid}=await requested('became-loaded'),c=await resolveCommand(rid);await db.doc('asignaciones/'+id).update({status:'CARGADO_MOODLE',revision:c.expectedAssignmentRevision+1});await denied(sys,c,'failed-precondition');assert.equal((await get(requestPath(rid))).status,'PENDIENTE');});
 await test('R04-42-AUXILIAR-EXPIRADO',async()=>{const {rid}=await requested('expired');await db.doc('delegaciones/r04-delegacion').update({expiresAtMillis:Date.now()-1});try{await denied(aux,await resolveCommand(rid),'permission-denied');}finally{await db.doc('delegaciones/r04-delegacion').set(grant);}});
 await test('R04-42-ESPECIALES-APERTURA-Y-REVOCACION',async()=>{
  const name='27-1 ADM 71 C.A';await db.doc('grupos/r04-especial').set({fullGroup:name,cycleCode:'27-1',programAbbreviation:'ADM',status:'Activo',modality:'Virtual',section:'C.A'});
  const fence=await get('ciclo_control/operativo');await db.doc('ciclos/demo-27-1').update({status:'Captura cerrada',specialsEnabled:true});await db.doc('ciclo_control/operativo').set({...fence,state:'READY',status:'Captura cerrada',cycleId:'demo-27-1',specialsEnabled:true,specialGroups:[name]});
  try{const first=await requested('special-ok',{assignmentType:'ESPECIAL',group:name});await r04.execute(sys,await resolveCommand(first.rid));
    const second=await requested('special-revoked',{assignmentType:'ESPECIAL',group:name}),c=await resolveCommand(second.rid);await db.doc('ciclos/demo-27-1').update({specialsEnabled:false});await denied(sys,c,'failed-precondition');
  }finally{await db.doc('ciclos/demo-27-1').set(cycle);await db.doc('ciclo_control/operativo').set(fence);}
 });
 await test('R04-AUTOAPROBACION-NO-CONCEDIDA',async()=>{const {rid}=await requested('self');const old=await get('usuarios/'+own.uid);await db.doc('usuarios/'+own.uid).update({baseRole:'ADMIN_GENERAL'});try{await denied(own,await resolveCommand(rid),'permission-denied');}finally{await db.doc('usuarios/'+own.uid).set(old);}});
 await test('R04-53-CURSO-COMPARTIDO-EN-USO',async()=>{const {id,rid}=await requested('in-use');const a=await get('asignaciones/'+id);await make('other-course',{moodleId:a.moodleId,normalizedMoodleId:a.moodleId,program:'DER'});await denied(sys,await resolveCommand(rid,'APPROVE','ELIMINACION_CONFIRMADA'),'failed-precondition');await r04.execute(sys,await resolveCommand(rid,'FOLLOW_UP','PENDIENTE_VERIFICACION_RETIRO'));assert.equal((await get('asignaciones/'+id)).status,'EN_REVISION');});
 await test('R04-FAMILIA-LEGADA-SIN-PARCIALES',async()=>{const {id,rid}=await requested('legacy');await make('legacy-child',{sourceAssignmentId:id});await denied(sys,await resolveCommand(rid),'failed-precondition');});
 await test('R04-08-REINTENTO-Y-PARAMETROS',async()=>{const {rid}=await requested('idempotent'),c=await resolveCommand(rid);const first=await r04.execute(sys,c);assert.deepEqual(await r04.execute(sys,c),first);assert.equal((await db.collection('recuperacion_asignaciones').where('requestId','==',rid).get()).size,1);await assert.rejects(()=>r04.execute(sys,{...c,reason:'Motivo distinto'}),e=>e.code==='already-exists');});
 await test('R04-07-FALLO-ARCHIVO-Y-BITACORA',async()=>{for(const failAt of ['recuperacion_asignaciones','bitacora','operaciones_r04']){
  const {id,rid}=await requested('atomic-'+failAt),c=await resolveCommand(rid),before=await get('asignaciones/'+id),reqBefore=await get(requestPath(rid));
  const proxy={doc:db.doc.bind(db),collection:db.collection.bind(db),runTransaction:fn=>db.runTransaction(tx=>fn(new Proxy(tx,{get(t,k){if(['set','create'].includes(k))return(ref,...args)=>{if(ref.path.startsWith(failAt+'/'))throw Error('FALLO_INYECTADO_'+failAt);return t[k](ref,...args);};const v=t[k];return typeof v==='function'?v.bind(t):v;}})))};
  await assert.rejects(()=>createR04Service(proxy).execute(sys,c),/FALLO_INYECTADO/);assert.deepEqual(await get('asignaciones/'+id),before);assert.deepEqual(await get(requestPath(rid)),reqBefore);assert.equal((await db.collection('recuperacion_asignaciones').where('requestId','==',rid).get()).size,0);
 }});
 await test('R04-PRIVACIDAD-Y-ESCRITURAS-RULES',async()=>{const {id,rid}=await requested('rules');const coord=await sdk(own.uid),system=await sdk(sys.uid);assert.equal((await getDocFromServer(doc(coord,'asignaciones',id))).exists(),true);
  for(const fs of [coord,system])for(const [c,k] of [['recuperacion_asignaciones','cualquiera'],['solicitudes_baja_r04',rid],['operaciones_r04','cualquiera']]){await assert.rejects(()=>getDocFromServer(doc(fs,c,k)),e=>e.code==='permission-denied');await assert.rejects(()=>setDoc(doc(fs,c,k),{status:'APROBADA'}),e=>e.code==='permission-denied');}
  await assert.rejects(()=>updateDoc(doc(system,'asignaciones',id),{status:'CARGADO_MOODLE'}),e=>e.code==='permission-denied');
  const audit=(await db.collection('bitacora').where('assignmentId','==',id).get()).docs.map(s=>s.data());assert.ok(audit.every(a=>!JSON.stringify(a).includes('snapshot')));
  const mine=await r04.list(own),others=await r04.list(foreign);assert.ok(mine.requests.some(r=>r.id===rid));assert.ok(!others.requests.some(r=>r.id===rid));
  await new Promise(ok=>setTimeout(ok,300));const trace=readFileSync(rulesLog,'utf8').slice(logStart);assert.ok(!/evaluation error|evaluation exception|maximum.*(evaluat|expression)/i.test(trace),'Diagnóstico Rules pendiente en lecturas/escrituras privadas.');
  // The old R02 minimal comparison establishes the emulator's generic false-root
  // diagnostic. Do not suppress it: reuse its unchanged classifier with a new
  // exact DELETE trace, positive control, and absence of execution causes.
  const token=await getAuth(clients.find(x=>x.fs===system).app).currentUser.getIdToken(),rules=readFileSync(resolve(root,'firestore.rules'),'utf8');
  const sameId='rules-delete-'+run,ref=db.doc('asignaciones/'+sameId),url='http://127.0.0.1:24080/v1/projects/demo-spai-tup/databases/(default)/documents/asignaciones/'+sameId;
  async function perform(status){await ref.set({...base,status,assignmentType:'REGULAR',revision:1,pendingDeletionRequestId:null});
    const loaded=await fetch('http://127.0.0.1:24080/emulator/v1/projects/demo-spai-tup:securityRules',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});assert.equal(loaded.status,200);
    const r=await fetch(url,{method:'DELETE',headers:{authorization:'Bearer '+token}}),body=await r.json();
    const coverage=await fetch('http://127.0.0.1:24080/emulator/v1/projects/demo-spai-tup:ruleCoverage').then(r=>r.json());
    return {operation:'delete',request:{method:'DELETE',url,uid:sys.uid,authorization:'ephemeral local token omitted'},response:{status:r.status,body},coverage};
  }
  const positive=await perform('EN_CAPTURA'),control=classify({...positive,expected:'allow'});
  if(control.status!=='PASS'){mkdirSync(resolve(root,'docs/evidence/r04-en-revision'),{recursive:true});writeFileSync(resolve(root,'docs/evidence/r04-en-revision/rules-control-failed.json'),JSON.stringify({positive,control},null,2));}
  assert.equal(control.status,'PASS',JSON.stringify({control,response:positive.response}));
  const negative=await perform('EN_REVISION'),classification=classify({...negative,expected:'deny',positive:control,requestBound:true});
  mkdirSync(resolve(root,'docs/evidence/r04-en-revision'),{recursive:true});writeFileSync(resolve(root,'docs/evidence/r04-en-revision/rules-delete.json'),JSON.stringify({positive:{...positive,classification:control},negative:{...negative,classification},classifier:'tools/e2-r02/rules-diagnostic/classifier.mjs',minimalComparison:'tools/e2-r02/rules-diagnostic/README.md'},null,2));
  assert.equal(classification.status,'PASS',JSON.stringify(classification));assert.equal((await ref.get()).data().status,'EN_REVISION');
 });
 await test('R04-RESULTADO-AUTORIZACION-VIGENTE',async()=>{const {rid}=await requested('receipt');const c=await resolveCommand(rid,'FOLLOW_UP','PENDIENTE_VERIFICACION_RETIRO');await r04.execute(aux,c);await db.doc('delegaciones/r04-delegacion').update({status:'REVOKED'});try{await assert.rejects(()=>r04.result(aux,{operationId:c.operationId}),e=>e.code==='permission-denied');}finally{await db.doc('delegaciones/r04-delegacion').set(grant);}});
}finally{
 for(const c of clients){await terminate(c.fs);await deleteApp(c.app);}await db.doc('ciclos/demo-27-1').set(cycle);await db.doc('delegaciones/r04-delegacion').set(grant);await app.delete();
 const folder=resolve(root,'docs/evidence/r04-en-revision');mkdirSync(folder,{recursive:true});
 const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 writeFileSync(resolve(folder,'server.json'),JSON.stringify({sha,dirty:Boolean(execFileSync('git',['status','--porcelain','--','src','functions','firestore.rules','angular.json','tools/e2-r04'],{cwd:root,encoding:'utf8'}).trim()),node:process.version,at:new Date().toISOString(),scenario:'r04-revision',mode:'REAL_SERVICE_LOCAL_EMULATORS',results},null,2));
 console.log(JSON.stringify({total:results.length,pass:results.filter(x=>x.result==='PASS').length,fail:results.filter(x=>x.result==='FAIL').length}));process.exitCode=results.some(x=>x.result==='FAIL')?1:0;
}
