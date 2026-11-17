import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {root,withFirestoreLab,C05_FENCE} from './firestore-lab.mjs';
import {principal,profile} from './fixtures.mjs';
import {auditTransportRows} from './audit-review-fixtures.mjs';
const deps=createRequire(resolve(root,'functions/package.json'));
const {initializeApp,deleteApp}=deps('firebase-admin/app'),{getFirestore}=deps('firebase-admin/firestore');
const {createCatalogOperations}=deps('./cycles/catalog-operations');
const {createEffectReconciliation}=deps('./cycles/effect-reconciliation');
const {createR03Service}=deps('./r03/service');
const {deliverLegacyNotice}=deps('./cycles/legacy-notification');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const base=resolve(root,'.local/r04-c05-audit');await mkdir(base,{recursive:true});const out=await mkdtemp(join(base,'server-'));
const cases=[];let fatal=null;
async function check(id,fn){try{cases.push({id,result:'PASS',observation:await fn()});}catch(e){cases.push({id,result:'FAIL',observation:e.message});}
  console.log(JSON.stringify(cases.at(-1)));}
try{
  await withFirestoreLab(out,async lab=>{
    process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
    const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'audit-directed'),db=getFirestore(app);
    const at='2026-11-09T21:00:00.000Z',owner={uid:'coordinacion'},viewer={uid:'visor'};
    const catalog=createCatalogOperations(db),r03=createR03Service(db);
    let authReads=0,providerSends=0;
    const command=createEffectReconciliation(db,{getUser:async()=>{authReads++;assert.fail('Correo no debe consultar Auth');}});
    const set=(p,d)=>db.doc(p).set(d),get=async p=>(await db.doc(p).get()).data();
    const docId=(kind,op)=>'c05_resolution_'+createHash('sha256').update(JSON.stringify([kind,op])).digest('hex');
    const teacher=id=>({moodleUser:id,normalizedMoodleUser:id,fullName:'Docente ficticio',createdBy:owner.uid,
      status:'PENDIENTE',origin:'MANUAL',lifecycleStatus:'NUEVO',createdByPrograms:['ADM'],updatedAt:at});
    const del=(id,op)=>({action:'delete',kind:'docentes',operationId:op,items:[{id,updatedAt:at}]});
    try{
      await Promise.all([
        set(C05_FENCE,{state:'FINISHED',token:'fixture'}),
        set('usuarios/'+principal.uid,profile),
        set('usuarios/'+viewer.uid,{...profile,authUid:viewer.uid,baseRole:'ADMIN_OPERATIVO',delegationId:'visor'}),
        set('delegaciones/visor',{id:'visor',userId:viewer.uid,status:'ACTIVE',permissions:{bitacora:'VIEW'},scope:{programs:['*'],cycles:['*']}}),
        set('usuarios/'+owner.uid,{...profile,authUid:owner.uid,baseRole:'COORDINACION_ACADEMICA',permissions:{docentes:'EDIT',solicitudes:'EDIT'},scope:{programs:['ADM'],cycles:['27-1']},assignedPrograms:['ADM']}),
        set('usuarios/destino',{...profile,authUid:'destino',name:'Destino ficticio',baseRole:'COORDINACION_ACADEMICA',assignedPrograms:['DER']}),
        set('ciclos/vigente',{code:'27-1',status:'Captura'}),
        set('ciclo_control/operativo',{state:'READY',code:'27-1',cycleId:'vigente',status:'Captura'}),
        set('docentes/tup-d1814',teacher('tup-d1814')),set('docentes/reasignado',teacher('reasignado')),
        set('docentes/en-uso',teacher('en-uso')),set('docentes/inactivo',{...teacher('inactivo'),status:'INACTIVO'}),
        set('docentes/demo-docente-1',{...teacher('demo-docente-1'),status:'VALIDADO'}),
        set('configuracion/docentes',{lastMoodleTeacherNumber:1814}),
        set('asignaciones/ref',{teacherMoodleUser:'en-uso',cycle:'27-1'}),
      ]);
      const fixtures=await auditTransportRows();
      await Promise.all(fixtures.map(({path,data})=>set(path,data)));
      const proof=fixtures.find(x=>x.data.noticeId==='c05-audit-sim-auto'&&x.data.simulatedProviderProof).data.simulatedProviderProof;
      const payload={action:'resolve',kind:'LEGACY_MAIL',targetId:proof.noticeId,attempt:proof.attemptId,outcome:'CONFIRMED',
        reason:'Conciliación dirigida de laboratorio.',evidence:proof.reference,quiesced:true};
      const auditId=docId('LEGACY_MAIL',proof.operationId);
      await check('AUD-01-PRUEBA-SIMULADA-Y-NO-REPETICION',async()=>{
        await assert.rejects(command(principal,{...payload,evidence:'Referencia sin sustento'}),{code:'failed-precondition'});
        await assert.rejects(command(principal,{...payload,outcome:'FAILED'}),{code:'failed-precondition'});
        assert.equal((await get('r04_control/'+proof.operationId)).status,'REQUIERE_REVISION');
        await command(principal,payload);await command(principal,payload);
        const replay=await deliverLegacyNotice(db,proof.noticeId,async()=>{providerSends++;assert.fail('No debe reenviarse');});
        assert.equal(replay.replay,true);assert.equal(providerSends,0);assert.equal(authReads,0);
        assert.equal((await db.collection('bitacora').where('operationId','==',proof.operationId).get()).size,1);
        const summary=await get('bitacora/'+auditId);
        assert.equal(Object.hasOwn(summary,'reason'),false);assert.equal(Object.hasOwn(summary,'evidence'),false);
        return {acceptedAt:proof.acceptedAt,providerLedger:proof.reference,mailRetries:providerSends,authCalls:authReads};
      });
      await check('AUD-02-DETALLE-SOLO-LECTURA-Y-PERMISOS',async()=>{
        const marker=await get(C05_FENCE);
        const detail=await command(principal,{action:'auditDetail',eventId:auditId});
        assert.equal(detail.operationId,proof.operationId);assert.equal(detail.reason,payload.reason);assert.equal(detail.evidence,proof.reference);
        assert.equal(detail.destination,proof.destination);assert.equal(detail.actor,profile.name);
        await assert.rejects(command(viewer,{action:'auditDetail',eventId:auditId}),{code:'permission-denied'});
        await assert.rejects(command(owner,{action:'auditDetail',eventId:auditId}),{code:'permission-denied'});
        await assert.rejects(command(principal,{action:'auditDetail',eventId:'no-relacionado'}),{code:'not-found'});
        assert.deepEqual(await get(C05_FENCE),marker);
        return 'Detalle vinculado al mismo folio, lectura sin cambiar la barrera y denegación de evidencia a los dos perfiles.';
      });
      await check('AUD-03-EVIDENCIA-HISTORICA-AUSENTE',async()=>{
        const op='baja-historica-ficticia',id=docId('AUTH_DELETE',op),r={at,actor:{id:principal.uid,name:profile.name},outcome:'CONFIRMED',attemptId:'historico'};
        await Promise.all([
          set('bitacora/'+id,{action:'C05_CONCILIACION_EXTERNA',source:'SERVIDOR',operationId:op,actorId:principal.uid,createdAt:at,after:{outcome:r.outcome,attemptId:r.attemptId}}),
          set('r04_control/'+id,{operationId:op,targetId:op,kind:'AUTH_DELETE',resolution:r}),
        ]);
        const result=await command(principal,{action:'auditDetail',eventId:id});
        assert.equal(result.reason,null);assert.equal(result.evidence,null);assert.equal(result.destination,null);assert.equal(authReads,0);
        return 'Sin inventar motivo, evidencia o destinatario; la lectura de una baja histórica no consulta ni muta Authentication.';
      });
      await check('DOC-01-RETIRO-LOGICO-SIN-REUSO',async()=>{
        await assert.rejects(catalog(principal,del('inactivo','admin-physical')),{code:'permission-denied'});
        await assert.rejects(catalog(owner,del('en-uso','in-use')),{code:'failed-precondition'});
        const result=await catalog(owner,del('tup-d1814','retire-own'));
        const after=await get('docentes/tup-d1814');
        assert.equal(result.releasedMoodleUser,false);assert.equal(after.moodleUser,'tup-d1814');assert.equal(after.status,'PENDIENTE');
        assert.equal(after.deletedBy,owner.uid);assert.ok(after.deletedAt);assert.deepEqual(after.createdByPrograms,['ADM']);
        assert.equal((await get('configuracion/docentes')).lastMoodleTeacherNumber,1814);
        await assert.rejects(r03.execute(owner,{action:'request.create',operationId:'retired-teacher',model:'system',
          payload:{type:'DOCENTE_NUEVO',cycle:'27-1',program:'ADM',teacherId:'tup-d1814'}}),{code:'failed-precondition',message:/no está disponible/});
        return 'Alta propia retirada lógicamente, referencias bloquean, contador e identidad conservados; R03 no admite el registro retirado.';
      });
      await check('DOC-02-PROCEDENCIA-INMUTABLE',async()=>{
        const before=await get('docentes/reasignado');
        await catalog(principal,{action:'teacher.assignCoordinators',items:[{id:'reasignado',updatedAt:at}],operationId:'assign-destino',
          coordinatorIds:['destino']});
        const after=await get('docentes/reasignado');
        assert.deepEqual(after.assignedCoordinatorIds,['destino']);assert.deepEqual(after.assignedCoordinatorNames,['Destino ficticio']);
        assert.deepEqual(after.createdByPrograms,before.createdByPrograms);assert.equal(after.createdBy,before.createdBy);
        return 'La nueva coordinación pertenece a DER y la procedencia ADM se conserva.';
      });
    }finally{await deleteApp(app);}
  },{realRules:true});
}catch(e){fatal=e.message;console.error(e);}
const passed=cases.filter(c=>c.result==='PASS').length,output=join(out,'server.json');
await writeFile(output,JSON.stringify({sha,passed,failed:cases.length-passed,fatal,cases},null,2)+'\n');
console.log(JSON.stringify({sha,passed,failed:cases.length-passed,output}));process.exitCode=passed===5&&!fatal?0:1;
