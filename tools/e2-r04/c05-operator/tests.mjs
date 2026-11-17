// Directed L03 integration, owned emulators and synthetic fixtures only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root,withFirestoreLab,C05_FENCE} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal,profile,row,fields} from '../c05-plan/fixtures.mjs';
import {interpret,fingerprint} from '../c05-plan/wire.mjs';
import {createRetirementOperator} from './service.mjs';
import {callableServer,staticServer,listen} from './http.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
import {classify} from '../../e2-r02/rules-diagnostic/classifier.mjs';
const require=createRequire(resolve(root,'package.json')),fr=createRequire(resolve(root,'functions/package.json'));
const admin=fr('firebase-admin');
const {getFirestore}=fr('firebase-admin/firestore');
const {createCycleService}=fr('./cycles/service'),{createR03Service}=fr('./r03/service'),{createSecurityService}=fr('./security/service');
const project='demo-spai-r04-c05-plan-source',parent=join(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
const output=await mkdtemp(join(parent,'l03-integrated-')),version=sourceVersion(root),results=[],calls=[];
const toolFiles=['tools/e2-r04/c05-operator/service.mjs','tools/e2-r04/c05-operator/http.mjs','tools/e2-r04/c05-operator/tests.mjs','tools/e2-r04/c05-operator/browser.mjs',...['plan','inventory','retire','firestore-lab','wire','fixtures'].map(n=>'tools/e2-r04/c05-plan/'+n+'.mjs')];
const toolHashes=async()=>Promise.all(toolFiles.map(async path=>({path,sha256:createHash('sha256').update(await readFile(resolve(root,path))).digest('hex')})));
const evaluatedTools=await toolHashes();
await writeFile(join(output,'source-version.json'),JSON.stringify(version,null,2));
const check=async(id,fn)=>{if(process.argv.includes('--browser-only')&&/^L03-0[1-8]-/.test(id))return;try{results.push({id,status:'PASS',evidence:await fn()})}catch(e){results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));};
const data=r=>r?.exists?interpret(r.fields):null,op=()=>randomUUID();let auth,app,fn,http,active,labError;
try{await withFirestoreLab(output,async lab=>{
 Object.assign(process.env,{FIRESTORE_EMULATOR_HOST:'127.0.0.1:24080',FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:25099',SPAI_LOCAL_MODE:'true'});
 const {AuthEmulator}=require('firebase-tools/lib/emulator/auth');auth=new AuthEmulator({host:'127.0.0.1',port:25099,projectId:project,singleProjectMode:'Error'});await auth.start();
 app=admin.initializeApp({projectId:project},'l03-isolated');
 for(const [uid,email]of [[principal.uid,'sistemas.l03@example.invalid'],['auxiliar-ficticio','auxiliar.l03@example.invalid']])await app.auth().createUser({uid,email,password:'Demo-only-2026!'});
 const token=async email=>{const r=await fetch('http://127.0.0.1:25099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-local-not-a-real-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'Demo-only-2026!',returnSecureToken:true})});assert.equal(r.status,200);return(await r.json()).idToken;};
 const generalToken=await token('sistemas.l03@example.invalid'),auxToken=await token('auxiliar.l03@example.invalid');
 fn=await listen(callableServer({auth:app.auth(),operator:{execute:(a,d)=>active.service.execute(a,d)},cycleContext:a=>active.cycles.inspect(a),calls}),21001);
 const call=async(payload,t=generalToken)=>{const r=await fetch('http://127.0.0.1:21001/'+project+'/us-central1/c05RetirementOperator',{method:'POST',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:JSON.stringify({data:payload})});return{status:r.status,body:await r.json()};};
 let counter=0;
 async function fresh(extra=[],options={}){
   const name='c05-retire-l03-'+(++counter),source=lab.retirementSource(name),folder=join(output,name);await mkdir(folder);
   await source.fixtures.write([...scenario(source.read.namespace).map(r=>r.path==='usuarios/'+principal.uid?row(r.path,{...profile,revision:0}):r),row('usuarios/general-b',{...profile,authUid:'general-b',name:'Sistemas alterno',revision:0}),...extra]);
   const db=getFirestore(app,name);
   return attach(source,folder,db,options);
 }
 function attach(source,folder,db,options={}){return createRetirementOperator({source,destination:name=>lab.target(name).destination,folder,version,...options}).then(service=>({source,folder,db,service,cycles:createCycleService(db),r03:createR03Service(db),security:createSecurityService(db)}));}
 const prepare=(x,p=principal)=>x.service.execute(p,{action:'prepare',operationId:op(),...input});
 const start=(x,pid,p=principal)=>x.service.execute(p,{action:'confirm',planId:pid,operationId:op(),reason:'Retiro ficticio controlado L03',confirmed:true});
 const step=(x,pid,cursor,p=principal,id=op())=>x.service.execute(p,{action:'advance',planId:pid,expectedCursor:cursor,operationId:id,reason:'Continuación explícita L03',confirmed:true});
 await check('L03-01-AUTHENTICATED-ENTRY',async()=>{
   active=await fresh();const yes=await call({action:'list'}),aux=await call({action:'list'},auxToken),anon=await call({action:'list'},null);
   assert.equal(yes.status,200,JSON.stringify(yes));assert.equal(yes.body.result.cycles.length,2);assert.equal(aux.status,403);assert.equal(anon.status,401);
   for(const action of ['prepare','confirm','advance','receipt','status'])assert.equal((await call({action,...input,operationId:op(),planId:'inventado',expectedCursor:0,confirmed:true,reason:'No autoriza por EDIT'},auxToken)).status,403);
   return{authenticatedGeneral:true,auxiliary:'blocked: exact delegation mapping pending, despite EDIT/PURGE/recovery',anonymous:401,actionsDenied:5};
 });
 await check('L03-02-ELIGIBILITY-AND-UNSUPPORTED',async()=>{
   const x=await fresh();const latest=await x.service.execute(principal,{action:'prepare',operationId:op(),cycleId:'a-ultimo',cycleCode:'27-1',expectedRevision:2});assert.notEqual(latest.plan.state,'VERIFICADO_ENSAYO_LOCAL');
   const u=await fresh([row('coleccion_desconocida/uno',{cycle:'26-3'})]);const unsupported=await prepare(u);assert.notEqual(unsupported.plan.state,'VERIFICADO_ENSAYO_LOCAL');assert.ok(unsupported.plan.blockers.length);
   const cross=await fresh([row('asignaciones/cruzada',{cycle:'27-1',sourceAssignmentId:'base',group:'27-1 ADM 11 01'})]);const blocked=await prepare(cross);assert.notEqual(blocked.plan.state,'VERIFICADO_ENSAYO_LOCAL');
   assert.equal(data(await u.source.read.get(C05_FENCE)).state,'OPEN');return{latest:latest.plan.state,unsupported:unsupported.plan.blockers,cross:blocked.plan.blockers};
 });
 let x,plan,job,manifestHash,copyHash;
 await check('L03-03-PREPARE-WRITER-RACE',async()=>{
   x=await fresh();const stale=await prepare(x);assert.equal(stale.plan.state,'VERIFICADO_ENSAYO_LOCAL');
   await x.cycles.inspect(principal);await assert.rejects(start(x,stale.plan.planId),{code:'ORIGEN_CAMBIO'});
   const good=await prepare(x);plan=good.plan;manifestHash=plan.manifestSha;copyHash=plan.copySha;assert.equal(plan.state,'VERIFICADO_ENSAYO_LOCAL');
   await assert.rejects(x.service.execute(principal,{action:'confirm',planId:plan.planId,operationId:op(),reason:'',confirmed:false}),{code:'invalid-argument'});
   assert.equal(data(await x.source.read.get(C05_FENCE)).state,'OPEN');job=(await start(x,plan.planId)).job;assert.equal(job.status,'EN_RETIRO');
   return{plan:plan.planId,job:job.jobId,manifestHash,copyHash,staleRejected:true,confirmationExplicit:true};
 });
 await check('L03-04-REAL-WRITERS-READERS-AND-SLOT',async()=>{
   const expected={code:'failed-precondition',message:/RETIRO_EN_CURSO/};
   await assert.rejects(x.cycles.execute(principal,{action:'create',operationId:op(),payload:{code:'27-2',label:'Ficticio'}}),expected);
   await assert.rejects(x.cycles.inspect(principal),expected);
   await assert.rejects(x.r03.execute(principal,{action:'request.create',operationId:op(),model:'system',payload:{type:'DOCENTE_NUEVO',cycle:'26-3',requestedProgram:'ADM',teacherId:'ficticio'}}),expected);
   assert.equal((await x.service.execute(principal,{action:'status',planId:plan.planId})).job.slotReleased,false);
   assert.ok((await x.source.read.get('ciclos/z-anterior')).exists);return{realCreate:false,realCycleReader:false,realRequest:false,slotReleased:false};
 });
 await check('L03-05-INTERRUPTION-LOST-RESPONSE',async()=>{
   const first=await step(x,plan.planId,0);assert.equal(first.job.cursor,1);
   const id=op(),payload={action:'advance',planId:plan.planId,expectedCursor:1,operationId:id,reason:'Respuesta perdida ficticia',confirmed:true};
   const lossy=await attach(x.source,x.folder,x.db,{hooks:{afterSaved:()=>{throw Object.assign(Error('respuesta perdida'),{code:'unavailable'})}}});
   await assert.rejects(lossy.service.execute(principal,payload),{code:'unavailable'});
   x=await attach(x.source,x.folder,x.db);const recovered=await x.service.receipt(principal,id);assert.equal(recovered.state,'CONFIRMED');assert.equal(recovered.result.job.cursor,2);
   const same=await x.service.execute(principal,payload);assert.equal(same.state,'CONFIRMED');
   await assert.rejects(x.service.execute(principal,{...payload,reason:'Otra intención'}),{code:'already-exists'});
   assert.equal(recovered.result.plan.manifestSha,manifestHash);assert.equal(recovered.result.plan.copySha,copyHash);
   return{operationId:id,receipt:recovered.state,cursor:2,sameJob:recovered.result.job.jobId,adapterRecreated:true,processRestart:false};
 });
 await check('L03-06-REAL-REVOCATION-RESUME',async()=>{
   await x.security.execute({uid:'general-b'},{action:'deleteUser',targetId:principal.uid,operationId:'l03-revoke-general',expectedRevision:0,reason:'Revocar acceso durante la interrupción'});
   await assert.rejects(step(x,plan.planId,2),{code:'permission-denied'});
   const current=await step(x,plan.planId,2,{uid:'general-b'});assert.equal(current.job.jobId,job.jobId);assert.equal(current.job.cursor,3);assert.equal(current.job.actor.uid,principal.uid);assert.equal(current.receipt.actor.uid,'general-b');
   assert.ok(data(await x.source.read.get(C05_FENCE)).securityReductions.length);return{revokedActorDenied:true,resumer:'general-b',originalInitiator:principal.uid,sameJob:job.jobId};
 });
 await check('L03-07-TWO-EXECUTORS',async()=>{
   const before=(await x.service.execute({uid:'general-b'},{action:'status',planId:plan.planId})).job;
   const both=await Promise.all([step(x,plan.planId,before.cursor,{uid:'general-b'}),step(x,plan.planId,before.cursor,{uid:'general-b'})]);
   assert.equal(both.filter(r=>r.receipt.replay).length,1);assert.equal(both[0].job.cursor,before.cursor+1);assert.equal(both[1].job.cursor,before.cursor+1);
   return{cursorBefore:before.cursor,cursorAfter:before.cursor+1,replayed:1,effects:1};
 });
 await check('L03-08-FINALIZATION-REAL-RENEWAL',async()=>{
   let state=(await x.service.execute({uid:'general-b'},{action:'status',planId:plan.planId})).job;
   while(state.status!=='COMPLETADO'){assert.equal(state.slotReleased,false);assert.ok((await x.source.read.get('ciclos/z-anterior')).exists);state=(await step(x,plan.planId,state.cursor,{uid:'general-b'})).job;}
   assert.equal(state.slotReleased,true);assert.equal(await x.source.read.get('ciclos/z-anterior'),undefined);assert.ok((await x.source.read.get('ciclos/a-ultimo')).exists);
   for(const path of ['recuperacion_asignaciones/archivo-cargada','solicitudes_baja_r04/baja-revision','retiros_moodle_r04/archivo-cargada','docentes/docente-ficticio','asignaturas/DEMO101','seguridad/control'])assert.ok((await x.source.read.get(path)).exists,path);
   const next=await x.cycles.execute({uid:'general-b'},{action:'create',operationId:op(),payload:{code:'27-2',label:'Siguiente ficticio L03'}});
   assert.equal((await x.source.read.scan()).rows.filter(r=>r.exists&&/^ciclos\/[^/]+$/.test(r.path)).length,2);
   const late=op();
   await assert.rejects(x.r03.execute({uid:'general-b'},{action:'request.create',operationId:late,model:'system',payload:{type:'DOCENTE_NUEVO',cycle:'26-3',requestedProgram:'ADM',teacherId:'ficticio'}}),e=>e.code==='failed-precondition'&&/CICLO_RETIRADO|Ciclo inexistente o ambiguo/.test(e.message));
   assert.equal((await x.db.collection('solicitudes_sistemas').where('operationId','==',late).get()).size,0);
   assert.equal((await x.service.execute({uid:'general-b'},{action:'status',planId:plan.planId})).plan.copySha,copyHash);
   return{completed:state.jobId,retiredPrior:true,latestPreserved:true,renewal:next,maximum:2,lateWriterRejected:true};
 });
 // A fresh default database belongs only to this UI/Rules run, never the acceptance demos.
 const source=lab.retirementSource('(default)'),folder=join(output,'ui');await mkdir(folder);
 let rulesClient,positiveRead,positiveWrite;
 const db=admin.firestore(app);assert.equal((await db.listCollections()).length,0);
 await db.doc('usuarios/'+principal.uid).create(profile);active=await attach(source,folder,db);
 await check('L03-09-RULES-AUTHENTICATED-CONTROLS',async()=>{
   const url='http://127.0.0.1:24080/v1/'+source.read.namespace+'/documents/';
   const rules=await readFile(resolve(root,'firestore.rules'),'utf8');
   const client=async(path,write=false)=>{
     // Reload identical Rules on this owned emulator to bind coverage to this
     // request; cumulative positive+negative roots are not conclusive traces.
     const loaded=await fetch('http://127.0.0.1:24080/emulator/v1/projects/'+project+':securityRules',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});
     assert.equal(loaded.status,200);
     const r=await fetch(url+path,{method:write?'PATCH':'GET',headers:{Authorization:'Bearer '+generalToken,'Content-Type':'application/json'},...(write?{body:JSON.stringify({fields:fields(path.startsWith('asignaturas/')?{subjectId:'CONTROL-L03',name:'Control legítimo ficticio',status:'Activo'}:{code:'26-3',status:'Preparación'})})}:{})});const body=await r.json();const cv=await fetch('http://127.0.0.1:24080/emulator/v1/projects/'+project+':ruleCoverage');return{request:{path,method:write?'PATCH':'GET'},response:{status:r.status,body},coverage:await cv.json()};};
   const readPositive=classify({...await client('usuarios/'+principal.uid),expected:'allow',operation:'get'});assert.equal(readPositive.status,'PASS');
   const raw=await client('asignaturas/CONTROL-L03',true);await writeFile(join(output,'rules-positive.json'),JSON.stringify(raw,null,2));
   const writePositive=classify({...raw,expected:'allow',operation:'create'});assert.equal(writePositive.status,'PASS',JSON.stringify(writePositive));
   await db.doc('ciclos/z-anterior').create({code:'26-3',status:'Cerrado',revision:7});
   const cycleRead=classify({...await client('ciclos/z-anterior'),expected:'allow',operation:'get'});assert.equal(cycleRead.status,'PASS',JSON.stringify(cycleRead));
   rulesClient=client;positiveRead=readPositive;positiveWrite=writePositive;
   await source.fixtures.write(scenario(source.read.namespace));
   const openRead=classify({...await client('ciclos/z-anterior'),expected:'allow',operation:'get'});assert.equal(openRead.status,'PASS',JSON.stringify(openRead));
   const evidence=[];for(const [path,write]of [['r04_control/c05-laboratory-fence',true],['ciclos/z-anterior',true]]){
     const result=await client(path,write),cl=classify({...result,expected:'deny',operation:write?'update':'get',positive:write?writePositive:cycleRead});evidence.push({path,write,classification:cl,raw:result});
   }
   await writeFile(join(output,'rules-controls.json'),JSON.stringify({readPositive,writePositive,evidence},null,2));
   assert.ok(evidence.every(e=>e.classification.status==='PASS'),JSON.stringify(evidence.map(({path,classification})=>({path,classification}))));return evidence.map(({path,classification})=>({path,classification}));
 });
 if(process.argv.includes('--browser')||process.argv.includes('--browser-only')){
   http=await listen(staticServer(resolve(root,'.local/l03-ui-build-20261111/browser')),4217);
   const {runBrowser}=await import('./browser.mjs');
   const ui=await runBrowser({url:'http://127.0.0.1:4217',output:join(output,'browser'),afterConfirm:async({job})=>{
     assert.equal(job.status,'EN_RETIRO');
     await check('L03-10-LOCKED-RULES-READERS',async()=>{
       const traces=[];
       for(const [path,write]of [['ciclos/z-anterior',false],['asignaciones/base',false],['r04_control/c05-laboratory-fence',true]]){
         const raw=await rulesClient(path,write),classification=classify({...raw,expected:'deny',operation:write?'update':'get',positive:write?positiveWrite:positiveRead});
         traces.push({path,classification,raw});assert.equal(classification.status,'PASS',JSON.stringify(classification));
       }
       const positive=classify({...await rulesClient('usuarios/'+principal.uid),expected:'allow',operation:'get'});assert.equal(positive.status,'PASS');
       await writeFile(join(output,'rules-locked.json'),JSON.stringify({positive,traces},null,2));return traces.map(({path,classification})=>({path,classification}));
     });
   }});
   results.push(...ui.results); // browser evidence retains independent case identifiers
   if(ui.results.length!==6||ui.errors.length)throw Error('Incomplete browser run: '+JSON.stringify(ui.errors));
 }
}, {realRules:true,ports:[24080,24081,26080,26081]});}catch(e){labError=e.stack;console.error(e);}finally{
 for(const server of [http,fn])if(server)await new Promise(ok=>server.close(ok));
 if(app)await app.delete();if(auth)await auth.stop();
 const end=sourceVersion(root);const changed=version.applicationFingerprint!==end.applicationFingerprint||JSON.stringify(evaluatedTools)!==JSON.stringify(await toolHashes());
 await writeFile(join(output,'results.json'),JSON.stringify({version,endVersion:end,evaluatedTools,evaluatedToolsFingerprint:fingerprint(evaluatedTools),codeChangedDuringRun:changed,results,labError,calls,scope:'L03 only; actual local services + emulator Auth/Rules; no real external systems'},null,2));
 console.log(JSON.stringify({output,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length,labError,codeChangedDuringRun:changed}));
 process.exitCode=labError||changed||results.some(r=>r.status!=='PASS')?1:0;
}
