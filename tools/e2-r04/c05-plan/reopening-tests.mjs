import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdir,mkdtemp,readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { root,withFirestoreLab,C05_FENCE } from './firestore-lab.mjs';
import { experimentalRetirement } from './retire.mjs';
import { preparePlan } from './plan.mjs';
import { input,principal,profile,fields,row,scenario } from './fixtures.mjs';
import { classify } from '../../e2-r02/rules-diagnostic/classifier.mjs';

const req=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,process.env.SPAI_C05_ADMIN_PACKAGE || '../SPAI-TUP-R04-CONCILIACION/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app');
const {getFirestore}=installed('firebase-admin/firestore');
const {createCycleService}=req('./cycles/service');
const {createR03Service}=req('./r03/service');
const {deliver}=req('./r03/notifications');
const {deliverLegacyNotice}=req('./cycles/legacy-notification');
const {createEffectReconciliation}=req('./cycles/effect-reconciliation');
const {createUserDeletionService}=req('./security/user-deletion');
const {appendAudit}=req('./cycles/retirement-fence');
const {processNotification}=req('./security/service');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const operational=process.argv.includes('--operational');
const parent=join(root,'.local','r04-c05-plan'); await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,operational?'operational-':'reopening-'));
const cases=[];
let labError=null;
const check=async(id,run)=>{
  try{cases.push({id,result:'PASS',observation:await run()});}
  catch(error){cases.push({id,result:'FAIL',observation:error.message,stack:error.stack});}
  console.log(JSON.stringify(cases.at(-1)));
};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const locked={code:'failed-precondition',message:/RETIRO_EN_CURSO/};
const ctx={...principal,name:profile.name};

