import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir,mkdtemp,readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { root,withFirestoreLab } from './firestore-lab.mjs';
import { experimentalRetirement } from './retire.mjs';
import { preparePlan,snapshotDigest } from './plan.mjs';
import { input,principal,profile,fields,scenario } from './fixtures.mjs';
import { classify } from '../../e2-r02/rules-diagnostic/classifier.mjs';

const localRequire=createRequire(resolve(root,'functions/package.json'));
// The library can be reused read-only from the adjacent checkout; no emulator or data is reused.
const installed=createRequire(resolve(root,process.env.SPAI_C05_ADMIN_PACKAGE || '../SPAI-TUP-R04-CONCILIACION/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app');
const {getFirestore}=installed('firebase-admin/firestore');
const {createCycleService}=localRequire('./cycles/service');
const {createR03Service}=localRequire('./r03/service');
const {createR04Service}=localRequire('./r04/service');
const {deliver}=localRequire('./r03/notifications');
const {notifyStatus,appendAudit}=localRequire('./cycles/retirement-fence');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const parent=join(root,'.local','r04-c05-plan'); await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'integration-'));
const cases=[];
let labError=null;
const check=async(id,run)=>{
  try{ cases.push({id,status:'PASS',detail:await run()}); }
  catch(error){ cases.push({id,status:'FAIL',detail:error.message,stack:error.stack}); }
  console.log(JSON.stringify(cases.at(-1)));
};
try{
await withFirestoreLab(folder,async lab=>{
  const project='demo-spai-r04-c05-plan-source';
  const origin=lab.retirementSource('(default)');
  const host='127.0.0.1:'+lab.ports.origin;
  process.env.FIRESTORE_EMULATOR_HOST=host;
  process.env.SPAI_LOCAL_MODE='true';
  const app=initializeApp({projectId:project},'c05-integrated-isolated');
  const db=getFirestore(app);
  const cycles=createCycleService(db), r03=createR03Service(db), r04=createR04Service(db);
  const tokenPart=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
  const now=Math.floor(Date.now()/1000);
  const token=tokenPart({alg:'none',typ:'JWT'})+'.'+tokenPart({
    aud:project,iss:'https://securetoken.google.com/'+project,sub:principal.uid,user_id:principal.uid,
    iat:now,exp:now+3600,auth_time:now,firebase:{sign_in_provider:'custom',identities:{}},
  })+'.';
  const rulesUrl='http://'+host+'/emulator/v1/projects/'+project;
  const rules=await readFile(resolve(root,'firestore.rules'),'utf8');
  const client=async (path,object)=>{
    const loaded=await fetch(rulesUrl+':securityRules',{method:'PUT',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});
    assert.equal(loaded.status,200,await loaded.text());
    const slash=path.lastIndexOf('/');
    const route=object?path.slice(0,slash)+'?documentId='+encodeURIComponent(path.slice(slash+1)):path;
    const r=await fetch('http://'+host+'/v1/'+origin.read.namespace+'/documents/'+route,{
      redirect:'error',signal:AbortSignal.timeout(10000),method:object?'POST':'GET',
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      ...(object?{body:JSON.stringify({fields:fields(object)})}:{}),
    });
    const body=await r.json();
    const trace=await fetch(rulesUrl+':ruleCoverage',{redirect:'error',signal:AbortSignal.timeout(10000)});
    assert.equal(trace.status,200);
    return {status:r.status,error:body.error?.message??null,response:{status:r.status,body},coverage:await trace.json()};
  };
  const catalogue=id=>({subjectId:id,name:'Materia ficticia',status:'Activo'});
  const create=(code,operationId)=>cycles.execute(principal,{action:'create',operationId,payload:{code,label:'Ciclo ficticio '+code}});
  let positiveWrite,positiveRead;
  const denial=async (path,payload)=>{
    const result=await client(path,payload);
    const classification=classify({...result,expected:'deny',operation:payload?'create':'get',positive:payload?positiveWrite:positiveRead});
    assert.equal(classification.status,'PASS',JSON.stringify({path,error:result.error,classification}));
    if(payload)assert.equal(await origin.read.get(path),undefined);
    return {status:result.status,classification};
  };
  const locked={code:'failed-precondition',message:/RETIRO_EN_CURSO/};
  const request=(cycle,op)=>r03.execute(principal,{action:'request.create',operationId:op,model:'system',
    payload:{type:'DOCENTE_NUEVO',cycle,requestedProgram:'ADM',teacherId:'docente-nuevo-ficticio'}});
  const restore=()=>r04.execute(principal,{action:'r04.assignment.restore',operationId:'restore-c05',targetId:'archivo-revision',
    expectedRevision:1,reason:'Restauración ficticia',payload:{confirmed:true,generation:'baja-revision'}});
  const follow=()=>r04.execute(principal,{action:'r04.moodleRetirement.confirm',operationId:'follow-c05',
    targetId:'archivo-cargada',expectedRevision:2,reason:'Seguimiento ficticio',payload:{confirmed:true,simulated:true}});
  let bundle,worker;
  try {
    await db.doc('usuarios/'+principal.uid).create(profile);
    await check('C05-REAL-01',async()=>{
      const control=await client('asignaturas/CONTROL',catalogue('CONTROL'));
      assert.equal(control.status,200,JSON.stringify(control));
      positiveWrite=classify({...control,expected:'allow',operation:'create'});
      positiveRead=classify({...await client('asignaturas/CONTROL'),expected:'allow',operation:'get'});
      assert.equal(positiveWrite.status,'PASS');
      assert.equal(positiveRead.status,'PASS');
      return {controlWrite:control.status,controlRead:200,authenticatedFixture:true};
    });
    await origin.fixtures.write(scenario(origin.read.namespace));
    await check('C05-REAL-02',async()=>{
      await assert.rejects(create('27-2','sin-plaza'),{message:/LIMITE_CICLOS/});
      // A real writer after verification must invalidate the old plan.
      const prep=(target)=>preparePlan({source:origin.read,destination:lab.target(target).destination,
        principal,input,outputRoot:folder,gitSha:sha});
      const stale=await prep('c05-first');
      assert.equal(stale.manifest.state,'VERIFICADO_ENSAYO_LOCAL',stale.manifest.failureDetail);
      await assert.rejects(experimentalRetirement(origin.retirement,stale).start(principal,{
        beforeCommit:()=>cycles.inspect(principal),
      }),{code:'ORIGEN_CAMBIO'});
      bundle=await prep('c05-second');
      assert.equal(bundle.manifest.state,'VERIFICADO_ENSAYO_LOCAL',JSON.stringify(bundle.manifest.blockers??bundle.manifest.failureDetail));
      worker=experimentalRetirement(origin.retirement,bundle);
      await worker.start(principal);
      await worker.advance(principal,0);
      return 'cycleContext escribió antes de adquirir la cerca e invalidó el primer plan; el segundo quedó en retiro tras su primer lote.';
    });
    await check('C05-REAL-03',async()=>{
      const before=snapshotDigest(await origin.read.scan());
      for (const call of [
        ()=>create('27-2','en-retiro'),()=>cycles.inspect(principal),()=>request('26-3','rq-bloqueada'),
        ()=>r03.execute(principal,{action:'assignment.edit',operationId:'asig-bloqueada',targetId:'base',expectedRevision:4}),
        ()=>r03.withdraw(principal,{operationId:'withdraw-c05',reason:'Retiro ficticio'}),
        ()=>r04.execute(principal,{action:'r04.delete.request',operationId:'baja-bloqueada',targetId:'base',reason:'Baja ficticia'}),
        restore,follow,()=>deliver(db,'entregado',{local:true}),()=>notifyStatus(db,'zz-del-historico',{emailStatus:'SIMULADO_LOCAL'}),
        ()=>appendAudit(db,{entity:'asignaciones',entityId:'base',metadata:{cycle:'26-3'}}),
      ]) await assert.rejects(call(),locked);
      assert.equal(snapshotDigest(await origin.read.scan()),before);
      return 'Once entradas de servicios o escritores reales rechazadas sin escritura de dominio ni avance de la cerca.';
    });
    await check('C05-REAL-04',async()=>{
      const denied=[];
      for(const [path,payload] of [
        ['asignaturas/BLOQUEADA',catalogue('BLOQUEADA')], ['ciclos/nuevo',{code:'27-2'}],
        ['asignaciones/recreada',{cycle:'26-3'}], ['grupos/recreado',{cycleCode:'26-3',programAbbreviation:'ADM'}],
        ['recuperacion_asignaciones/forzada',{state:'RESTORED'}],
        ['solicitudes_sistemas/forzada',{cycle:'26-3'}],
        ['notificaciones/forzada',{type:'SOLICITUD_SISTEMAS',target:'SISTEMAS',actorId:principal.uid,cycle:'26-3'}],
        ['bitacora/forzada',{source:'CLIENTE',integrity:'NO_VERIFICADO',createdAt:'ficticio'}],
        ['ligas_meet/forzada',{assignmentId:'forzada',cycle:'26-3',meetUrl:'https://example.invalid/ficticio',status:'GENERADA',observations:'',
          createdBy:principal.uid,createdByName:profile.name,createdByRole:'ADMIN_GENERAL',createdAt:'ficticio',
          updatedBy:principal.uid,updatedByName:profile.name,updatedByRole:'ADMIN_GENERAL',updatedAt:'ficticio'}],
        ['agenda_operativa_equipo/forzada',{scope:'EQUIPO',title:'ficticio',column:'todo',priority:'MEDIA',createdBy:principal.uid}],
      ]) denied.push({path,...await denial(path,payload)});
      assert.equal((await client('asignaturas/CONTROL')).status,200);
      await denial('ciclos/a-ultimo');
      await assert.rejects(r04.recoveryList(principal),locked);
      return {denied,readsRemainAvailable:true};
    });
    await check('C05-REAL-05',async()=>{
      const before=snapshotDigest(await origin.read.scan());
      const recovered=await worker.recoverInterrupted(principal,lab.target('c05-recovered').destination);
      assert.equal(recovered.copySha,bundle.manifest.artifact.sha256);
      assert.equal(recovered.restoredSha256,bundle.manifest.verification.restoredSha256);
      assert.equal(recovered.jobId,worker.jobId);
      assert.equal(snapshotDigest(await origin.read.scan()),before);
      assert.equal((await worker.status(principal)).cursor,1);
      return recovered;
    });
    await check('C05-REAL-06',async()=>{
      let status=await worker.status(principal);
      while(status.cursor<status.total){ await worker.advance(principal,status.cursor); status=await worker.status(principal); }
      assert.equal(status.slotReleased,false);
      await assert.rejects(create('27-2','aun-no'),locked);
      await worker.advance(principal,status.cursor);
      assert.equal((await worker.status(principal)).slotReleased,true);
      await assert.rejects(create('26-3','codigo-retirado'),{message:/CICLO_RETIRADO/});
      await assert.rejects(create('27-2','z-anterior'),{message:/CICLO_RETIRADO/});
      const created=await create('27-2','siguiente-real');
      assert.equal(created.status,'Preparacion');
      assert.equal((await db.doc('ciclos/a-ultimo').get()).data().code,'27-1');
      assert.equal((await db.collection('ciclos').get()).size,2);
      assert.equal((await client('ciclos/a-ultimo')).status,200);
      await assert.rejects(create('27-3','tercer-real'),{code:'failed-precondition'});
      return {created,lastHistorical:'27-1',maxCycles:2,oldCodeAndIdRejected:true};
    });
    await check('C05-REAL-07',async()=>{
      await assert.rejects(request('26-3','rq-tardia'),{code:'failed-precondition',message:/Ciclo inexistente/});
      for(const call of [restore,follow]) await assert.rejects(call(),{code:'failed-precondition',message:/CICLO_RETIRADO/});
      assert.equal((await deliver(db,'entregado',{local:true})).state,'OMITIDO_EVENTO_INEXISTENTE_O_RETIRADO');
      assert.equal(await notifyStatus(db,'zz-del-historico',{emailStatus:'SIMULADO_LOCAL'}),false);
      assert.equal(await appendAudit(db,{entity:'asignaciones',entityId:'base',metadata:{cycle:'26-3'}}),false);
      for(const path of ['asignaciones/baja-revision','ciclos/z-anterior','notificaciones/zz-del-historico']) {
        assert.equal(await origin.read.get(path),undefined,path);
      }
      const positive=await request('27-2','rq-nueva-real');
      assert.equal(positive.state,'CONFIRMED');
      const dispatched=await deliver(db,principal.uid+'_rq-nueva-real',{local:true,
        transport:{send:async()=>({state:'ACCEPTED_SIMULATED',receiptId:'fixture-c05'})}});
      assert.equal(dispatched.state,'SIMULADO_LOCAL');
      const r=await denial('notificaciones/post-retiro',{cycle:'26-3',actorId:principal.uid,type:'SOLICITUD_SISTEMAS',target:'SISTEMAS'});
      return {positiveRequest:positive.state,positiveDelivery:dispatched.state,lateNotification:r,oldWritesDenied:true};
    });
  } finally {await deleteApp(app);}
},{realRules:true});
}catch(error){ labError=error.message; console.error(error); }
const passed=cases.filter(c=>c.status==='PASS').length;
const result={sha,scenario:'C05-OPERACIONES-REALES-SOBRE-FIXTURES',custody:'SIMULADA_LOCAL',labError,passed,
  failed:cases.length-passed,cases,productionEnabled:false};
const output=join(folder,'integration-results.json');
await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({sha,passed,failed:result.failed,output}));
process.exitCode=passed===7&&!labError?0:1;
