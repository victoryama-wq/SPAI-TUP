// New DCOPY-35/47 coverage only. Owned emulators, synthetic data, marker executor.
// No demo socket, deletion adapter, deployment, credentials or external provider.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {profile,fields,scenario,input,principal} from '../c05-plan/fixtures.mjs';
import {preparePlan} from '../c05-plan/plan.mjs';
import {fingerprint,interpret} from '../c05-plan/wire.mjs';
import {createService,initializeControl} from '../rat04-03-integration/service.mjs';
import {persistentCoordination} from '../copy-coordination/persistent-bridge.mjs';
import {spaiCopySession} from '../unified/copy-session.mjs';

const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const require=createRequire(resolve(root,'functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app');
const {getFirestore}=installed('firebase-admin/firestore');
const C=require('./r04/copy-coordination');
const {createCycleService}=require('./cycles/service');
const actor={uid:'systems-closure-fixture'};
const auth={async verifyIdToken(t){assert.equal(t,'fixture-token');return actor;},async getUser(){return{disabled:false};}};
const op=()=> 'fixture:closure-'+randomUUID();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const parent=resolve(root,'.local/copy-closure');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'run-'));
const cases=[];let fatal=null,fixtureIdentity=null;
async function command(s,id,action) {
  const d=await s.call('fixture-token','GET','/jobs/'+id+'/detail');
  return s.call('fixture-token','POST','/jobs/'+id+'/'+action,{
    operationId:op(),version:d.version,hash:d.manifestHash,
    reason:'Comprobación aislada de remanentes y ciclos',confirmed:true});
}
const test=async(id,fn)=>{try{cases.push({id,status:'PASS_LOCAL',observed:await fn()});}
  catch(e){cases.push({id,status:'FAIL',error:e.stack});}
  console.log(JSON.stringify(cases.at(-1)));};