try{
await withFirestoreLab(folder,async lab=>{
  const project='demo-spai-r04-c05-plan-source',origin=lab.retirementSource('(default)');
  const host='127.0.0.1:'+lab.ports.origin;
  process.env.FIRESTORE_EMULATOR_HOST=host;
  const app=initializeApp({projectId:project},'c05-reopening');
  const db=getFirestore(app);
  const cycles=createCycleService(db),r03=createR03Service(db);
  const rules=await readFile(resolve(root,'firestore.rules'),'utf8');
  const base='http://'+host+'/v1/'+origin.read.namespace+'/documents';
  const rulesBase='http://'+host+'/emulator/v1/projects/'+project;
  const tokenPart=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
  const token=uid=>{
    const now=Math.floor(Date.now()/1000);
    return tokenPart({alg:'none',typ:'JWT'})+'.'+tokenPart({
      aud:project,iss:'https://securetoken.google.com/'+project,sub:uid,user_id:uid,iat:now,exp:now+3600,auth_time:now,
      firebase:{sign_in_provider:'custom',identities:{}},
    })+'.';
  };
  const call=(url,opts={})=>fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000),...opts});
  async function client(op,path,value,{uid=principal.uid,updateTime}={}){
    const load=await call(rulesBase+':securityRules',{method:'PUT',headers:{'content-type':'application/json'},
      body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});
    assert.equal(load.status,200,await load.text());
    const last=path.lastIndexOf('/');
    const url=updateTime?base+':commit':op==='create'?base+'/'+path.slice(0,last)+'?documentId='+encodeURIComponent(path.slice(last+1)):
      base+'/'+path+(op==='update'?'?currentDocument.exists=true':'');
    const body=updateTime?{writes:[{update:{name:origin.read.namespace+'/documents/'+path,fields:fields(value)},currentDocument:{updateTime}}]}:
      value?{fields:fields(value)}:null;
    const response=await call(url,{method:updateTime?'POST':{create:'POST',update:'PATCH',get:'GET',delete:'DELETE'}[op],
      headers:{authorization:'Bearer '+token(uid),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    const trace=await call(rulesBase+':ruleCoverage');
    assert.equal(trace.status,200);
    return {response:{status:response.status,body:await response.json()},coverage:await trace.json(),operation:op};
  }
  const allow=async(op,path,value,opts)=>{
    const result=await client(op,path,value,opts);
    const verdict=classify({...result,expected:'allow'});
    assert.equal(verdict.status,'PASS',JSON.stringify({path,status:result.response.status,body:result.response.body,verdict}));
    return verdict;
  };
  const deny=async(op,path,value,positive,opts)=>{
    const before=await origin.read.get(path);
    const result=await client(op,path,value,opts);
    const verdict=classify({...result,expected:'deny',positive});
    assert.equal(verdict.status,'PASS',JSON.stringify({path,status:result.response.status,body:result.response.body,verdict}));
    assert.deepEqual(await origin.read.get(path),before);
    return verdict;
  };
  const makePlan=target=>preparePlan({source:origin.read,destination:lab.target(target).destination,principal,input,outputRoot:folder,gitSha:sha});
  const event=(cycle,entityId,entity='asignaciones')=>({cycle,entityId,entity,state:'PENDING',action:'assignment.edit',
    actorId:ctx.uid,actorName:ctx.name,actorRole:'ADMIN_GENERAL',createdAt:'2026-11-09T16:00:00Z',operationId:'ficticia',
    recipients:[{uid:ctx.uid,email:'ficticio@example.invalid'}]});
  const legacy={entity:'docentes',entityId:'docente-ficticio',emailStatus:'PENDIENTE'};
  const authUid='cuenta-auth-ficticia', userDeleteId='baja-auth-fixture';
  const authIdentity={uid:authUid,email:'baja@example.invalid',createdAt:'ficticio'};
  const job={operationId:userDeleteId,targetId:authUid,name:'Cuenta ficticia',email:authIdentity.email,authIdentity,
    actorId:ctx.uid,actor:{id:ctx.uid,name:ctx.name},status:'PENDING_AUTH',attempts:0,reason:'Prueba ficticia de baja'};
  const fakeNotFound=()=>Object.assign(Error('Fixture no encontrado'),{code:'auth/user-not-found'});
  let authGet=0,authDelete=0,authRevoke=0,accountPresent=true,authWait=null,authNow=Date.now();
  const userDeletion=createUserDeletionService(db,{
    async getUser(uid){assert.equal(uid,authUid);authGet++;if(authWait){const w=authWait;authWait=null;w.entered.resolve();await w.exit.promise;}
      if(!accountPresent)throw fakeNotFound();return {uid,email:authIdentity.email,metadata:{creationTime:authIdentity.createdAt}};},
    async revokeRefreshTokens(uid){assert.equal(uid,authUid);authRevoke++;},
    async deleteUser(uid){assert.equal(uid,authUid);authDelete++;accountPresent=false;},
  },{nowMillis:()=>authNow});
  const retryAuth=()=>userDeletion.execute(principal,{action:'retry',operationId:userDeleteId});
  let oldPlan,worker,clock=Date.now(),sent=0,legacySent=0;
  const sends={send:async()=>{sent++;return {receiptId:'ficticio-r03'};}};
  const deliverEvent=(id,transport=sends)=>deliver(db,id,{local:true,transport,nowMillis:()=>clock});
  const sendLegacy=async()=>{legacySent++;return {emailStatus:'SIMULADO_LOCAL'};};
  async function whilePaused(invoke,assertions){
    const wait={entered:deferred(),exit:deferred()};
    const pending=invoke(wait);
    try {await Promise.race([wait.entered.promise,pending.then(()=>{throw Error('El trabajador no tomó la reserva');})]);await assertions();}
    finally {wait.exit.resolve();await pending;}
  }
  try {
    const before=scenario(origin.read.namespace).map(r=>r.path==='docentes/docente-ficticio'
      ? row(r.path,{moodleUser:'docente-ficticio',fullName:'Docente ficticio',status:'VALIDADO',createdBy:ctx.uid})
      : r.path==='delegaciones/aux-ficticia' ? row(r.path,{id:'aux-ficticia',userId:'auxiliar-ficticio',status:'ACTIVE',
        permissions:{grupos:'EDIT'},scope:{cycles:['27-2'],programs:['ADM']},capabilities:[]}) : r);
    await origin.fixtures.write([...before,
      row('eventos_r03/previo-vigente',event('27-1','ultimo')),
      row('eventos_r03/previo-retirado',{...event('26-3','baja-revision','solicitudes_baja_r04'),state:'SIMULADO_LOCAL'}),
      row('notificaciones/mail-en-curso',legacy),row('notificaciones/mail-posterior',legacy),
      row('notificaciones/mail-incierto',legacy),
      row('notificaciones/mail-retirado',{entity:'solicitudes_baja_r04',entityId:'baja-revision'}),
      row('usuarios/'+authUid,{name:'Cuenta ficticia',deletedAt:'ficticio',deletionOperationId:userDeleteId}),
      row('operaciones_baja/'+userDeleteId,job),row('bajas_usuarios/'+authUid,job),row('eventos_baja/'+userDeleteId,job),
      row('eventos_seguridad/aviso-fixture',{state:'PENDING',recipients:[ctx.uid],actor:{id:ctx.uid,name:ctx.name},action:'FICTICIO',
        entityId:ctx.uid,reviewIds:[],createdAt:'ficticio',attempts:0}),
    ]);
    oldPlan=await makePlan('c05-reopen-first');
    assert.equal(oldPlan.manifest.state,'VERIFICADO_ENSAYO_LOCAL',JSON.stringify(oldPlan.manifest.blockers??oldPlan.manifest.failureDetail));
    const assertDrained=async()=>assert.rejects(experimentalRetirement(origin.retirement,oldPlan).start(principal),{code:'TRABAJADORES_SIN_DRENAR'});
    await check('REOPEN-W01-R03-EN-CURSO',async()=>{
      await whilePaused(w=>deliverEvent('previo-vigente',{send:async()=>{sent++;w.entered.resolve();await w.exit.promise;return {receiptId:'fixture'};}}),
        async()=>{await assertDrained();clock+=60000;
          await assert.rejects(deliverEvent('previo-vigente'),{code:'unavailable'});assert.equal(sent,1);});
      assert.equal((await deliverEvent('previo-vigente')).state,'SIMULADO_LOCAL');
      assert.equal(sent,1);
      return 'El emisor real retuvo la reserva incluso tras expirar el reloj simulado; sólo se entregó una vez.';
    });
    await check('REOPEN-W02-SMTP-EN-CURSO',async()=>{
      await whilePaused(w=>deliverLegacyNotice(db,'mail-en-curso',async()=>{legacySent++;w.entered.resolve();await w.exit.promise;return {emailStatus:'SIMULADO_LOCAL'};}),
        async()=>{await assertDrained();assert.deepEqual(await deliverLegacyNotice(db,'mail-en-curso',sendLegacy),{status:'PROCESSING',replay:true});});
      assert.deepEqual(await deliverLegacyNotice(db,'mail-en-curso',sendLegacy),{status:'CONFIRMED',replay:true});
      assert.equal(legacySent,1);
      return 'El escritor legado no envía en duplicado y una entrega aún abierta impide tomar la cerca.';
    });
    await check('REOPEN-W03-AUTH-EN-CURSO',async()=>{
      await whilePaused(w=>{authWait=w;return retryAuth();},async()=>{
        await assertDrained();authNow+=60000;
        assert.equal((await retryAuth()).result.status,'PROCESSING_AUTH');assert.equal(authGet,1);
      });
      assert.equal((await retryAuth()).result.status,'COMPLETED');
      assert.equal(authDelete,1);assert.equal(authRevoke,1);
      return 'El servicio de baja real con Auth en memoria no repite el efecto tras expirar el reloj.';
    });
    if(operational){
      await origin.fixtures.write([
        row('agenda_operativa_equipo/legacy',{scope:'EQUIPO',title:'Ficticia',ref:{cycleId:'z-anterior',cycle:'26-3'}}),
        row('agenda_operativa_privada/auxiliar-ficticio/actividades/privada',{scope:'PRIVADA',ownerId:'auxiliar-ficticio',title:'Ficticia'}),
        row('agenda_operativa_equipo/avisable',{scope:'EQUIPO',title:'Agenda ficticia',createdBy:ctx.uid,createdByName:ctx.name}),
        row('agenda_operativa_equipo/ajena',{scope:'EQUIPO',title:'Agenda ficticia',createdBy:'otro'}),
        row('ligas_meet/ultimo',{cycle:'27-1',assignmentId:'ultimo',meetUrl:'https://example.invalid/ficticio',status:'GENERADA'}),
      ]);
      const portHits={mail:0,failed:0,authDelete:0,authRevoke:0,authRead:0,crash:0};
      const reconcileUid='cuenta-auth-conciliacion';
      const reconcileIdentity={...authIdentity,uid:reconcileUid,email:'otra-baja@example.invalid'};
      let present=true,hitCrash;
      const observedCrash=new Promise(r=>{hitCrash=r;});
      const stub=createServer((request,response)=>{
        request.resume();
        request.on('end',()=>{
          const send=(status,data)=>{response.writeHead(status,{'content-type':'application/json'});response.end(JSON.stringify(data));};
          if(request.url==='/mail/unknown'){portHits.mail++;request.socket.destroy();return;}
          if(request.url==='/mail/rejected'){portHits.failed++;send(422,{applied:false});return;}
          if(request.url==='/mail/crash'){portHits.crash++;hitCrash();return;}
          if(request.url==='/auth/read'){portHits.authRead++;send(present?200:404,{uid:reconcileUid,email:reconcileIdentity.email,metadata:{creationTime:reconcileIdentity.createdAt}});return;}
          if(request.url==='/auth/revoke'){portHits.authRevoke++;send(200,{});return;}
          if(request.url==='/auth/delete'){portHits.authDelete++;present=false;request.socket.destroy();return;}
          send(501,{});
        });
      });
      stub.listen(0,'127.0.0.1');await once(stub,'listening');
      const url='http://127.0.0.1:'+stub.address().port;
      const upstream=async(path,method='GET')=>fetch(url+path,{method,redirect:'error',signal:AbortSignal.timeout(5000)});
      const reader={async getUser(uid){assert.equal(uid,reconcileUid);const r=await upstream('/auth/read');if(r.status===404)throw fakeNotFound();assert.equal(r.status,200);return r.json();}};
      const resolver=()=>createEffectReconciliation(db,reader,{nowMillis:()=>clock});
      const review=async(kind,targetId,fields={})=>resolver()(principal,{kind,targetId,...fields});
      const form=(details,outcome)=>({kind:details.kind,targetId:details.targetId,...(details.recipient?{recipient:details.recipient}:{}),action:'resolve',
        attempt:details.attempt,outcome,quiesced:true,reason:'Ensayo sin servicios reales',evidence:'Acuse de proveedor ficticio / registro local'});
      const smtp=async()=>{await upstream('/mail/unknown','POST');return {emailStatus:'SIMULADO_LOCAL'};};
      try{
        await origin.fixtures.write([row('notificaciones/conciliar-legado',legacy),row('notificaciones/reinicio-legado',legacy),
          row('eventos_r03/conciliar-r03',event('27-1','ultimo')),row('eventos_r03/fallo-r03',event('27-1','ultimo'))]);
        await check('C05-E01-CORREO-SIN-ACUSE',async()=>{
          assert.equal((await deliverLegacyNotice(db,'conciliar-legado',smtp)).status,'REQUIERE_REVISION');
          await assertDrained();
          assert.equal((await deliverLegacyNotice(db,'conciliar-legado',smtp)).status,'REQUIERE_REVISION');
          const pending=await review('LEGACY_MAIL','conciliar-legado'),f=form(pending,'CONFIRMED');
          await assert.rejects(resolver()({uid:'auxiliar-ficticio'},f),{code:'permission-denied'});
          await assert.rejects(resolver()(principal,{...f,quiesced:false}),{code:'invalid-argument'});
          assert.equal((await resolver()(principal,f)).status,'CONFIRMED');
          assert.equal((await resolver()(principal,f)).resolution.attemptId,pending.attempt);
          await assert.rejects(resolver()(principal,{...f,outcome:'FAILED'}),{code:'already-exists'});
          assert.equal(portHits.mail,1);
          return {upstreamEffects:portHits.mail,retirementHeld:true,receiptStable:true};
        });
        await check('C05-E02-REINICIO-REAL-SIN-ACUSE',async()=>{
          clock=Date.now();
          const child=spawn(process.execPath,['-e',`
            const {createRequire}=require('node:module');
            const installed=createRequire(process.argv[1]);
            const app=installed('firebase-admin/app').initializeApp({projectId:process.argv[2]});
            const db=installed('firebase-admin/firestore').getFirestore(app);
            require('./functions/cycles/legacy-notification').deliverLegacyNotice(db,'reinicio-legado',
              async()=>{await fetch(process.argv[3]+'/mail/crash',{method:'POST'});});
          `,resolve(root,process.env.SPAI_C05_ADMIN_PACKAGE||'../SPAI-TUP-R04-CONCILIACION/functions/package.json'),project,url],
          {cwd:root,windowsHide:true,stdio:'ignore'});
          const exited=once(child,'exit');
          try{
            await Promise.race([observedCrash,exited.then(()=>{throw Error('El proceso terminó antes del efecto');}),
              new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Sin llamada al sustituto')),10000);timer.unref();})]);
          }finally{child.kill();await exited;}
          const processing=await review('LEGACY_MAIL','reinicio-legado');
          assert.equal(processing.status,'PROCESSING');assert.equal(processing.canResolve,false);
          await assertDrained();clock=Date.now()+60000;
          assert.equal((await deliverLegacyNotice(db,'reinicio-legado',smtp)).status,'PROCESSING');
          await assertDrained();
          const expired=await review('LEGACY_MAIL','reinicio-legado');
          assert.equal(expired.canResolve,true);
          assert.equal((await resolver()(principal,form(expired,'CONFIRMED'))).status,'CONFIRMED');
          assert.equal(portHits.crash,1);assert.equal(portHits.mail,1);
          return {processTerminated:true,externalEffects:1,resend:0,expiryDidNotRelease:true};
        });
        await check('C05-E03-R03-INCIERTO-Y-FALLO',async()=>{
          const unknown={send:async()=>{await upstream('/mail/unknown','POST');}};
          const rejected={send:async()=>{const r=await upstream('/mail/rejected','POST');assert.equal(r.status,422);
            const result=await r.json();throw Object.assign(Error('Rechazo antes del envío'),{definitelyNotApplied:result.applied===false,code:'RECHAZO_SIMULADO'});}};
          assert.equal((await deliverEvent('conciliar-r03',unknown)).state,'REQUIERE_CONCILIACION');
          await assertDrained();
          assert.equal((await deliverEvent('conciliar-r03',unknown)).state,'REQUIERE_CONCILIACION');
          const details=await review('R03_MAIL','conciliar-r03',{recipient:ctx.uid});
          assert.equal((await resolver()(principal,form(details,'CONFIRMED'))).status,'EXTERNAL_CONFIRMED');
          assert.equal((await deliverEvent('conciliar-r03',unknown)).state,'EXTERNAL_CONFIRMED');
          assert.equal((await deliverEvent('fallo-r03',rejected)).state,'EXTERNAL_FAILED');
          assert.equal((await deliverEvent('fallo-r03',rejected)).state,'EXTERNAL_FAILED');
          assert.equal(portHits.mail,2);assert.equal(portHits.failed,1);
          return {unknown:'EXTERNAL_CONFIRMED',knownFailure:'EXTERNAL_FAILED',repeatedRequests:0};
        });
        await check('C05-E04-AUTH-EJECUTADA-SIN-ACUSE',async()=>{
          const testJob={...job,operationId:'baja-reconciliacion',targetId:reconcileUid,authIdentity:reconcileIdentity,email:reconcileIdentity.email};
          await origin.fixtures.write([row('operaciones_baja/baja-reconciliacion',testJob),row('bajas_usuarios/'+reconcileUid,testJob),
            row('eventos_baja/baja-reconciliacion',testJob),row('usuarios/'+reconcileUid,{name:'Cuenta ficticia',deletedAt:'ficticio',deletionOperationId:'baja-reconciliacion'})]);
          const service=()=>createUserDeletionService(db,{...reader,async revokeRefreshTokens(){await upstream('/auth/revoke','POST');},
            async deleteUser(){await upstream('/auth/delete','POST');}},{nowMillis:()=>clock});
          const retry=()=>service().execute(principal,{action:'retry',operationId:'baja-reconciliacion'});
          assert.equal((await retry()).result.status,'REQUIERE_CONCILIACION');assert.equal(present,false);
          await assertDrained();clock+=60000;
          assert.equal((await retry()).result.status,'REQUIERE_CONCILIACION');
          const details=await review('AUTH_DELETE','baja-reconciliacion');
          await assert.rejects(resolver()(principal,form(details,'FAILED')),{code:'failed-precondition'});
          const accepted=form(details,'CONFIRMED');
          const revokeBetweenReads=createEffectReconciliation(db,{async getUser(uid){
            await origin.fixtures.profiles([row('usuarios/'+ctx.uid,{...profile,status:'Inactivo'})]);
            return reader.getUser(uid);
          }},{nowMillis:()=>clock});
          try{await assert.rejects(revokeBetweenReads(principal,accepted),{code:'permission-denied'});}
          finally{await origin.fixtures.profiles([row('usuarios/'+ctx.uid,profile)]);}
          assert.equal((await review('AUTH_DELETE','baja-reconciliacion')).status,'REQUIERE_CONCILIACION');
          assert.equal((await resolver()(principal,accepted)).resolution.observation,'UID_AUSENTE');
          assert.equal((await resolver()(principal,accepted)).status,'COMPLETED');
          assert.equal((await retry()).result.status,'COMPLETED');
          assert.equal(portHits.authDelete,1);assert.equal(portHits.authRevoke,1);
          assert.equal((await db.collection('bitacora').where('action','==','C05_CONCILIACION_EXTERNA').get()).size,4);
          return {authDeletes:1,authRevocations:1,observation:'UID_AUSENTE',auditRows:4,revokedDuringReviewDenied:true};
        });
      }finally{stub.closeAllConnections();await new Promise(r=>stub.close(r));}
    }
    const bundle=await makePlan('c05-reopen-final');
    assert.equal(bundle.manifest.state,'VERIFICADO_ENSAYO_LOCAL',JSON.stringify(bundle.manifest.blockers??bundle.manifest.failureDetail));
    worker=experimentalRetirement(origin.retirement,bundle);
    await worker.start(principal);
    await check('REOPEN-W04-CERCA-TRABAJADORES',async()=>{
      for(const f of [()=>deliverEvent('previo-retirado'),()=>deliverLegacyNotice(db,'mail-posterior',sendLegacy),
        retryAuth,()=>processNotification(db,'aviso-fixture',true)])await assert.rejects(f(),locked);
      assert.equal(legacySent,1);assert.equal(sent,1);assert.equal(authDelete,1);
      return 'Cuatro trabajadores o entradas tardías quedaron suspendidos sin contactar a sus transportes.';
    });
    let s=await worker.status(principal);
    while(s.status==='EN_RETIRO'){await worker.advance(principal,s.cursor);s=await worker.status(principal);}
    await check('REOPEN-W05-EVENTOS-TARDIOS',async()=>{
      assert.ok(await origin.read.get('eventos_r03/previo-retirado'));
      assert.ok(await origin.read.get('notificaciones/mail-retirado'));
      assert.equal((await deliverEvent('previo-retirado')).state,'OMITIDO_EVENTO_INEXISTENTE_O_RETIRADO');
      assert.equal((await deliverLegacyNotice(db,'mail-retirado',sendLegacy)).status,'OMITIDO');
      assert.equal(sent,1);assert.equal(legacySent,1);
      assert.equal((await deliverLegacyNotice(db,'mail-posterior',sendLegacy)).status,'CONFIRMED');
      await processNotification(db,'aviso-fixture',true);await processNotification(db,'aviso-fixture',true);
      assert.equal((await db.doc('eventos_seguridad/aviso-fixture').get()).data().attempts,1);
      assert.equal(legacySent,2);
      assert.equal(await appendAudit(db,{metadata:{cycle:'26-3'}},'evento-retirado'),false);
      assert.equal(await appendAudit(db,{metadata:{cycle:'27-1'}},'evento-vigente'),true);
      assert.equal(await appendAudit(db,{metadata:{cycle:'27-1'}},'evento-vigente'),false);
      return 'El evento y aviso conservados sólo como evidencia del ciclo retirado no salen; los vigentes se procesan una vez.';
    });
    await check('REOPEN-W06-ENTREGA-INCIERTA',async()=>{
      let called=0;
      const transport=async()=>{called++;throw Error('Simulación de acuse perdido');};
      assert.equal((await deliverLegacyNotice(db,'mail-incierto',transport)).status,'REQUIERE_REVISION');
      assert.deepEqual(await deliverLegacyNotice(db,'mail-incierto',transport),{status:'REQUIERE_REVISION',replay:true});
      assert.equal(called,1);
      return 'Un resultado externo ambiguo no se reenvía automáticamente.';
    });
    const create=(op,code)=>cycles.execute(principal,{action:'create',operationId:op,payload:{code,label:'Ciclo ficticio '+code}});
    await check('REOPEN-R01-RENOVACION-Y-LECTURA',async()=>{
      assert.equal((await origin.read.get(C05_FENCE)).fields.state.stringValue,'FINISHED');
      await assert.rejects(create('old-code','26-3'),{message:/CICLO_RETIRADO/});
      await assert.rejects(create('z-anterior','27-2'),{message:/CICLO_RETIRADO/});
      const created=await create('vigente-c05','27-2');assert.equal(created.status,'Preparacion');
      await assert.rejects(cycles.execute(principal,{action:'start',operationId:'stale-start',cycleId:created.cycleId,expectedRevision:0}),{code:'aborted'});
      await cycles.execute(principal,{action:'start',operationId:'real-start',cycleId:created.cycleId,expectedRevision:1});
      await assert.rejects(create('tercero-c05','27-3'),{code:'failed-precondition'});
      assert.equal((await db.collection('ciclos').get()).size,2);
      assert.equal((await db.doc('ciclos/a-ultimo').get()).data().code,'27-1');
      await allow('get','usuarios/'+ctx.uid);
      return 'Perfil recuperado, versión obsoleta rechazada, dos ciclos y código/ID retirados no reutilizables.';
    });
    const actor={createdBy:ctx.uid,createdByName:ctx.name,createdByRole:'ADMIN_GENERAL',createdAt:'ficticio',updatedAt:'ficticio'};
    const nested={ref:{cycleId:'z-anterior',cycle:'26-3'}};
    const routes=[
      ['PROGRAMA','programas/NEW',{code:'NEW',name:'Ficticio',status:'Activo'},'name'],
      ['NOMENCLATURA','nomenclaturas_programas/nueva',{programCode:'ADM',abbreviation:'ADM',status:'ACTIVA',usageCount:0},'abbreviation'],
      ['MATERIA','asignaturas/NEW',{subjectId:'NEW',name:'Ficticia',status:'Activo',origin:'MANUAL',...actor},'name'],
      ['CATEGORIA','moodle_categorias/nueva',{categoryNumber:'9002',programName:'Ficticio',programCode:'ADM',status:'Activo',...actor},'programName'],
      ['PLANTILLA','moodle_plantillas/nueva',{internalId:'nueva',templateCourse:'77',name:'Ficticia',modality:'Virtual',programCode:'ADM',status:'Activo',...actor},'name'],
      ['CONFIG-DOC','configuracion/docentes',{lastMoodleTeacherNumber:22,updatedAt:'ficticio',updatedBy:ctx.uid,updatedByName:ctx.name},'updatedByName'],
      ['AGENDA-EQUIPO','agenda_operativa_equipo/nueva',{scope:'EQUIPO',title:'Fixture',detail:'Nota',column:'TODO',priority:'MEDIA',...Object.fromEntries(Object.entries(actor).filter(([k])=>k!=='createdByRole'))},'detail'],
      ['AGENDA-PRIVADA','agenda_operativa_privada/'+ctx.uid+'/actividades/nueva',{scope:'PRIVADA',ownerId:ctx.uid,title:'Fixture',detail:'Nota',column:'TODO',priority:'MEDIA',...Object.fromEntries(Object.entries(actor).filter(([k])=>k!=='createdByRole'))},'detail'],
    ];
    for(const [id,path,payload,prop] of routes){
      if(operational&&!id.startsWith('AGENDA')&&id!=='MATERIA')continue;
      await check('REOPEN-R-'+id,async()=>{
      const p=await allow('create',path,payload), u=await allow('update',path,{...payload,updatedAt:'ficticio-2'});
      const n=await deny('create',path+'-alterno',{...payload,...nested,...(id==='MATERIA'?{subjectId:'NEW-alterno'}:id==='PROGRAMA'?{code:'NEW-alterno'}:{})},p);
      const n2=await deny('update',path,{...payload,[prop]:nested},u);
      return {create:p.status,update:u.status,unknownNested:n.status,nestedInsteadOfScalar:n2.status};
      });
    }
    if(operational){
      await check('C05-R01-BAJA-AGENDA-EQUIPO',async()=>{
        const p=await allow('delete','agenda_operativa_equipo/nueva');
        await deny('delete','agenda_operativa_equipo/legacy',null,p);
        return {allowed:'global plana',denied:'forma legada con referencia anidada'};
      });
      await check('C05-R02-BAJA-AGENDA-PRIVADA',async()=>{
        const p=await allow('delete','agenda_operativa_privada/'+ctx.uid+'/actividades/nueva');
        const path='agenda_operativa_privada/auxiliar-ficticio/actividades/privada';
        await deny('delete',path,null,p);
        return {allowed:'propia',denied:'propietario ajeno'};
      });
      await check('C05-R03-INTERRUPTOR-ALERTAS',async()=>{
        const path='configuracion/notificaciones_asignaciones',config={enabled:true,updatedAt:'ficticio',updatedBy:ctx.uid,updatedByName:ctx.name};
        const p=await allow('create',path,config);
        await allow('update',path,{...config,enabled:false});
        await deny('update',path,{...config,enabled:nested},p);
        await deny('update',path,{...config,updatedBy:'otro'},p);
        return {created:true,toggled:true,nestedDenied:true,actorMismatchDenied:true};
      });
      await check('C05-R04-ALTA-DOCENTE',async()=>{
        const payload={...actor,origin:'MANUAL',lifecycleStatus:'NUEVO',status:'PENDIENTE',fullName:'Docente ficticio',
          moodleUser:'nuevo-ficticio',normalizedMoodleUser:'nuevo-ficticio',createdByPrograms:[],assignedCoordinatorIds:[],assignedCoordinatorNames:[]};
        const p=await allow('create','docentes/nuevo-ficticio',payload);
        await allow('create','docentes/importado-ficticio',{...payload,moodleUser:'importado-ficticio',normalizedMoodleUser:'importado-ficticio',
          origin:'CSV',importId:'docentes-1234',status:'VALIDADO',lifecycleStatus:'VIGENTE',validatedBy:ctx.uid,validatedAt:'ficticio'});
        await deny('create','docentes/referencia-ficticia',{...payload,moodleUser:'referencia-ficticia',normalizedMoodleUser:'referencia-ficticia',assignedCoordinatorIds:[nested]},p);
        await deny('create','docentes/ciclo-ficticio',{...payload,moodleUser:'ciclo-ficticio',normalizedMoodleUser:'ciclo-ficticio',cycle:'26-3'},p);
        return {manualCreation:true,systemsCsvRow:true,nestedCoordinatorDenied:true,retiredCycleDenied:true};
      });
      await check('C05-R05-AVISOS-GLOBALES',async()=>{
        const data=(entity,type,entityId)=>({entity,type,entityId,target:'SISTEMAS',title:'Ficticio',message:'Prueba',actorId:ctx.uid,actorName:ctx.name,actorRole:'ADMIN_GENERAL',createdAt:'ficticio',readBy:[]});
        const a=data('agenda_operativa_equipo','AGENDA_EQUIPO','avisable'),t=data('docentes','DOCENTE_NUEVO','nuevo-ficticio');
        const p=await allow('create','notificaciones/agenda_avisable',a);
        await allow('create','notificaciones/docente_nuevo_nuevo-ficticio',t);
        await deny('create','notificaciones/agenda_ajena',{...a,entityId:'ajena'},p);
        await deny('create','notificaciones/otro-id',{...a,...nested},p);
        await deny('create','notificaciones/retirada',data('asignaciones','ASIGNACION_MODIFICADA','base'),p);
        return {agenda:true,docente:true,ajenaDenied:true,retiradaDenied:true,freeFormDenied:true};
      });
    }
    const group={cycleCode:'27-2',fullGroup:'27-2 ADM 11 01',programAbbreviation:'ADM',groupCode:'11',section:'01',
      programName:'Administración',modality:'Escolarizado',shift:'Matutino',status:'Activo',createdAt:'ficticio',updatedAt:'ficticio'};
    await check('REOPEN-R-GRUPOS',async()=>{
      const path='grupos/27_2_ADM_11_01',p=await allow('create',path,group);
      const version=(await origin.read.get(path)).updateTime;
      const u=await allow('update',path,{...group,updatedAt:'ficticio-2'});
      await deny('create','grupos/26_3_ADM_11_01',{...group,cycleCode:'26-3',fullGroup:'26-3 ADM 11 01'},p);
      await deny('create','grupos/27_2_ADM_12_01',{...group,groupCode:'12',fullGroup:'26-3 ADM 12 01'},p);
      const stale=await client('update',path,{...group,updatedAt:'obsoleto'},{updateTime:version});
      assert.equal(stale.response.body.error?.status,'FAILED_PRECONDITION');
      assert.equal((await origin.read.get(path)).fields.updatedAt.stringValue,'ficticio-2');
      return {create:p.status,update:u.status,retiredDenied:true,mislabelledGroupDenied:true,writePrecondition:'FAILED_PRECONDITION'};
    });
    if(!operational)await check('REOPEN-R-DOCENTES',async()=>{
      const path='docentes/docente-ficticio',d={moodleUser:'docente-ficticio',fullName:'Docente ficticio',status:'VALIDADO',createdBy:ctx.uid};
      const p=await allow('update',path,{...d,phone:'0000'});
      const n=await deny('update',path,{...d,phone:nested},p);
      return {update:p.status,nestedInsteadOfScalar:n.status};
    });
    if(!operational)await check('REOPEN-R-AMBITO-AUX',async()=>{
      const options={uid:'auxiliar-ficticio'};
      const p=await allow('create','grupos/27_2_ADM_61_01',{...group,groupCode:'61',fullGroup:'27-2 ADM 61 01'},options);
      await deny('create','grupos/27_2_DER_62_01',{...group,programAbbreviation:'DER',groupCode:'62',fullGroup:'27-2 DER 62 01'},p,options);
      return 'Auxiliar con EDIT y ámbito 27-2/ADM autorizado; DER rechazado.';
    });
    await check('REOPEN-R-MEET',async()=>{
      const result=await r03.execute(principal,{action:'assignment.create',operationId:'assignment-reopen',payload:{
        cycle:'27-2',program:'ADM',group:group.fullGroup,subjectId:'NEW',moodleId:'course-fixture',teacherMoodleUser:'temporalmente_sin_docente',
      }});
      assert.equal(result.state,'CONFIRMED');
      const meet={cycle:'27-2',assignmentId:result.entityId,meetUrl:'https://example.invalid/ficticio',status:'GENERADA',observations:'',
        ...actor,updatedBy:ctx.uid,updatedByName:ctx.name,updatedByRole:'ADMIN_GENERAL'};
      const p=await allow('create','ligas_meet/'+meet.assignmentId,meet);
      const u=await allow('update','ligas_meet/'+meet.assignmentId,{...meet,schedule:'Ficticio'});
      await deny('create','ligas_meet/base',{...meet,assignmentId:'base'},p);
      await deny('update','ligas_meet/'+meet.assignmentId,{...meet,...nested},u);
      if(operational){
        const removed=await allow('delete','ligas_meet/'+meet.assignmentId);
        await deny('delete','ligas_meet/ultimo',null,removed);
      }
      return {create:p.status,update:u.status,indirectOldAssignmentDenied:true};
    });
    await check('REOPEN-R-LECTURA-AVISOS',async()=>{
      const npath='notificaciones/r03_previo-vigente_'+ctx.uid;
      const existing=(await db.doc(npath).get()).data();
      const p=await allow('update',npath,{...existing,readBy:[ctx.uid]});
      const historical=(await db.doc('notificaciones/mail-retirado').get()).data();
      await deny('update','notificaciones/mail-retirado',{...historical,readBy:[ctx.uid]},p);
      const spath='avisos_seguridad/aviso-fixture_'+ctx.uid, sec=(await db.doc(spath).get()).data();
      const ok=await allow('update',spath,{...sec,read:true});
      await deny('update',spath,{...sec,read:true,...nested},ok);
      return {ordinary:p.status,security:ok.status,indirectRetiredNoticeDenied:true};
    });
    await check('REOPEN-R02-REVOCACION',async()=>{
      const p=await allow('create','asignaturas/PREVIA',{subjectId:'PREVIA',name:'Ficticia',status:'Activo'});
      await origin.fixtures.profiles([row('usuarios/'+ctx.uid,{...profile,status:'Inactivo'})]);
      const n=await deny('create','asignaturas/REVOCADA',{subjectId:'REVOCADA',name:'Ficticia',status:'Activo'},p);
      return n;
    });
  } finally{await deleteApp(app);}
},{realRules:true});
}catch(error){labError=error.message;console.error(error);}
const passed=cases.filter(c=>c.result==='PASS').length,output=join(folder,'reopening-results.json');
await writeFile(output,JSON.stringify({sha,custody:'SIMULADA_LOCAL',productionEnabled:false,passed,failed:cases.length-passed,labError,cases},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({sha,passed,failed:cases.length-passed,output}));
process.exitCode=passed===(operational?23:21)&&!labError?0:1;
