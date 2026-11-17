// Only the new bridge/derived/read-delivery cases. No demo host, no production IO.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fork} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,readdir,copyFile} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {profile,fields,scenario,input,principal} from '../c05-plan/fixtures.mjs';
import {preparePlan} from '../c05-plan/plan.mjs';
import {fingerprint,interpret} from '../c05-plan/wire.mjs';
import {createService,initializeControl} from '../rat04-03-integration/service.mjs';
import {persistentCoordination} from './persistent-bridge.mjs';
import {spaiCopySession} from '../unified/copy-session.mjs';
import {classify} from '../../e2-r02/rules-diagnostic/classifier.mjs';
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const require=createRequire(resolve(root,'functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app'),{getFirestore}=installed('firebase-admin/firestore');
const C=require('./r04/copy-coordination'),records=require('./r04/copy-records');
const actor={uid:'systems-bridge'};
const auth={async verifyIdToken(t){assert.equal(t,'fixture-token');return actor;},async getUser(){return{disabled:false};}};
const controlProfile={...profile,authUid:actor.uid,name:'Sistemas puente ficticio'};
const op=()=> 'fixture:bridge-'+randomUUID();
function envFor(db,uid=actor.uid){return spaiCopySession({...auth,async verifyIdToken(t){await auth.verifyIdToken(t);return{uid};}},async key=>(await db.doc('usuarios/'+key).get()).data());}
async function serviceFor(db,run,scenario,{coordinationOptions,authenticatedUid,...extra}={}){return createService(envFor(db,authenticatedUid),{run,scenario,coordinationFactory:persistentCoordination(db,coordinationOptions),...extra});}
async function command(s,id,action,extra={}){const d=await s.call('fixture-token','GET','/jobs/'+id+'/detail');return s.call('fixture-token','POST','/jobs/'+id+'/'+action,{operationId:op(),version:d.version,hash:d.manifestHash,reason:'Prueba de coordinación aislada',confirmed:true,...extra});}

// Genuine new OS process reopens the same SQLite and Firestore control; no HTTP port.
if(process.env.COPY_BRIDGE_CHILD){
  const spec=JSON.parse(process.env.COPY_BRIDGE_CHILD),app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'child');
  const db=getFirestore(app,spec.db),s=await serviceFor(db,spec.run,spec.scenario);
  try{const before=await s.call('fixture-token','GET','/jobs/'+spec.id+'/detail');
    const response=await command(s,spec.id,'verify');process.send({pid:process.pid,before:before.manifestHash,response});}
  catch(e){process.send({error:e.stack});process.exitCode=1;}finally{s.close();await deleteApp(app);process.disconnect();}
}else{
  const parent=resolve(root,'.local/copy-bridge');await mkdir(parent,{recursive:true});const folder=await mkdtemp(join(parent,'run-'));
  const cases=[],traces=[];let fatal;
  const selected=process.env.COPY_BRIDGE_CASES?new Set(process.env.COPY_BRIDGE_CASES.split(',')):null;
  const test=async(id,fn)=>{if(selected&&!selected.has(id))return;try{cases.push({id,status:'PASS_LOCAL',observed:await fn()});}catch(e){cases.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(cases.at(-1)));};
  try{await withFirestoreLab(folder,async emulator=>{
    process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+emulator.ports.origin;process.env.SPAI_LOCAL_MODE='true';
    const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'bridge');let n=0;const active=[];
    async function fixture({program='ADM',...extra}={}){
      const name='c05-bridge-'+(++n),db=getFirestore(app,name),run='fixture-bridge-'+randomUUID(),scenario='fixture-own';
      initializeControl(run,scenario);const s=await serviceFor(db,run,scenario,extra);active.push(s);
      const at=new Date(Date.now()-86400000).toISOString(),archive={schemaVersion:1,assignmentId:'assignment-bridge',originalPath:'asignaciones/assignment-bridge',generation:'generation-original',revision:1,state:'RECOVERABLE',deletedAt:at,
        snapshot:{cycle:'27-1',program,status:'EN_REVISION',revision:1,moodleId:'BRIDGE-001'},deletedByUid:actor.uid,deletedByName:'Sistemas fixture',deletedReason:'Fixture aislado'};
      await db.doc('usuarios/'+actor.uid).set(controlProfile);await db.doc('recuperacion_asignaciones/archive-bridge').set(archive);
      const initial=await s.coordination.coordinator.inventory(actor),p=initial.copies[0];
      const marker={schema:1,kind:'RESTORE_DERIVATIVE',generation:'derivative-g1',storageGeneration:'storage-g1',contentHash:C.hash('fictitious-derivative'),locationId:C.hash('marker-location'),mode:'SIMULATED_MARKER',available:true,verified:true,parentCopyId:p.copyId,parentBindingHash:p.bindingHash};
      s.lab.store.transaction(st=>{st.integration.derivedMarkers={derived:marker};});
      await s.coordination.coordinator.registerDerived(actor,{copyId:'derived',parentCopyId:p.copyId,expectedParentHash:p.bindingHash});
      return {name,db,s,run,scenario,parent:p,archive,marker};
    }
    async function prepare(f){
      const catalog=await f.s.call('fixture-token','GET','/catalog');assert.equal(catalog.find(c=>c.id==='derived').selectable,true);
      const plan=await f.s.call('fixture-token','POST','/prepare',{operationId:op(),copyIds:['derived']});
      assert.equal(plan.copies[0].sourceGeneration,'derivative-g1');
      return f.s.call('fixture-token','POST','/authorize',{operationId:op(),planId:plan.id,hash:plan.hash,reason:'Autorización explícita de copia ficticia',confirmed:true});
    }
    try{
      await test('BRIDGE-01',async()=>{
        const f=await fixture(),j=await prepare(f);assert.equal(j.plan.targets[0].sourceBinding.generation,'derivative-g1');
        const mirror=(await f.db.doc('r04_copy_jobs/'+j.id).get()).data();assert.equal(mirror.manifestHash,j.manifestHash);
        const original=JSON.stringify(f.archive);const executed=await command(f.s,j.id,'execute');assert.equal(executed.state,'REQUIERE_CONCILIACION');
        assert.equal((await f.db.doc('r04_copy_jobs/'+j.id).get()).data().state,'UNCERTAIN');f.s.close();active.splice(active.indexOf(f.s),1);
        const result=await new Promise((ok,no)=>{let message;const child=fork(new URL(import.meta.url),[],{windowsHide:true,stdio:['ignore','pipe','pipe','ipc'],env:{...process.env,COPY_BRIDGE_CHILD:JSON.stringify({db:f.name,run:f.run,scenario:f.scenario,id:j.id})}});
          let err='';child.stderr.on('data',s=>err+=s);child.on('message',m=>message=m);child.on('error',no);child.on('exit',code=>code===0?ok(message):no(Error(message?.error||err)));});
        assert.notEqual(result.pid,process.pid);assert.equal(result.before,j.manifestHash);assert.equal(result.response.state,'COMPLETADO_VERIFICADO_SIMULADO');
        const reopened=await serviceFor(f.db,f.run,f.scenario);active.push(reopened);
        const detail=await reopened.call('fixture-token','GET','/jobs/'+j.id+'/detail');assert.equal(detail.coordination.state,'COMPLETED_SIMULATED');
        const target=Object.values(reopened.lab.store.read().jobs[j.id].steps)[0];assert.equal(reopened.lab.store.object(target.key).effects,1);
        assert.equal(JSON.stringify((await f.db.doc('recuperacion_asignaciones/archive-bridge').get()).data()),original);
        assert.equal(Object.keys(reopened.lab.store.read().jobs).length,1);
        return {jobId:j.id,manifestHash:j.manifestHash,parentPid:process.pid,restartedPid:result.pid,effects:1,sameArchive:true};
      });
      await test('BRIDGE-02',async()=>{
        const f=await fixture(),ticket=await f.db.runTransaction(tx=>C.beginRead(tx,f.db,f.parent.copyId,actor.uid)),j=await prepare(f);
        await assert.rejects(command(f.s,j.id,'execute'),/COPY_READERS_NOT_DRAINED/);
        const step=Object.values(f.s.lab.store.read().jobs[j.id].steps)[0];assert.equal(f.s.lab.store.object(step.key).effects,0);
        await assert.rejects(command(f.s,j.id,'cancel-reader',{ticketId:ticket.ticketId,reason:''}),/EXPLICIT_CONFIRMATION/);
        await command(f.s,j.id,'cancel-reader',{ticketId:ticket.ticketId});
        await assert.rejects(f.db.runTransaction(tx=>C.finishRead(tx,f.db,ticket)),/COPY_ACCESS_CLOSED|COPY_READ_INVALIDATED/);
        await command(f.s,j.id,'resume');await command(f.s,j.id,'verify');
        await assert.rejects(f.db.runTransaction(tx=>C.finishRead(tx,f.db,ticket)),/COPY_READ_INVALIDATED/);
        assert.equal((await f.db.doc('r04_copy_readers/'+ticket.ticketId).get()).data().state,'CANCELLED');
        return 'Lectura interrumpida bloquea; cancelación expresa registrada; entrega tardía rechazada incluso tras liberar la reserva. Mismo trabajo termina sólo mediante comprobantes.';
      });
      await test('BRIDGE-03',async()=>{
        const f=await fixture(),ticket=await f.db.runTransaction(tx=>C.beginRead(tx,f.db,f.parent.copyId,actor.uid)),j=await prepare(f);
        // Controlled fixture clock boundary: expired delivery permit, NOT an expired job.
        await f.db.doc('r04_copy_readers/'+ticket.ticketId).update({openedAt:Date.now()-16000,expiresAt:Date.now()-1000});
        await command(f.s,j.id,'execute');assert.equal((await f.db.doc('r04_copy_readers/'+ticket.ticketId).get()).data().state,'EXPIRED');
        await assert.rejects(f.db.runTransaction(tx=>C.finishRead(tx,f.db,ticket)),/COPY_ACCESS_CLOSED|COPY_READ_INVALIDATED/);
        assert.equal((await f.db.doc('r04_copy_jobs/'+j.id).get()).data().state,'UNCERTAIN');
        return 'Vence sólo el permiso breve; el resultado de ejecución permanece incierto y la reserva sigue cerrada.';
      });
      await test('BRIDGE-04',async()=>{
        const f=await fixture(),j=await prepare(f);
        await f.db.doc('recuperacion_asignaciones/archive-bridge').update({state:'RESTORED',revision:2});
        await assert.rejects(command(f.s,j.id,'execute'),/COPY_PARENT_CHANGED/);
        const st=Object.values(f.s.lab.store.read().jobs[j.id].steps)[0];assert.equal(f.s.lab.store.object(st.key).effects,0);
        const g=await fixture(),k=await prepare(g);
        g.s.lab.store.transaction(s=>{s.integration.derivedMarkers.derived.storageGeneration='changed-generation';});
        await assert.rejects(command(g.s,k.id,'execute'),/COPY_DERIVED_UNVERIFIED/);
        assert.equal(g.s.lab.store.object(Object.values(g.s.lab.store.read().jobs[k.id].steps)[0].key).effects,0);
        return 'Restauración del origen y cambio de generación derivada impiden despacho; no se sustituye el manifiesto.';
      });
      await test('BRIDGE-05',async()=>{
        const f=await fixture(),j=await prepare(f),d=(await f.db.doc('r04_copy_catalog/derived').get()).data();
        const nested={...f.marker,parentCopyId:'derived',parentBindingHash:d.bindingHash,kind:'TEMPORARY',locationId:C.hash('nested')};
        f.s.lab.store.transaction(s=>{s.integration.derivedMarkers.nested=nested;});
        await f.s.coordination.coordinator.registerDerived(actor,{copyId:'nested',parentCopyId:'derived',expectedParentHash:d.bindingHash});
        await assert.rejects(command(f.s,j.id,'execute'),/COPY_DERIVED_FAMILY_CHANGED/);
        const g=await fixture(),k=await prepare(g);await g.s.coordination.before(actor,k.id,'reserved');
        g.s.lab.store.transaction(s=>{s.integration.derivedMarkers.sibling={...g.marker,locationId:C.hash('sibling')};});
        await assert.rejects(g.s.coordination.coordinator.registerDerived(actor,{copyId:'sibling',parentCopyId:g.parent.copyId,expectedParentHash:g.parent.bindingHash}),/COPY_ACCESS_CLOSED/);
        await assert.rejects(g.db.runTransaction(tx=>C.archiveMutation(tx,g.db,'archive-bridge',{...g.archive,state:'RESTORED',revision:2})),/COPY_ACCESS_CLOSED/);
        return 'Nueva derivada invalida plan previo; reserva cierra ancestros y bloquea otra derivada y la mutación de restauración.';
      });
      await test('BRIDGE-06',async()=>{
        const f=await fixture(),j=await prepare(f);await f.db.doc('usuarios/'+actor.uid).update({status:'Inactivo'});
        await assert.rejects(command(f.s,j.id,'execute'),/SYSTEMS_REQUIRED/);
        await f.db.doc('usuarios/'+actor.uid).set(controlProfile);
        f.s.lab.store.transaction(s=>{s.jobs[j.id].plan.targets[0].sourceBinding.generation='forged';});
        await assert.rejects(command(f.s,j.id,'execute'),/COPY_MANIFEST_CHANGED/);
        assert.equal(f.s.lab.store.object(Object.values(f.s.lab.store.read().jobs[j.id].steps)[0].key).effects,0);
        return 'Permiso vigente y huella del plan real requeridos; el cliente no puede vincular otro manifiesto.';
      });
      await test('BRIDGE-07',async()=>{
        const f=await fixture({checkpoint:async name=>{if(name==='effect')throw Error('RESPONSE_LOST_FIXTURE');}}),j=await prepare(f);
        await assert.rejects(command(f.s,j.id,'execute'),/RESPONSE_LOST_FIXTURE/);
        const second=await serviceFor(f.db,f.run,f.scenario);active.push(second);
        await assert.rejects(command(second,j.id,'resume'),/VERIFY_ONLY_NO_REDISPATCH/);
        await command(second,j.id,'verify');
        const original=second.lab.store.read().jobs[j.id];assert.equal(second.lab.store.object(Object.values(original.steps)[0].key).effects,1);
        const g=await fixture(),k=await prepare(g),other=await serviceFor(g.db,g.run,g.scenario);active.push(other);
        const racing=await Promise.allSettled([command(g.s,k.id,'execute'),command(other,k.id,'execute')]);
        assert.ok(racing.some(r=>r.status==='fulfilled'));const after=g.s.lab.store.read().jobs[k.id];assert.equal(g.s.lab.store.object(Object.values(after.steps)[0].key).effects,1);
        return {lostResponseEffect:1,concurrent:racing.map(r=>r.status==='fulfilled'?r.value.state:r.reason.message),duplicateEffects:false};
      });
      await test('BRIDGE-08',async()=>{
        const f=await fixture(),p=f.parent,protectedMarker={...f.marker,kind:'PROTECTED_CHECKPOINT',locationId:C.hash('protected')};
        f.s.lab.store.transaction(s=>s.integration.derivedMarkers.protected=protectedMarker);
        await f.s.coordination.coordinator.registerDerived(actor,{copyId:'protected',parentCopyId:p.copyId,expectedParentHash:p.bindingHash});
        const cs=await f.s.call('fixture-token','GET','/catalog');assert.equal(cs.find(c=>c.id==='protected').selectable,false);
        await assert.rejects(f.s.call('fixture-token','POST','/prepare',{operationId:op(),copyIds:['protected']}),/COPY_NOT_AVAILABLE/);
        const protectedParent=(await f.s.coordination.coordinator.inventory(actor)).copies.find(c=>c.copyId==='protected');
        f.s.lab.store.transaction(s=>s.integration.derivedMarkers.protectedChild={...f.marker,kind:'TEMPORARY',locationId:C.hash('protected-child'),parentCopyId:protectedParent.copyId,parentBindingHash:protectedParent.bindingHash});
        await f.s.coordination.coordinator.registerDerived(actor,{copyId:'protectedChild',parentCopyId:protectedParent.copyId,expectedParentHash:protectedParent.bindingHash});
        const afterChild=await f.s.call('fixture-token','GET','/catalog');assert.equal(afterChild.find(c=>c.id==='protectedChild').selectable,false);
        await assert.rejects(f.s.call('fixture-token','POST','/prepare',{operationId:op(),copyIds:['protectedChild']}),/COPY_NOT_AVAILABLE/);
        f.s.lab.store.transaction(s=>s.integration.derivedMarkers.extra={...f.marker,unclassifiedContent:'must not enter administrative census'});
        await assert.rejects(f.s.coordination.coordinator.registerDerived(actor,{copyId:'extra',parentCopyId:p.copyId,expectedParentHash:p.bindingHash}),/COPY_DERIVED_UNVERIFIED/);
        assert.equal((await f.db.doc('r04_copy_derivatives/extra').get()).exists,false);
        for(const col of records.COLLECTIONS)for(const r of (await f.db.collection(col).get()).docs)assert.ok(records.supported(col,r.id,r.data()),r.ref.path);
        await f.db.doc('r04_copy_derivatives/unknown').set({...protectedMarker,kind:'UNKNOWN'});
        await assert.rejects(f.s.call('fixture-token','GET','/catalog'),/COPY_DERIVED_UNVERIFIED/);
        return 'Checkpoint y derivada descendiente excluidos; metadatos tipados conservables en C05; derivada desconocida bloquea censo en vez de omitirse.';
      });
      await test('BRIDGE-09',async()=>{
        const db=getFirestore(app);await db.doc('usuarios/'+actor.uid).set(controlProfile);
        await db.doc('r04_copy_derivatives/fixture').set({fixture:true});
        const host='http://127.0.0.1:'+emulator.ports.origin,project='demo-spai-r04-c05-plan-source';
        const rules=await readFile(resolve(root,'firestore.rules'),'utf8');
        const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url'),now=Math.floor(Date.now()/1000);
        const token=enc({alg:'none',typ:'JWT'})+'.'+enc({iss:'https://securetoken.google.com/'+project,aud:project,sub:actor.uid,user_id:actor.uid,iat:now,exp:now+3600,auth_time:now,firebase:{sign_in_provider:'custom'}})+'.';
        const request=async(path,method='GET')=>{const r0=await fetch(host+'/emulator/v1/projects/'+project+':securityRules',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});assert.equal(r0.status,200);
          const r=await fetch(host+'/v1/projects/'+project+'/databases/(default)/documents/'+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(method==='PATCH'?{body:JSON.stringify({fields:fields({verified:true})})}:{})});
          const value={response:{status:r.status,body:await r.json()},coverage:await fetch(host+'/emulator/v1/projects/'+project+':ruleCoverage').then(r=>r.json())};traces.push({path,method,...value});return value;};
        assert.equal((await request('usuarios/'+actor.uid)).response.status,200);
        for(const method of ['GET','PATCH']){const r=await request('r04_copy_derivatives/fixture',method);const result=classify({expected:'deny',operation:method==='GET'?'get':'update',...r,positive:{status:'PASS'}});assert.equal(result.status,'PASS',JSON.stringify(result));}
        return 'Rules: Sistemas autenticado no lee ni modifica directamente derivadas; control positivo y trazas, no sólo 403.';
      });
      await test('BRIDGE-10',async()=>{
        // Fixture preparation, not a repeated retirement acceptance: a NEW artifact
        // and empty destination demonstrate the ancestor bytes of a derived copy.
        const custody=join(folder,'ancestor-custody');await mkdir(custody);
        const f=await fixture({coordinationOptions:{custodyRoot:custody}});
        const source=emulator.retirementSource('c05-retire-bridge-artifact'),destination=emulator.target('c05-bridge-artifact-target').destination;
        const rows=scenario(source.read.namespace).map(r=>r.path.startsWith('recuperacion_asignaciones/')?{...r,fields:{...r.fields,...fields({deletedAt:new Date(Date.now()-86400000).toISOString()})}}:r);
        await source.fixtures.write(rows);
        const bundle=await preparePlan({source:source.read,destination,principal,input,outputRoot:folder,gitSha:'347097660b6d31d71a7c18807930e679a23751ad'});
        assert.equal(bundle.manifest.state,'VERIFICADO_ENSAYO_LOCAL');
        const m=bundle.manifest,planSha=fingerprint(m),location=join(custody,planSha);await mkdir(location);
        for(const file of ['manifiesto.json','copia.json'])await copyFile(join(bundle.folder,file),join(location,file));
        const jobId='retired-ancestor-fixture',meta={id:input.cycleId,code:input.cycleCode,jobId,planSha,copySha:m.artifact.sha256,retiredAt:new Date(Date.now()-86400000).toISOString()};
        await Promise.all([f.db.doc('ciclos_retirados/id_'+meta.id).set(meta),f.db.doc('ciclos_retirados/code_'+meta.code).set(meta),
          f.db.doc('r04_control/c05-laboratory-job-'+jobId).set({jobId,status:'COMPLETADO',cycle:m.cycle,planId:m.planId,planSha,copySha:m.artifact.sha256,total:2,cursor:3,finishedAt:meta.retiredAt}),
          ...rows.filter(r=>r.path.startsWith('recuperacion_asignaciones/')).map(r=>f.db.doc(r.path).set(interpret(r.fields)))]);
        const census=await f.s.coordination.coordinator.inventory(actor),parent=census.copies.find(c=>c.kind==='CYCLE_PACKAGE');
        const marker={...f.marker,parentCopyId:parent.copyId,parentBindingHash:parent.bindingHash};
        f.s.lab.store.transaction(s=>s.integration.derivedMarkers.packageChild=marker);
        await f.s.coordination.coordinator.registerDerived(actor,{copyId:'packageChild',parentCopyId:parent.copyId,expectedParentHash:parent.bindingHash});
        const plan=await f.s.call('fixture-token','POST','/prepare',{operationId:op(),copyIds:['packageChild']});
        const j=await f.s.call('fixture-token','POST','/authorize',{operationId:op(),planId:plan.id,hash:plan.hash,reason:'Derivada de archivo ficticio',confirmed:true});
        await f.s.coordination.before(actor,j.id,'reserved');
        await f.s.coordination.before(actor,j.id,'claimed'); // Positive: same verified ancestor accepted.
        const file=join(location,'copia.json');await writeFile(file,(await readFile(file,'utf8'))+'\nTAMPER_FIXTURE');
        await assert.rejects(command(f.s,j.id,'execute'),/COPIA_INVALIDA|COPIA_NO_INTEGRA/);
        assert.equal(f.s.lab.store.object(Object.values(f.s.lab.store.read().jobs[j.id].steps)[0].key).effects,0);
        return {ancestor:parent.copyId,derived:'packageChild',verifiedOriginal:planSha,tamperedFixtureRejected:true,effects:0};
      });
      await test('BRIDGE-11',async()=>{
        let interrupt=true;
        const f=await fixture({checkpoint:async name=>{if(name==='claimed'&&interrupt){interrupt=false;f.s.lab.store.transaction(s=>s.fixture.now=new Date(Date.parse(s.fixture.now)+20000).toISOString());}}}),j=await prepare(f);
        await assert.rejects(command(f.s,j.id,'execute'),/CERCA_OBSOLETA/);
        assert.equal(f.s.lab.store.object(Object.values(f.s.lab.store.read().jobs[j.id].steps)[0].key).effects,0);
        await command(f.s,j.id,'resume');await command(f.s,j.id,'verify');
        assert.equal(f.s.lab.store.object(Object.values(f.s.lab.store.read().jobs[j.id].steps)[0].key).effects,1);
        return 'La reserva integrada de 15 segundos sigue venciendo y rechaza al ejecutor obsoleto; reanudación explícita conserva el trabajo y un solo efecto.';
      });
      await test('BRIDGE-12',async()=>{
        const f=await fixture(),ticket=await f.db.runTransaction(tx=>C.beginRead(tx,f.db,f.parent.copyId,actor.uid)),j=await prepare(f);
        await assert.rejects(command(f.s,j.id,'execute'),/COPY_READERS_NOT_DRAINED/);
        const uid='systems-bridge-second';await f.db.doc('usuarios/'+uid).set({...controlProfile,authUid:uid,name:'Sistemas segundo ficticio'});
        const second=await serviceFor(f.db,f.run,f.scenario,{authenticatedUid:uid});active.push(second);
        await command(second,j.id,'cancel-reader',{ticketId:ticket.ticketId});await command(second,j.id,'reauthorize');
        await command(second,j.id,'resume');await command(second,j.id,'verify');
        const result=second.lab.store.read().jobs[j.id];assert.equal(result.actor.id,actor.uid);
        const step=Object.values(result.steps)[0];assert.equal(step.result.verifiedBy,uid);
        assert.equal(result.planHash,j.manifestHash);assert.equal(second.lab.store.object(step.key).effects,1);
        return 'Otro Sistemas vigente reautoriza y continúa; conserva actor original, manifiesto e identidad, y registra al ejecutor real.';
      });
      await test('BRIDGE-13',async()=>{
        const f=await fixture({program:'SALUD'}),j=await prepare(f);await command(f.s,j.id,'execute');await command(f.s,j.id,'verify');
        assert.equal(f.s.lab.store.read().jobs[j.id].state,'COMPLETADO_VERIFICADO_SIMULADO');
        await f.db.doc('usuarios/'+actor.uid).update({baseRole:'CUSTOM',scope:{programs:['*']},permissions:{bitacora:'EDIT'}});
        await assert.rejects(f.s.call('fixture-token','GET','/catalog'),/SYSTEMS_REQUIRED/);
        return 'El censo usa el ámbito institucional vigente de R01, no ADM/DER fijos; EDIT o ámbito global sin rol autorizado no conceden control de copias.';
      });
    }finally{for(const s of active)s.close();await deleteApp(app);}
  },{realRules:true});}catch(e){fatal=e.stack;}
  const files={};for(const tree of ['functions','tools/e2-r04/copy-coordination','tools/e2-r04/rat04-03-integration','tools/e2-r04/rat04-03-persistence','src/app/features/audit/pages','src/app/core/data']){
    async function scan(p){for(const e of await readdir(p,{withFileTypes:true})){const q=join(p,e.name);if(e.isDirectory())await scan(q);else files[relative(root,q).replaceAll('\\','/')]=createHash('sha256').update(await readFile(q)).digest('hex');}}await scan(resolve(root,tree));}
  for(const f of ['firestore.rules','tools/e2-r04/unified/serve-working.mjs','tools/e2-r04/unified/copy-session.mjs','tools/e2-r04/rat04-03-evaluator/evaluator.mjs','tools/e2-r04/rat04-03-memory/memory-lab.mjs','tools/e2-r04/rat04-03-ui/environment.mjs'])files[f]=createHash('sha256').update(await readFile(resolve(root,f))).digest('hex');
  const result={baseSha:'347097660b6d31d71a7c18807930e679a23751ad',uncommittedSnapshot:true,fingerprint:C.hash(files),files,cases,fatal:fatal??null,passed:cases.filter(c=>c.status==='PASS_LOCAL').length,failed:cases.filter(c=>c.status==='FAIL').length,
    limits:['Sin demo ni datos 4225','Identidad de integración usa autenticación fixture; Rules sí usa JWT de emulador','Derivadas: marcadores persistentes ficticios, no inventario físico institucional','No borrado real ni BFCache']};
  await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));await writeFile(join(folder,'rules-traces.json'),JSON.stringify(traces,null,2));
  console.log(JSON.stringify({folder,passed:result.passed,failed:result.failed,fatal}));process.exitCode=result.failed||fatal?1:0;
}