async function collection(db,name) {
  return (await db.collection(name).get()).docs.map(d=>({id:d.id,data:d.data()})).sort((a,b)=>a.id.localeCompare(b.id));
}
try {
  await withFirestoreLab(folder,async emulator=>{
    process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+emulator.ports.origin;
    process.env.SPAI_LOCAL_MODE='true';
    const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'closure');
    const db=getFirestore(app,'c05-copy-closure');
    const run='fixture-closure-'+randomUUID(),sc='fixture-own';
    initializeControl(run,sc);
    const custody=join(folder,'simulated-custody');await mkdir(custody);
    let s;
    try {
      await db.doc('usuarios/'+actor.uid).set({...profile,authUid:actor.uid,name:'Sistemas cierre ficticio'});
      const source=emulator.retirementSource('c05-retire-closure-source');
      const destination=emulator.target('c05-closure-empty-target').destination;
      const yesterday=new Date(Date.now()-86400000).toISOString();
      const rows=scenario(source.read.namespace).map(r=>r.path.startsWith('recuperacion_asignaciones/')
        ?{...r,fields:{...r.fields,...fields({deletedAt:yesterday})}}:r);
      await source.fixtures.write(rows);
      const bundle=await preparePlan({source:source.read,destination,principal,input,outputRoot:folder,
        gitSha:'347097660b6d31d71a7c18807930e679a23751ad'});
      assert.equal(bundle.manifest.state,'VERIFICADO_ENSAYO_LOCAL');
      const m=bundle.manifest,planSha=fingerprint(m),location=join(custody,planSha);await mkdir(location);
      for(const file of ['manifiesto.json','copia.json'])await copyFile(join(bundle.folder,file),join(location,file));
      const file=join(location,'copia.json'),fileBefore=hash(await readFile(file));
      const retiredJob='closure-retired-fixture';
      const meta={id:input.cycleId,code:input.cycleCode,jobId:retiredJob,planSha,
        copySha:m.artifact.sha256,retiredAt:yesterday};
      await Promise.all([
        db.doc('ciclos_retirados/id_'+meta.id).set(meta),
        db.doc('ciclos_retirados/code_'+meta.code).set(meta),
        db.doc('r04_control/c05-laboratory-job-'+retiredJob).set({
          jobId:retiredJob,status:'COMPLETADO',cycle:m.cycle,planId:m.planId,planSha,
          copySha:m.artifact.sha256,total:2,cursor:3,finishedAt:yesterday}),
        ...rows.filter(r=>r.path.startsWith('recuperacion_asignaciones/'))
          .map(r=>db.doc(r.path).set(interpret(r.fields))),
        db.doc('ciclos/last').set({id:'last',code:'27-1',status:'Cerrado',revision:1}),
        db.doc('ciclos/current').set({id:'current',code:'27-2',status:'Captura',revision:1}),
        db.doc('ciclo_control/operativo').set({state:'READY',cycleId:'current',code:'27-2'}),
        db.doc('grupos/current').set({cycleCode:'27-2',fullGroup:'27-2 ADM 11 01',programAbbreviation:'ADM'})
      ]);
      s=await createService(spaiCopySession(auth,async uid=>(await db.doc('usuarios/'+uid).get()).data()),{
        run,scenario:sc,coordinationFactory:persistentCoordination(db,{custodyRoot:custody})});
      const census=await s.coordination.coordinator.inventory(actor);
      const p=census.copies.find(c=>c.kind==='CYCLE_PACKAGE');assert.ok(p);
      for(const id of ['version-one','preserved-derivative']) {
        const marker={schema:1,kind:'RESTORE_DERIVATIVE',generation:id+'-g1',storageGeneration:id+'-physical-v1',
          contentHash:C.hash('fictional-'+id),locationId:C.hash('location-'+id),mode:'SIMULATED_MARKER',
          available:true,verified:true,parentCopyId:p.copyId,parentBindingHash:p.bindingHash};
        s.lab.store.transaction(state=>{state.integration.derivedMarkers??={};state.integration.derivedMarkers[id]=marker;});
        await s.coordination.coordinator.registerDerived(actor,{copyId:id,parentCopyId:p.copyId,expectedParentHash:p.bindingHash});
      }
      const cycles=createCycleService(db);
      const cycleRequest=()=>({operationId:'fixture-'+randomUUID(),action:'create',payload:{code:'27-3',label:'Tercer ciclo ficticio'}});
      const academicsBefore={cycles:await collection(db,'ciclos'),groups:await collection(db,'grupos'),
        retired:await collection(db,'ciclos_retirados'),archives:await collection(db,'recuperacion_asignaciones')};
      await assert.rejects(cycles.execute(actor,cycleRequest()),/Ya existe un ciclo operativo/);
      let jobId,manifestHash,intermediate,final;
      await test('CLOSE-35-PARTIAL',async()=>{
        await s.call('fixture-token','GET','/catalog');
        const plan=await s.call('fixture-token','POST','/prepare',{operationId:op(),copyIds:[p.copyId,'version-one']});
        assert.ok(plan.preserved.some(x=>x.startsWith('preserved-derivative')));
        const j=await s.call('fixture-token','POST','/authorize',{operationId:op(),planId:plan.id,hash:plan.hash,
          reason:'Paquete P y versión V1 expresamente seleccionados; individuales conservados',confirmed:true});
        jobId=j.id;manifestHash=j.manifestHash;
        fixtureIdentity={jobId,manifestHash,planId:plan.id,sourceCopyId:p.copyId,retiredCycle:'26-3',selected:[p.copyId,'version-one'],
          preserved:plan.preserved,simulatedCustody:location};
        // Existing executor deliberately requires verification before another effect.
        // Observe the partial state rather than masking it as a completed request.
        let executionError=null;
        try{await command(s,jobId,'execute');}catch(e){executionError=e.message;assert.match(e.message,/VERIFICAR_SIN_REDESPACHAR/);}
        await command(s,jobId,'verify');
        intermediate=await s.call('fixture-token','GET','/jobs/'+jobId+'/detail');
        const summary=(await s.call('fixture-token','GET','/jobs')).find(x=>x.jobId===jobId);
        assert.equal(summary.progress,1);assert.equal(summary.total,2);
        assert.notEqual(summary.state,'COMPLETADO_VERIFICADO_SIMULADO');assert.ok(!intermediate.receipt);
        const pending=Object.values(intermediate.steps).find(x=>x.state==='PENDIENTE');assert.ok(pending);
        assert.equal(s.lab.store.object(pending.key).present,1);assert.equal(s.lab.store.object(pending.key).effects,0);
        const mirror=(await db.doc('r04_copy_jobs/'+jobId).get()).data();
        assert.notEqual(mirror.state,'COMPLETED_SIMULATED');
        await writeFile(join(folder,'intermediate.json'),JSON.stringify({summary,detail:intermediate,executionError},null,2));
        return{jobId,manifestHash,selected:2,verified:1,pendingCopy:pending.copyId,noFinalReceipt:true,executionError};
      });
      await test('CLOSE-35-FINAL',async()=>{
        assert.ok(jobId,'Preparation must have succeeded');
        await command(s,jobId,'resume');await command(s,jobId,'verify');
        final=await s.call('fixture-token','GET','/jobs/'+jobId+'/detail');
        assert.equal(final.manifestHash,manifestHash);assert.equal(final.state,'COMPLETADO_VERIFICADO_SIMULADO');
        assert.equal(final.receipt.label,'SIMULADA');assert.equal(final.receipt.realDestructionCertificate,false);
        assert.equal(final.receipt.destructionOfAllContent,false);
        assert.ok(final.receipt.otherKnownCopyIds.includes('preserved-derivative'));
        assert.ok(final.receipt.preservedCopyIds.length>=2);
        for(const step of Object.values(final.steps))assert.equal(s.lab.store.object(step.key).effects,1);
        for(const id of [...final.receipt.preservedCopyIds,'preserved-derivative']) {
          const c=s.lab.store.read().fixture.inventory.pages.flatMap(p=>p.copies).find(c=>c.copyId===id);assert.ok(c);
          const o=s.lab.store.object(c.namespace+'|'+c.locationId+'|'+c.storageGeneration);
          assert.equal(o.present,1);assert.equal(o.effects,0);
        }
        assert.equal(hash(await readFile(file)),fileBefore);
        assert.deepEqual(await collection(db,'recuperacion_asignaciones'),academicsBefore.archives);
        await writeFile(join(folder,'final.json'),JSON.stringify(final,null,2));
        return{jobId,manifestHash,verified:2,selected:2,preserved:final.receipt.preservedCopyIds,
          otherKnown:final.receipt.otherKnownCopyIds,realCertificate:false,originalArchiveUnchanged:true};
      });
      await test('CLOSE-47-CYCLES',async()=>{
        assert.equal(final?.state,'COMPLETADO_VERIFICADO_SIMULADO');
        for(const [key,col] of [['cycles','ciclos'],['groups','grupos'],['retired','ciclos_retirados']])
          assert.deepEqual(await collection(db,col),academicsBefore[key]);
        const after=await collection(db,'ciclos');assert.deepEqual(after.map(x=>x.data.code).sort(),['27-1','27-2']);
        await assert.rejects(cycles.execute(actor,cycleRequest()),/Ya existe un ciclo operativo/);
        assert.equal((await db.collection('operaciones_ciclo').get()).size,0);
        // Separate post-close guard variant: exactly two closed cycles still occupy two places.
        await db.doc('ciclos/current').update({status:'Cerrado',revision:2});
        await assert.rejects(cycles.execute(actor,cycleRequest()),/LIMITE_CICLOS/);
        assert.equal((await db.collection('ciclos').get()).size,2);
        assert.equal((await db.doc('ciclos/z-anterior').get()).exists,false);
        const control=getFirestore(app,'c05-copy-closure-positive');
        await control.doc('usuarios/'+actor.uid).set({...profile,authUid:actor.uid,name:'Sistemas control positivo'});
        await control.doc('ciclos/last').set({id:'last',code:'27-1',status:'Cerrado',revision:1});
        const allowed=await createCycleService(control).execute(actor,{operationId:'fixture-positive-cycle',action:'create',
          payload:{code:'27-2',label:'Preparación legítima aislada'}});
        assert.equal(allowed.status,'Preparacion');assert.equal((await control.collection('ciclos').get()).size,2);
        return{before:academicsBefore.cycles,afterSimulation:after,retiredCycleReactivated:false,
          thirdWithActive:'denied',thirdWithTwoHistories:'denied',positiveControl:allowed,
          uiLimit:'Server data/real create command; no claim of a new browser selector observation'};
      });
    }finally{s?.close();await deleteApp(app);}
  },{realRules:true});
}catch(e){fatal=e.stack;}
const audit=JSON.parse(await readFile(resolve(root,'docs/evidence/r04-visible-copy-20261111/evaluated-files.json'),'utf8'));
const provenance={baseSha:'347097660b6d31d71a7c18807930e679a23751ad',
  priorFingerprint:'40c9a0ce5897b27014bf02aceb4422a58e240e55e9ede0019fa4870bd90ea271',
  sourceEvidence:audit,testSha256:hash(await readFile(new URL(import.meta.url)))};
const result={...provenance,at:new Date().toISOString(),fixtureIdentity,cases,
  passed:cases.filter(c=>c.status==='PASS_LOCAL').length,failed:cases.filter(c=>c.status==='FAIL').length,fatal,
  limits:['Only synthetic records in owned emulators and persistent marker SQLite',
    'No demo 4225 contact; no permanent server; no real deletion',
    'Does not by itself complete the browser presentation portions of DCOPY-35/47',
    'No BFCache, R05, R06, custody or deployed infrastructure verification']};
await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({folder,passed:result.passed,failed:result.failed,fatal}));
process.exitCode=result.failed||fatal||cases.length!==3?1:0;
