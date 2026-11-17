// New coordination only: owned Firestore emulators, fresh fixtures, no demo listener.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile,readFile,copyFile,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
import {preparePlan} from '../c05-plan/plan.mjs';
import {inventory as cycleInventory} from '../c05-plan/inventory.mjs';
import {scenario,input,principal,profile,fields} from '../c05-plan/fixtures.mjs';
import {interpret,fingerprint} from '../c05-plan/wire.mjs';
import {classify} from '../../e2-r02/rules-diagnostic/classifier.mjs';
const require=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app');
const {getFirestore}=installed('firebase-admin/firestore');
const C=require('./r04/copy-coordination');
const {createR04Service,loadedRecoveryId}=require('./r04/service');
const {createRetiredCycleQuery}=require('./r04/retired-cycle-query');
const {loadRetiredArchive}=require('./r04/retired-cycle-artifact');
const {createCatalogOperations}=require('./cycles/catalog-operations');
const copyRecords=require('./r04/copy-records');
const BASE_SHA='347097660b6d31d71a7c18807930e679a23751ad';
const parent=resolve(root,'.local/copy-coordination');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'run-')),custody=join(folder,'custody');await mkdir(custody);
const cases=[],rulesTraces=[];let fatal=null;
const selected=process.env.COPY_CASES?new Set(process.env.COPY_CASES.split(',')):null;
const run=async(id,criteria,fn)=>{if(selected&&!selected.has(id))return;try{cases.push({id,criteria,status:'PASS_LOCAL',observed:await fn()});}catch(e){cases.push({id,criteria,status:'FAIL',error:e.stack});}console.log(JSON.stringify(cases.at(-1)));};
const systems={uid:'systems-fixture'},coord={uid:'coord-fixture'};
const profileFor=uid=>({...profile,authUid:uid,name:'Sistemas ficticio '+uid});
const day=86400000;let clock=Date.parse('2026-11-11T18:00:00.000Z');
function archive(n,{cycle='27-1',at=new Date(clock-day).toISOString()}={}){
  const id='archive-'+n,assignmentId='assignment-'+n,requestId='request-'+n;
  const snapshot={cycle,program:'ADM',group:cycle+' ADM 11 01',subjectId:'subject-'+n,subjectName:'Prueba copia '+n,
    teacherMoodleUser:'teacher-fixture',moodleId:'ID-'+n,status:'EN_REVISION',revision:7,pendingDeletionRequestId:requestId,sharedGroups:[],sharedPrograms:[]};
  return {id,data:{assignmentId,originalPath:'asignaciones/'+assignmentId,generation:requestId,requestId,snapshot,
    state:'RECOVERABLE',schemaVersion:1,revision:1,deletedAt:at,deletedByUid:systems.uid,deletedByName:'Sistemas ficticio',deletedReason:'Fixture aislado'}};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
async function sourceIdentity(){
  const files={};for(const tree of ['functions','tools/e2-r04/copy-coordination','tools/e2-r04/c05-plan']){
    async function scan(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())await scan(p);else if(e.isFile())files[relative(root,p).replaceAll('\\','/')]=createHash('sha256').update(await readFile(p)).digest('hex');}}
    await scan(resolve(root,tree));
  }
  files['firestore.rules']=createHash('sha256').update(await readFile(resolve(root,'firestore.rules'))).digest('hex');
  return {baseSha:BASE_SHA,notCommitted:true,candidateFingerprint:C.hash(files),files};
}
try{await withFirestoreLab(folder,async lab=>{
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;process.env.SPAI_LOCAL_MODE='true';
  const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'copy-coordination');
  const db=getFirestore(app),get=async p=>(await db.doc(p).get()).data(),put=(p,v)=>db.doc(p).set(v);
  const api=()=>C.createCopyCoordinator(db,{custodyRoot:custody,nowMillis:()=>clock});
  const service=extra=>createR04Service(db,{nowMillis:()=>clock,...extra});
  const seed=async f=>{await Promise.all([
    put('recuperacion_asignaciones/'+f.id,f.data),put('asignaturas/'+f.data.snapshot.subjectId,{status:'Activo'}),
    put('solicitudes_baja_r04/'+f.data.requestId,{status:'APROBADA',assignmentId:f.data.assignmentId,moodleId:f.data.snapshot.moodleId})]);return f;};
  const prepare=async(id,copyIds)=>api().prepare(systems,{jobId:id,manifestHash:C.hash(id),copyIds});
  const reserve=async(id,extra={})=>api().reserve(systems,{jobId:id,manifestHash:C.hash(id),confirmed:true,reason:'Prueba coordinada sin borrado',...extra});
  const restoreInput=async(f,op)=>{const d=await service().recoveryDetail(systems,{targetId:f.id});return{action:'r04.assignment.restore',targetId:f.id,operationId:op,
    expectedRevision:d.record.revision,expectedAssignmentRevision:d.record.snapshot.revision,reason:'Recuperación ficticia coordinada',
    payload:{confirmed:true,generation:d.record.generation,archiveHash:d.archiveHash,expectedCycleRevision:d.cycleRevision}};};
  try{
    assert.equal((await db.listCollections()).length,0);
    await Promise.all([put('usuarios/'+systems.uid,profileFor(systems.uid)),put('usuarios/'+coord.uid,{...profileFor(coord.uid),baseRole:'COORDINACION_ACADEMICA',scope:{programs:['ADM'],cycles:['27-1']}}),
      put('ciclos/current',{id:'current',code:'27-1',status:'Captura',revision:1}),
      put('grupos/current',{cycleCode:'27-1',fullGroup:'27-1 ADM 11 01',programAbbreviation:'ADM',status:'Activo'}),
      put('docentes/teacher-fixture',{status:'VALIDADO'})]);
    const writerChecks=async()=>{
    await run('COPY-23',['DCOPY-03','DCOPY-28'],async()=>{
      const attempt=async(name,blocked)=>{
        const f=archive(name),requestId=f.data.requestId,assignmentId=f.data.assignmentId;
        const recoveryId='r04_'+C.hash([requestId,assignmentId]).slice(0,40),copyId=C.copyIdForArchive(recoveryId);
        await put('asignaciones/'+assignmentId,f.data.snapshot);
        await put('solicitudes_baja_r04/'+requestId,{status:'PENDIENTE',revision:1,assignmentId,requestedBy:coord.uid,
          program:'ADM',cycle:'27-1',moodleId:f.data.snapshot.moodleId,group:f.data.snapshot.group,subjectId:f.data.snapshot.subjectId});
        if(blocked)await put('r04_copy_gates/'+copyId,{epoch:1,admission:'CLOSED',owner:'fixture-reservation',readerSerial:0});
        const command={action:'r04.delete.resolve',operationId:name,targetId:requestId,expectedRevision:1,expectedAssignmentRevision:7,
          reason:'Prueba aislada de archivo y censo atómicos',payload:{decision:'APPROVE',result:'NO_EXISTE_MOODLE',confirmed:true,simulated:true}};
        if(blocked){
          await assert.rejects(service().execute(systems,command),/COPY_ACCESS_CLOSED/);
          assert.ok(await get('asignaciones/'+assignmentId));assert.equal((await get('solicitudes_baja_r04/'+requestId)).status,'PENDIENTE');
          for(const path of ['recuperacion_asignaciones/'+recoveryId,'r04_copy_catalog/'+copyId,'operaciones_r04/'+systems.uid+'_'+name,'bitacora/r04_'+systems.uid+'_'+name])assert.equal(await get(path),undefined);
        }else{
          const first=await service().execute(systems,command);assert.deepEqual(await service().execute(systems,command),first);
          const a=await get('recuperacion_asignaciones/'+recoveryId),c=await get('r04_copy_catalog/'+copyId);
          assert.deepEqual(c,C.archiveDescriptor(recoveryId,a));assert.equal(c.generation,requestId);
          assert.equal(await get('asignaciones/'+assignmentId),undefined);assert.equal((await get('solicitudes_baja_r04/'+requestId)).status,'APROBADA');
          assert.equal((await get('r04_copy_subjects/'+C.hash(assignmentId))).revision,1);
        }
      };
      await attempt('writer-review-positive',false);await attempt('writer-review-blocked',true);
      return 'Resolver baja En revisión crea archivo y censo juntos; reintento no duplica; reserva rechaza sin retirar asignación ni aprobar solicitud.';
    });
    await run('COPY-24',['DCOPY-03','DCOPY-28'],async()=>{
      const attempt=async(name,blocked)=>{
        const f=archive(name),assignmentId=f.data.assignmentId,assignment={...f.data.snapshot,status:'CARGADO_MOODLE',moodleId:blocked?'88102':'88101'};
        delete assignment.pendingDeletionRequestId;await put('asignaciones/'+assignmentId,assignment);
        const recoveryId=loadedRecoveryId(assignmentId,7),copyId=C.copyIdForArchive(recoveryId);
        if(blocked)await put('r04_copy_gates/'+copyId,{epoch:1,admission:'CLOSED',owner:'fixture-reservation',readerSerial:0});
        const command={action:'r04.delete.loaded',operationId:name,targetId:assignmentId,expectedRevision:7,
          reason:'Prueba aislada de baja cargada y copia coordinada',payload:{confirmed:true,expectedCycleRevision:1}};
        if(blocked){
          await assert.rejects(service().execute(systems,command),/COPY_ACCESS_CLOSED/);
          assert.equal((await get('asignaciones/'+assignmentId)).status,'CARGADO_MOODLE');
          for(const path of ['recuperacion_asignaciones/'+recoveryId,'r04_copy_catalog/'+copyId,'retiros_moodle_r04/'+recoveryId,'operaciones_r04/'+systems.uid+'_'+name])assert.equal(await get(path),undefined);
        }else{
          const first=await service().execute(systems,command);assert.deepEqual(await service().execute(systems,command),first);
          const a=await get('recuperacion_asignaciones/'+recoveryId);assert.deepEqual(await get('r04_copy_catalog/'+copyId),C.archiveDescriptor(recoveryId,a));
          assert.equal(a.snapshot.status,'CARGADO_MOODLE');assert.equal((await get('retiros_moodle_r04/'+recoveryId)).status,'PENDING');
          assert.equal(await get('asignaciones/'+assignmentId),undefined);assert.equal((await get('r04_copy_subjects/'+C.hash(assignmentId))).revision,1);
        }
      };
      await attempt('writer-loaded-positive',false);await attempt('writer-loaded-blocked',true);
      return 'Baja cargada crea archivo, seguimiento externo y censo atómicos; reintento no duplica y reserva mantiene la asignación sin efectos parciales.';
    });
    };
    await run('COPY-01',['DCOPY-02','DCOPY-03'],async()=>{
      const fixtures=Array.from({length:205},(_,i)=>archive('page-'+String(i).padStart(3,'0')));
      for(let i=0;i<fixtures.length;i+=100){const batch=db.batch();for(const f of fixtures.slice(i,i+100))batch.create(db.doc('recuperacion_asignaciones/'+f.id),f.data);await batch.commit();}
      const result=await api().inventory(systems);assert.equal(result.count,205);assert.ok(result.copies.some(c=>c.sourcePath.endsWith('page-204')));
      assert.equal(result.copies[0].retainUntil,new Date(clock+89*day).toISOString());
      return {copies:result.count,lastPageIncluded:true,deadlineNotReset:true};
    });
    await run('COPY-02',['DCOPY-17','DCOPY-20'],async()=>{
      await assert.rejects(api().inventory(coord),{code:'permission-denied'});
      await assert.rejects(api().inventory(null),{code:'unauthenticated'});
      assert.equal((await api().inventory(systems)).count,205);return 'Coordinación y anónimo denegados; Sistemas autorizado como control positivo.';
    });
    await run('COPY-03',['DCOPY-04'],async()=>{
      const invalid=archive('bad');delete invalid.data.generation;await seed(invalid);
      await assert.rejects(api().inventory(systems),/COPY_IDENTITY_OR_SCHEMA_UNSUPPORTED/);
      assert.equal(await get('r04_copy_catalog/'+C.copyIdForArchive(invalid.id)),undefined);
      await put('recuperacion_asignaciones/'+invalid.id,archive('bad').data);return 'No inventa generación ni publica inventario parcial.';
    });
    await run('COPY-04',['DCOPY-28'],async()=>{
      const f=await seed(archive('restore-first')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);await prepare('restore-first',[d.copyId]);
      await service().execute(systems,await restoreInput(f,'restore-first'));
      await assert.rejects(reserve('restore-first'),/COPY_SOURCE_CHANGED/);
      assert.equal((await get('asignaciones/'+f.data.assignmentId)).status,'EN_REVISION');
      assert.equal((await get('r04_copy_catalog/'+d.copyId)).state,'RESTORED');return 'Comando real de restauración actualiza el censo en la misma transacción; plan anterior rechazado.';
    });
    await run('COPY-05',['DCOPY-29'],async()=>{
      const f=await seed(archive('reserve-first')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);const cmd=await restoreInput(f,'reserve-first');
      await prepare('reserve-first',[d.copyId]);await reserve('reserve-first');
      await assert.rejects(service().execute(systems,cmd),/COPY_ACCESS_CLOSED/);
      assert.equal(await get('asignaciones/'+f.data.assignmentId),undefined);assert.equal((await get('recuperacion_asignaciones/'+f.id)).state,'RECOVERABLE');
      await api().cancelBeforeDispatch(systems,'reserve-first');return 'Reserva gana: no se crea asignación activa ni recibo de restauración.';
    });
    await run('COPY-06',['DCOPY-44'],async()=>{
      const f=await seed(archive('read-race')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);await prepare('read-race',[d.copyId]);
      const entered=deferred(),release=deferred();const request=service({beforeReadRelease:async()=>{entered.resolve();await release.promise;}}).recoveryDetail(systems,{targetId:f.id});
      const rejection=assert.rejects(request,/COPY_ACCESS_CLOSED/);await entered.promise;await reserve('read-race');
      await assert.rejects(api().validateStep(systems,'read-race'),/COPY_READERS_NOT_DRAINED/);
      release.resolve();await rejection;assert.equal((await api().validateStep(systems,'read-race')).readyForSimulatedStep,true);
      await api().cancelBeforeDispatch(systems,'read-race');return 'Detalle real en vuelo invalidado; la reserva espera al ticket persistido y se libera al terminar la lectura.';
    });
    await run('COPY-07',['DCOPY-27','DCOPY-44'],async()=>{
      const f=await seed(archive('read-revoked'));
      const request=service({beforeReadRelease:async()=>put('usuarios/'+systems.uid,{...profileFor(systems.uid),status:'Inactivo'})}).recoveryDetail(systems,{targetId:f.id});
      await assert.rejects(request,{code:'permission-denied'});await put('usuarios/'+systems.uid,profileFor(systems.uid));
      assert.equal((await db.collection('r04_copy_readers').where('state','==','OPEN').get()).size,0);return 'Revocación durante lectura denegada al devolver; ticket cerrado sin liberar reservas.';
    });
    await run('COPY-08',['DCOPY-30'],async()=>{
      const f=await seed(archive('generation')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);await prepare('generation',[d.copyId]);
      await put('recuperacion_asignaciones/'+f.id,{...f.data,generation:'generation-two',revision:2});
      await assert.rejects(reserve('generation'),/COPY_SOURCE_CHANGED/);assert.equal((await get('recuperacion_asignaciones/'+f.id)).generation,'generation-two');
      return 'Plan antiguo no reserva otra generación ni modifica su contenido.';
    });
    await run('COPY-09',['DCOPY-15','DCOPY-23'],async()=>{
      const f=await seed(archive('compete')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);
      await prepare('compete-a',[d.copyId]);await prepare('compete-b',[d.copyId]);
      const results=await Promise.allSettled([reserve('compete-a'),reserve('compete-b')]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      const winner=results.find(r=>r.status==='fulfilled').value.jobId;assert.equal((await get('r04_copy_gates/'+d.copyId)).owner,winner);
      await api().cancelBeforeDispatch(systems,winner);return 'Dos reservas reales compiten; exactamente una gana la transacción.';
    });
    await run('COPY-17',['DCOPY-28','DCOPY-29'],async()=>{
      const f=await seed(archive('simultaneous')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);
      const cmd=await restoreInput(f,'simultaneous');await prepare('simultaneous',[d.copyId]);
      const results=await Promise.allSettled([service().execute(systems,cmd),reserve('simultaneous')]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      const restored=results[0].status==='fulfilled';
      assert.equal(!!await get('asignaciones/'+f.data.assignmentId),restored);
      assert.equal((await get('recuperacion_asignaciones/'+f.id)).state,restored?'RESTORED':'RECOVERABLE');
      if(!restored)await api().cancelBeforeDispatch(systems,'simultaneous');
      return {simultaneous:true,winner:restored?'restauración real':'reserva',singleEffect:true};
    });
    await run('COPY-18',['DCOPY-30'],async()=>{
      const f=await seed(archive('metadata')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);await prepare('metadata',[d.copyId]);
      await db.doc('recuperacion_asignaciones/'+f.id).update({deletedReason:'Cambio ficticio sin incrementar revisión'});
      await assert.rejects(reserve('metadata'),/COPY_SOURCE_CHANGED/);
      return 'El hash del registro completo detecta metadatos alterados aunque la revisión no cambie.';
    });
    await run('COPY-21',['DCOPY-44'],async()=>{
      const f=await seed(archive('cycle-fence'));
      await put('r04_control/c05-laboratory-fence',{state:'LOCKED',token:'fixture'});
      await assert.rejects(api().inventory(systems),/RETIRO_EN_CURSO/);
      await assert.rejects(service().recoveryDetail(systems,{targetId:f.id}),/RETIRO_EN_CURSO/);
      await put('r04_control/c05-laboratory-fence',{state:'FINISHED',token:'fixture'});
      await service().recoveryDetail(systems,{targetId:f.id});
      assert.notEqual((await get('r04_control/c05-laboratory-fence')).token,'fixture');
      return 'Censo y lector real respetan la barrera C05 y compiten sobre su token; sin escrituras durante LOCKED.';
    });
    await run('COPY-10',['DCOPY-24','DCOPY-41'],async()=>{
      const f=await seed(archive('unknown')),d=C.archiveDescriptor(f.id,f.data);await api().inventory(systems);await prepare('unknown',[d.copyId]);await reserve('unknown');
      await api().uncertain(systems,'unknown');const reopened=api();
      await assert.rejects(reopened.validateStep(systems,'unknown'),/COPY_RESULT_REQUIRES_RECONCILIATION/);
      await assert.rejects(reopened.cancelBeforeDispatch(systems,'unknown'),/COPY_RESULT_REQUIRES_RECONCILIATION/);
      assert.equal((await get('r04_copy_gates/'+d.copyId)).admission,'CLOSED');
      await assert.rejects(service().recoveryDetail(systems,{targetId:f.id}),/COPY_ACCESS_CLOSED/);
      return 'Estado incierto persistido y reserva conservada entre instancias; no hay método de borrado ni reenvío.';
    });
    // Independent DB: the preceding uncertain job intentionally remains blocked.
    const cycleDb=getFirestore(app,'c05-copy-reader'),cycleGet=async p=>(await cycleDb.doc(p).get()).data();
    let packageId,cycleMeta,loadedInventory;
    const cycleApi=extra=>C.createCopyCoordinator(cycleDb,{custodyRoot:custody,nowMillis:()=>clock,...extra});
    const q=extra=>createRetiredCycleQuery(cycleDb,{custodyRoot:custody,nowMillis:()=>clock,...extra});
    await run('COPY-11',['DCOPY-01','DCOPY-13'],async()=>{
      const source=lab.retirementSource('c05-retire-copy-source'),destination=lab.target('c05-copy-target').destination;
      const rows=scenario(source.read.namespace).map(r=>r.path.startsWith('recuperacion_asignaciones/')?{...r,fields:{...r.fields,...fields({deletedAt:new Date(clock-day).toISOString()})}}:r);
      await source.fixtures.write(rows);const bundle=await preparePlan({source:source.read,destination,principal,input,outputRoot:folder,gitSha:BASE_SHA});
      assert.equal(bundle.manifest.state,'VERIFICADO_ENSAYO_LOCAL',JSON.stringify(bundle.manifest));
      const m=bundle.manifest,planSha=fingerprint(m),location=join(custody,planSha);await mkdir(location);
      for(const f of ['manifiesto.json','copia.json'])await copyFile(join(bundle.folder,f),join(location,f));
      const jobId='completed-retirement-fixture';cycleMeta={id:input.cycleId,code:input.cycleCode,jobId,planSha,copySha:m.artifact.sha256,retiredAt:new Date(clock-day).toISOString()};
      const job={jobId,status:'COMPLETADO',cycle:m.cycle,planId:m.planId,planSha,copySha:m.artifact.sha256,total:2,cursor:3,finishedAt:cycleMeta.retiredAt};
      await Promise.all([cycleDb.doc('usuarios/'+systems.uid).set(profileFor(systems.uid)),
        cycleDb.doc('ciclos_retirados/id_'+cycleMeta.id).set(cycleMeta),cycleDb.doc('ciclos_retirados/code_'+cycleMeta.code).set(cycleMeta),
        cycleDb.doc('r04_control/c05-laboratory-job-'+jobId).set(job),
        ...rows.filter(r=>r.path.startsWith('recuperacion_asignaciones/')).map(r=>cycleDb.doc(r.path).set(interpret(r.fields)))]);
      loadedInventory=await cycleApi().inventory(systems);packageId=loadedInventory.copies.find(c=>c.kind==='CYCLE_PACKAGE').copyId;
      assert.equal(loadedInventory.count,3);assert.equal(loadedInventory.copies.find(c=>c.copyId===packageId).members.length,2);
      return {copies:3,members:2,artifact:planSha,verification:m.verification.sourceSha256,retirementMetadata:'fixture de retiro completado, no nuevo ensayo del ejecutor'};
    });
    await run('COPY-12',['DCOPY-44','DCOPY-46'],async()=>{
      const opened=await q()(systems,{action:'open',cycleId:cycleMeta.id});
      const inputPlan={jobId:'cycle-reserve',manifestHash:C.hash('cycle-reserve'),copyIds:[packageId]};await cycleApi().prepare(systems,inputPlan);
      const entered=deferred(),release=deferred();
      const slow=q({load:async(...args)=>{const data=await loadRetiredArchive(...args);entered.resolve();await release.promise;return data;}});
      const rejected=assert.rejects(slow(systems,{action:'page',cycleId:cycleMeta.id}),/COPY_ACCESS_CLOSED/);await entered.promise;
      await cycleApi().reserve(systems,{...inputPlan,confirmed:true,reason:'Paquete ficticio conserva individuales'});
      await assert.rejects(cycleApi().validateStep(systems,inputPlan.jobId),/COPY_READERS_NOT_DRAINED/);
      await assert.rejects(q()(systems,{action:'page',cycleId:cycleMeta.id,offset:20}),/COPY_ACCESS_CLOSED/);
      release.resolve();await rejected;assert.equal((await cycleApi().validateStep(systems,inputPlan.jobId)).readyForSimulatedStep,true);
      await cycleApi().cancelBeforeDispatch(systems,inputPlan.jobId);
      assert.equal((await q()(systems,{action:'open',cycleId:cycleMeta.id})).expiresAt,opened.expiresAt);
      return {sameExpiration:opened.expiresAt,stalePageDelivered:false,independentCopiesPreserved:2};
    });
    await run('COPY-13',['DCOPY-11','DCOPY-12','DCOPY-14','DCOPY-15'],async()=>{
      const cp=loadedInventory.copies.find(c=>c.kind==='CYCLE_PACKAGE'),member=cp.members[0];
      const plan={jobId:'protected-member',manifestHash:C.hash('protected-member'),copyIds:[packageId,member.independentCopyId]};
      await cycleApi().prepare(systems,plan);
      await assert.rejects(cycleApi().reserve(systems,{...plan,confirmed:true,reason:'No debe perderse la última copia'}),/COPY_INDIVIDUAL_PROTECTED/);
      const early=member.subjectId+'|'+member.generation;
      await cycleApi().reserve(systems,{...plan,confirmed:true,reason:'Autorización anticipada expresa de fixture',earlyMembers:[early]});
      assert.equal((await cycleApi().validateStep(systems,plan.jobId)).readyForSimulatedStep,true);
      await cycleApi().cancelBeforeDispatch(systems,plan.jobId);
      return 'Paquete y su copia individual no pueden preservarse mutuamente; exige miembro/generación expresos antes de reservar.';
    });
    await run('COPY-19',['DCOPY-28','DCOPY-30'],async()=>{
      const cp=loadedInventory.copies.find(c=>c.kind==='CYCLE_PACKAGE'),m=cp.members[0];
      const plan={jobId:'changed-member',manifestHash:C.hash('changed-member'),copyIds:[packageId]};await cycleApi().prepare(systems,plan);
      const key=m.subjectId+'|'+m.generation,path='r04_copy_subjects/'+C.hash(m.subjectId);
      await cycleDb.doc(path).set({subjectId:m.subjectId,generation:m.generation,state:'RESTORED',copyId:m.independentCopyId,revision:2});
      await assert.rejects(cycleApi().reserve(systems,{...plan,confirmed:true,reason:'No eludir restauración con autorización anticipada',earlyMembers:[key]}),/COPY_MEMBER_RESTORED_OR_CHANGED/);
      await cycleDb.doc(path).set({subjectId:m.subjectId,generation:'new-generation',state:'RECOVERABLE',copyId:m.independentCopyId,revision:3});
      await assert.rejects(cycleApi().reserve(systems,{...plan,confirmed:true,reason:'No eludir otra generación',earlyMembers:[key]}),/COPY_MEMBER_RESTORED_OR_CHANGED/);
      await cycleDb.doc(path).set({subjectId:m.subjectId,generation:m.generation,state:m.state,copyId:m.independentCopyId,revision:4});
      await cycleApi().cancelBeforeDispatch(systems,plan.jobId);
      return 'Restauración o nueva generación bloquean el paquete incluso con autorización anticipada del miembro antiguo.';
    });
    await run('COPY-20',['DCOPY-03','DCOPY-44'],async()=>{
      const controls=[];
      for(const collection of copyRecords.COLLECTIONS){
        const snap=await cycleDb.collection(collection).get();
        for(const d of snap.docs){assert.ok(copyRecords.supported(collection,d.id,d.data()),d.ref.path);controls.push({path:d.ref.path,fields:fields(d.data()),exists:true});}
      }
      const namespace='projects/demo-spai-r04-c05-plan-source/databases/c05-control-inventory';
      const rows=scenario(namespace).map(r=>({...r,exists:true}));
      const check=extra=>cycleInventory({namespace,rows:[...rows,...controls,...extra]},input);
      const result=check([]);assert.equal(result.blockers.length,0,JSON.stringify(result.blockers));
      for(const r of controls){const e=result.entries.find(e=>e.path===r.path);assert.equal(e.classification,'CONSERVAR');assert.equal(e.copy,null);}
      const open={ticketId:'pending-read',copyId:packageId,actorId:systems.uid,epoch:0,state:'OPEN'};
      assert.ok(check([{path:'r04_copy_readers/pending-read',fields:fields(open),exists:true}]).blockers.some(b=>b.reasons.includes('CONTROL_COPIA_EN_CURSO')));
      assert.ok(check([{path:'r04_copy_readers/unknown-read',fields:fields({...open,ticketId:'unknown-read',snapshot:{secret:'must-not-be-classified'}}),exists:true}]).blockers
        .some(b=>b.reasons.includes('ESQUEMA_CONTROL_COPIA_SIN_POLITICA')));
      return {administrativeRecordsPreserved:controls.length,activeTicketBlocks:true,unknownSchemaBlocks:true,noControlCopied:true};
    });
    await run('COPY-22',['DCOPY-03'],async()=>{
      const catalogDb=getFirestore(app,'c05-copy-catalog-check'),put=(p,v)=>catalogDb.doc(p).set(v);
      const f=archive('catalog-control'),d=C.archiveDescriptor(f.id,f.data);
      await Promise.all([put('usuarios/'+systems.uid,profileFor(systems.uid)),put('r04_control/c05-laboratory-fence',{state:'FINISHED',token:'fixture'}),
        put('r04_copy_catalog/'+d.copyId,d),put('asignaturas/UNUSED',{subjectId:'UNUSED',status:'Activo',updatedAt:'fixture-v1'}),
        put('asignaturas/PROTECTED',{subjectId:'PROTECTED',status:'Activo',updatedAt:'fixture-v1'})]);
      const command=createCatalogOperations(catalogDb,{nowMillis:()=>clock});
      await command(systems,{action:'delete',kind:'asignaturas',operationId:'empty-subject',items:[{id:'UNUSED',updatedAt:'fixture-v1'}]});
      assert.equal((await catalogDb.doc('asignaturas/UNUSED').get()).exists,false);
      await put('r04_copy_readers/malformed',{state:'CLOSED',snapshot:{subjectId:'PROTECTED'}});
      await assert.rejects(command(systems,{action:'delete',kind:'asignaturas',operationId:'bad-control',items:[{id:'PROTECTED',updatedAt:'fixture-v1'}]}),/esquema desconocido/);
      assert.equal((await catalogDb.doc('asignaturas/PROTECTED').get()).exists,true);
      return 'Control administrativo válido no impide baja legítima ficticia de catálogo vacío; esquema desconocido rechaza sin borrar.';
    });
    await run('COPY-14',['DCOPY-03','DCOPY-04'],async()=>{
      await assert.rejects(cycleApi({load:async()=>{throw Error('COPIA_INACCESIBLE_FIXTURE');}}).inventory(systems),/COPIA_INACCESIBLE/);
      const original=await cycleGet('recuperacion_asignaciones/archivo-revision');let called=false;
      await assert.rejects(cycleApi({load:async(...args)=>{const data=await loadRetiredArchive(...args);if(!called){called=true;await cycleDb.doc('recuperacion_asignaciones/archivo-revision').update({revision:2});}return data;}}).inventory(systems),/COPY_INVENTORY_CHANGED/);
      await cycleDb.doc('recuperacion_asignaciones/archivo-revision').set(original);return 'Lectura inaccesible y cambio entre corte y publicación bloquean; no se publica un censo vacío/parcial.';
    });
    await run('COPY-15',['DCOPY-27'],async()=>{
      const plan={jobId:'revoked',manifestHash:C.hash('revoked'),copyIds:[packageId]};await cycleApi().prepare(systems,plan);
      await cycleApi().reserve(systems,{...plan,confirmed:true,reason:'Permiso revocado antes de continuar'});
      await cycleDb.doc('usuarios/'+systems.uid).update({status:'Inactivo'});
      await assert.rejects(cycleApi().validateStep(systems,plan.jobId),{code:'permission-denied'});
      assert.equal((await cycleGet('r04_copy_gates/'+packageId)).admission,'CLOSED');
      await cycleDb.doc('usuarios/'+systems.uid).set(profileFor(systems.uid));await cycleApi().cancelBeforeDispatch(systems,plan.jobId);
      return 'La autorización registrada no sustituye la vigente ni la revocación libera reservas.';
    });
    await run('COPY-16',['DCOPY-20'],async()=>{
      const host='http://127.0.0.1:'+lab.ports.origin,project='demo-spai-r04-c05-plan-source',base=host+'/v1/projects/'+project+'/databases/(default)/documents';
      const rules=await readFile(resolve(root,'firestore.rules'),'utf8');
      const token=uid=>{const now=Math.floor(Date.now()/1000);const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');return enc({alg:'none',typ:'JWT'})+'.'+enc({iss:'https://securetoken.google.com/'+project,aud:project,sub:uid,user_id:uid,iat:now,exp:now+3600,auth_time:now,firebase:{sign_in_provider:'custom'}})+'.';};
      const request=async(path,method='GET',body)=>{
        const loaded=await fetch(host+'/emulator/v1/projects/'+project+':securityRules',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});assert.equal(loaded.status,200);
        const r=await fetch(base+'/'+path,{method,headers:{authorization:'Bearer '+token(systems.uid),'content-type':'application/json'},...(body?{body:JSON.stringify({fields:fields(body)})}:{})});
        const response={status:r.status,body:await r.json()},coverage=await fetch(host+'/emulator/v1/projects/'+project+':ruleCoverage').then(r=>r.json());
        rulesTraces.push({path,method,response,coverage});return{response,coverage};
      };
      const positive=await request('usuarios/'+systems.uid);assert.equal(positive.response.status,200);
      for(const col of Object.values(C.COL)){
        const docs=await db.collection(col).limit(1).get();const id=docs.empty?'fixture':docs.docs[0].id;
        for(const method of ['GET','PATCH']){const result=await request(col+'/'+id,method,method==='PATCH'?{state:'OPEN',actor:systems.uid}:undefined);
          const classification=classify({expected:'deny',operation:method==='GET'?'get':'update',...result,positive:{status:'PASS'}});
          assert.equal(classification.status,'PASS',JSON.stringify(classification));}
      }
      return '10 denegaciones a Sistemas con token de emulador, control positivo de usuario propio y trazas de Rules; no se acepta 403 sin clasificación.';
    });
    await writerChecks();
  }finally{await deleteApp(app);}
},{realRules:true});}catch(e){fatal=e.stack;console.error(fatal);}
const result={version:await sourceIdentity(),selectedCases:selected?[...selected]:null,scope:'censo y coordinación con lectores/restauración reales; sin adaptador de borrado; emuladores propios',cases,fatal,
  limits:['No adapta aún el trabajo SQLite de 4225 al censo; permanece intacto.','No certifica réplicas/custodia real.','No reabre BFCache.','La página privada usa tickets persistentes; un proceso muerto conserva su ticket y bloquea hasta conciliación.'],
  passed:cases.filter(c=>c.status==='PASS_LOCAL').length,failed:cases.filter(c=>c.status==='FAIL').length};
await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));await writeFile(join(folder,'rules-traces.json'),JSON.stringify(rulesTraces,null,2));
console.log(JSON.stringify({folder,passed:result.passed,failed:result.failed,fatal}));process.exitCode=result.failed||fatal?1:0;
