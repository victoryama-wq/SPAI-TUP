import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {root,withFirestoreLab,C05_FENCE} from './firestore-lab.mjs';
import {principal,profile} from './fixtures.mjs';
const deps=createRequire(resolve(root,'functions/package.json'));
const {initializeApp,deleteApp}=deps('firebase-admin/app'),{getFirestore}=deps('firebase-admin/firestore');
const {createCatalogOperations}=deps('./cycles/catalog-operations');
const {createEffectReconciliation}=deps('./cycles/effect-reconciliation');
const {createR03Service}=deps('./r03/service');
const {receiptId}=deps('./cycles/legacy-notification');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const dir=resolve(root,'.local/r04-c05-plan');await mkdir(dir,{recursive:true});const folder=await mkdtemp(join(dir,'catalog-screen-'));
const cases=[];let labError=null;
async function check(id,fn){try{cases.push({id,result:'PASS',observation:await fn()});}catch(e){cases.push({id,result:'FAIL',observation:e.message,stack:e.stack});}console.log(JSON.stringify(cases.at(-1)));}
try{
await withFirestoreLab(folder,async lab=>{
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
  const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'catalog-and-screen'),db=getFirestore(app);
  const catalog=createCatalogOperations(db),r03=createR03Service(db);
  const reconcile=createEffectReconciliation(db,{getUser:async()=>assert.fail('Ningún caso de correo consulta Auth')});
  const at='2026-11-09T18:00:00.000Z',scope={programs:['*'],cycles:['*'],teachers:['*'],fields:['*']};
  const teacher=(id,status='PENDIENTE')=>({fullName:'Ficticio',status,origin:'MANUAL',lifecycleStatus:'NUEVO',
    moodleUser:id,normalizedMoodleUser:id,createdBy:principal.uid,updatedAt:at});
  const group=(n,cycle='27-1')=>({fullGroup:cycle+' ADM 88 '+n,cycleCode:cycle,programAbbreviation:'ADM',status:'Activo',updatedAt:at});
  const subject=id=>({subjectId:id,name:'Materia '+id,status:'Activo',updatedAt:at});
  const set=(path,data)=>db.doc(path).set(data);
  const command=(kind,op,...ids)=>({action:'delete',kind,operationId:op,items:ids.map(id=>({id,updatedAt:at}))});
  const present=async p=>(await db.doc(p).get()).exists;
  const putGroup=(n,cycle='27-1')=>set('grupos/'+cycle.replace('-','_')+'_ADM_88_'+n,group(n,cycle));
  try {
    await Promise.all([
      set(C05_FENCE,{state:'FINISHED',token:'fixture-local'}),
      set('usuarios/'+principal.uid,profile),
      set('usuarios/visor',{...profile,baseRole:'ADMIN_OPERATIVO',authUid:'visor',delegationId:'visor'}),
      set('delegaciones/visor',{id:'visor',status:'ACTIVE',userId:'visor',scope,permissions:{bitacora:'VIEW'},capabilities:[]}),
      set('usuarios/coordinacion',{...profile,baseRole:'COORDINACION_ACADEMICA',authUid:'coordinacion',assignedPrograms:['ADM'],name:'Coordinación ficticia'}),
      set('ciclos/vigente',{id:'vigente',code:'27-1',status:'Captura'}),
      set('ciclos/historico',{id:'historico',code:'26-2',status:'Cerrado'}),
      set('ciclos_retirados/code_26-1',{code:'26-1'}),
      set('ciclo_control/operativo',{state:'READY',cycleId:'vigente',code:'27-1',status:'Captura'}),
      putGroup('01'),putGroup('02'),putGroup('03'),putGroup('04','26-2'),putGroup('05'),
      set('asignaciones/base',{cycle:'27-1',group:'27-1 ADM 88 01',sharedGroups:['27-1 ADM 88 02'],subjectId:'USADA',teacherMoodleUser:'docente-usado'}),
      set('asignaturas/USADA',subject('USADA')),set('asignaturas/LIBRE',subject('LIBRE')),
      set('docentes/docente-usado',teacher('docente-usado','INACTIVO')),set('docentes/tup-d1814',teacher('tup-d1814')),
      set('configuracion/docentes',{lastMoodleTeacherNumber:1814}),
      set('solicitudes_sistemas/referencia-nativa',{ref:db.doc('grupos/27_1_ADM_88_05')}),
      set('recuperacion_asignaciones/archivo',{snapshot:{subjectId:'ARCHIVADA'}}),set('asignaturas/ARCHIVADA',subject('ARCHIVADA')),
    ]);
    await check('CAT-01-BASE-COMPARTIDO-Y-LOTE',async()=>{
      for(const [n,op] of [['01','base'],['02','shared']])
        await assert.rejects(catalog(principal,command('grupos',op,'27_1_ADM_88_03','27_1_ADM_88_'+n)),{code:'failed-precondition',message:/referencias/});
      assert.equal(await present('grupos/27_1_ADM_88_03'),true);
      const c=command('grupos','delete-free','27_1_ADM_88_03');
      assert.deepEqual(await catalog(principal,c),await catalog(principal,c));
      assert.equal(await present('grupos/27_1_ADM_88_03'),false);
      assert.equal(await present('grupos/27_1_ADM_88_02'),true);
      return 'Base y participación compartida bloquean todo el lote; grupo libre se elimina una sola vez.';
    });
    await check('CAT-02-CICLO-PERMISO-Y-REFERENCIA-NATIVA',async()=>{
      await assert.rejects(catalog(principal,command('grupos','hist','26_2_ADM_88_04')),{code:'failed-precondition',message:/Captura/});
      await assert.rejects(catalog({uid:'visor'},command('grupos','no-edit','27_1_ADM_88_05')),{code:'permission-denied'});
      await assert.rejects(catalog(principal,command('grupos','native','27_1_ADM_88_05')),{code:'failed-precondition',message:/directa/});
      assert.equal(await present('grupos/27_1_ADM_88_05'),true);
      return 'Histórico, visor y referencia Firestore inversa rechazan la baja.';
    });
    await check('CAT-03-MATERIA-OPERATIVA-Y-ARCHIVO',async()=>{
      for(const id of ['USADA','ARCHIVADA'])
        await assert.rejects(catalog(principal,command('asignaturas','subject-'+id,id,'LIBRE')),{code:'failed-precondition'});
      assert.equal(await present('asignaturas/LIBRE'),true);
      await catalog(principal,command('asignaturas','subject-free','LIBRE'));
      assert.equal(await present('asignaturas/LIBRE'),false);
      return 'Materia vinculada o recuperable bloquea el lote; materia libre se elimina.';
    });
    await check('CAT-04-DOCENTE-Y-RESERVA',async()=>{
      await assert.rejects(catalog(principal,command('docentes','teacher-used','docente-usado')),{code:'failed-precondition'});
      const result=await catalog(principal,command('docentes','teacher-reserve','tup-d1814'));
      assert.equal(result.releasedMoodleUser,true);
      assert.equal((await db.doc('configuracion/docentes').get()).data().lastMoodleTeacherNumber,1813);
      assert.equal(await present('docentes/tup-d1814'),false);
      return 'Docente en uso protegido; reserva manual pendiente liberada en la misma transacción.';
    });
    await check('CAT-05-COORDINACIONES-Y-VERSION',async()=>{
      await set('docentes/edicion',teacher('edicion'));
      const c={action:'teacher.assignCoordinators',items:[{id:'edicion',updatedAt:at}],operationId:'edit-coord',coordinatorIds:['coordinacion'],details:{phone:'1111'}};
      await assert.rejects(catalog(principal,{...c,coordinatorIds:['visor']}),{code:'failed-precondition'});
      assert.equal((await db.doc('docentes/edicion').get()).data().phone,undefined);
      await catalog(principal,c);
      const result=(await db.doc('docentes/edicion').get()).data();
      assert.deepEqual(result.assignedCoordinatorNames,['Coordinación ficticia']);assert.equal(result.phone,'1111');
      await assert.rejects(catalog(principal,{...c,operationId:'stale-coord'}),{code:'aborted'});
      return 'Asignación por identidad válida y edición atómica; terceros no elegibles y versión vieja rechazados.';
    });
    await check('CAT-06-CARRERA-REFERENCIA-R03',async()=>{
      await set('docentes/carrera',teacher('carrera'));
      const [remove,create]=await Promise.allSettled([catalog(principal,command('docentes','teacher-race','carrera')),
        r03.execute(principal,{action:'request.create',operationId:'new-teacher-race',model:'system',
          payload:{type:'DOCENTE_NUEVO',cycle:'27-1',program:'ADM',teacherId:'carrera',title:'Prueba de carrera'}})]);
      assert.equal([remove,create].filter(x=>x.status==='fulfilled').length,1);
      assert.equal(await present('docentes/carrera'),create.status==='fulfilled');
      if(create.status==='fulfilled')assert.equal(await present('solicitudes_sistemas/'+create.value.entityId),true);
      return {remove:remove.status,create:create.status,orphan:false};
    });
    await check('CAT-07-COLECCION-NO-CLASIFICADA',async()=>{
      await set('desconocida/fixture',{ref:db.doc('asignaturas/ARCHIVADA')});
      await set('asignaturas/OTRA',subject('OTRA'));
      await assert.rejects(catalog(principal,command('asignaturas','unknown','OTRA')),{code:'failed-precondition',message:/no clasificada/});
      assert.equal(await present('asignaturas/OTRA'),true);
      return 'La presencia de una colección no clasificada no se trata como ausencia de dependencias.';
    });
    await check('C05-UI-SRV01-CONSULTA-Y-CONFIRMACION-CONCURRENTE',async()=>{
      const id='aviso-ficticio',operationId=receiptId(id);
      await Promise.all([set('notificaciones/'+id,{title:'Aviso ficticio',target:'SISTEMAS',emailRecipients:['demo@example.invalid'],createdAt:at}),
        set('r04_control/'+operationId,{kind:'LEGACY_MAIL',noticeId:id,status:'REQUIERE_REVISION',attemptId:'intento-ficticio',startedAt:at})]);
      const admin=await reconcile(principal,{action:'list'}),view=await reconcile({uid:'visor'},{action:'list'});
      assert.equal(admin.entries[0].destination,'demo@example.invalid');assert.equal(admin.entries[0].canResolve,true);
      assert.equal(view.entries[0].destination,null);assert.equal(view.entries[0].canResolve,false);
      const input={action:'resolve',kind:'LEGACY_MAIL',targetId:id,attempt:'intento-ficticio',outcome:'CONFIRMED',
        quiesced:true,reason:'Conciliación de prueba',evidence:'Recibo local de prueba 111'};
      await assert.rejects(reconcile({uid:'visor'},input),{code:'permission-denied'});
      await assert.rejects(reconcile(principal,{...input,evidence:''}),{code:'invalid-argument'});
      const results=await Promise.allSettled([reconcile(principal,input),reconcile(principal,{...input,outcome:'FAILED'})]);
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
      assert.equal((await db.collection('bitacora').where('operationId','==',operationId).get()).size,1);
      assert.equal((await reconcile(principal,{action:'list'})).entries[0].uncertain,false);
      return 'Consulta redactada, autorización y evidencia obligatorias; una sola resolución y una entrada de Bitácora.';
    });
  }finally{await deleteApp(app);}
},{realRules:true});
}catch(e){labError=e.message;console.error(e);}
const passed=cases.filter(c=>c.result==='PASS').length,output=join(folder,'server-results.json');
await writeFile(output,JSON.stringify({sha,passed,failed:cases.length-passed,labError,cases},null,2)+'\n');
console.log(JSON.stringify({sha,passed,failed:cases.length-passed,output}));process.exitCode=passed===8&&!labError?0:1;
