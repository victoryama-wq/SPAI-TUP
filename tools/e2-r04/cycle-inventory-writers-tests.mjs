// Diagnostic only: two isolated modes, no application route or C05 retirement.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {root,config,isolatedTest,localEnvironment} from '../local/config.mjs';
import {fixtures} from '../local/fixtures.mjs';

assert.ok(isolatedTest && process.env.SPAI_R04_INVENTORY_TEST==='true');
assert.equal(config.projectId,'demo-spai-tup');
const hub=await fetch('http://127.0.0.1:26400/emulators',{signal:AbortSignal.timeout(7000)}).then(r=>r.json());
assert.equal(hub.firestore?.host,'127.0.0.1');assert.equal(hub.firestore?.port,26080);
assert.ok(!hub.auth&&!hub.functions&&!hub.storage);
Object.assign(process.env,localEnvironment(),{FIRESTORE_EMULATOR_HOST:'127.0.0.1:26080'});
const req=createRequire(resolve(root,'functions/package.json'));
const admin=req('firebase-admin'),{getFirestore,FieldPath}=req('firebase-admin/firestore');
const {createCycleService}=req('./cycles/service'),{createR04Service,loadedRecoveryId}=req('./r04/service');
const app=admin.initializeApp({projectId:config.projectId},'r04-inventory-writers');
const run='r04-inventory-'+randomUUID().slice(0,8);
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const target='27-1',other='27-2',group=target+' ADM 11 01',newGroup=other+' ADM 11 01';
const sys={uid:'demo-sistemas'},coord={uid:'demo-coord-a'};
const fixture=path=>fixtures().find(d=>d.path===path).data;
const privateCollections=['recuperacion_asignaciones','solicitudes_baja_r04','retiros_moodle_r04'];
const get=async(db,p)=>(await db.doc(p).get()).data();
async function prepare(suffix,docs){
  const name=run+'-'+suffix,db=getFirestore(app,name);
  assert.equal(db.databaseId,name);assert.equal((await db.listCollections()).length,0);
  for(let i=0;i<docs.length;i+=100){
    const batch=db.batch();for(const [path,data] of docs.slice(i,i+100))batch.create(db.doc(path),data);await batch.commit();
  }
  return db;
}
const command=(action,fields={})=>({action,operationId:randomUUID(),reason:'Comprobación ficticia aislada C05',...fields});
const cycle=(action,revision)=>command(action,{cycleId:'older',expectedRevision:revision});
const profileRows=[sys,coord].map(a=>['usuarios/'+a.uid,fixture('usuarios/'+a.uid)]);
const assignment=(id,status)=>({...fixture('asignaciones/demo-asignacion-a'),moodleId:id,normalizedMoodleId:id,revision:1,status});
const reqPath=id=>'solicitudes_baja_r04/'+id;
const resolveCommand=async(db,rid,decision)=>{
  const r=await get(db,reqPath(rid)),a=await get(db,'asignaciones/'+r.assignmentId);
  return command('r04.delete.resolve',{targetId:rid,expectedRevision:r.revision,expectedAssignmentRevision:a.revision,
    payload:{decision,confirmed:true,simulated:true,result:decision==='FOLLOW_UP'?'PENDIENTE_VERIFICACION_RETIRO':'NO_EXISTE_MOODLE'}});
};
const loaded=id=>command('r04.delete.loaded',{targetId:id,expectedRevision:1,payload:{confirmed:true,expectedCycleRevision:1}});
const request=id=>command('r04.delete.request',{targetId:id,expectedRevision:1,payload:{}});
const confirm=id=>command('r04.moodleRetirement.confirm',{targetId:id,expectedRevision:1,payload:{confirmed:true,simulated:true}});
const cases=[],pass=(id,detail)=>{cases.push({id,result:'PASS',detail});console.log(JSON.stringify(cases.at(-1)));};

async function testRestoreRace(){
  const docs=[...profileRows,['ciclos/older',{code:target,status:'Captura',revision:1}],['ciclos/latest',{code:other,status:'Cerrado',revision:1}],
    ['grupos/target',{cycleCode:target,fullGroup:group,programAbbreviation:'ADM',status:'Activo',modality:'Escolarizado'}],
    ['asignaturas/DEMO101',fixture('asignaturas/DEMO101')],['docentes/demo-docente-1',fixture('docentes/demo-docente-1')],
    ['asignaciones/original',assignment('restore-race','EN_REVISION')],['asignaciones/closed-original',assignment('closed-restore-race','EN_REVISION')]];
  const db=await prepare('restore-race',docs),r04=createR04Service(db),cycles=createCycleService(db);
  for(const id of ['original','closed-original']){
    const r=await r04.execute(coord,request(id));await r04.execute(sys,await resolveCommand(db,r.requestId,'APPROVE'));
  }
  const find=async id=>(await db.collection('recuperacion_asignaciones').where('assignmentId','==',id).get()).docs[0].id;
  const makeRestore=async rid=>{
    const d=await r04.recoveryDetail(sys,{targetId:rid});
    return command('r04.assignment.restore',{targetId:rid,expectedRevision:d.record.revision,
      expectedAssignmentRevision:d.record.snapshot.revision,
      payload:{generation:d.record.generation,archiveHash:d.archiveHash,expectedCycleRevision:d.cycleRevision,confirmed:true}});
  };
  const a=await find('original'), b=await find('closed-original');
  const restoreOpen=await makeRestore(a);
  let [p,w]=await Promise.allSettled([cycles.execute(sys,cycle('purge',1)),r04.execute(sys,restoreOpen)]);
  assert.equal(p.status,'rejected');assert.match(p.reason.message,/Solo puede eliminarse.*Cerrado/);
  assert.equal(w.status,'fulfilled',String(w.reason));assert.equal(w.value.state,'CONFIRMED');
  assert.equal((await get(db,'asignaciones/original')).status,'EN_REVISION');
  assert.equal((await get(db,'recuperacion_asignaciones/'+a)).state,'RESTORED');
  assert.equal((await get(db,'ciclos/older')).status,'Captura');
  pass('RESTORE-RACE-01','Captura: restauración real gana; purge se deniega y se conserva la raíz.');
  await cycles.execute(sys,cycle('closeCapture',1));await cycles.execute(sys,cycle('close',2));
  const frozen=await get(db,'recuperacion_asignaciones/'+b);
  const restoreClosed=await makeRestore(b);
  [p,w]=await Promise.allSettled([cycles.execute(sys,cycle('purge',3)),r04.execute(sys,restoreClosed)]);
  assert.equal(p.status,'rejected');assert.match(p.reason.message,/CICLO_CON_DEPENDENCIAS/);
  assert.equal(w.status,'rejected');assert.match(w.reason.message,/CAPTURA_BLOQUEADA/);
  assert.equal(await get(db,'asignaciones/closed-original'),undefined);
  assert.deepEqual(await get(db,'recuperacion_asignaciones/'+b),frozen);
  assert.equal((await get(db,'ciclos/older')).status,'Cerrado');
  assert.equal(await get(db,'ciclos_retirados/code_'+target),undefined);
  pass('RESTORE-RACE-02','Histórico con archivo: se deniegan restauración y purge; nada queda huérfano.');
  const empty=await prepare('restore-empty',[...profileRows,['ciclos/older',{code:target,status:'Cerrado',revision:1}],['ciclos/latest',{code:other,status:'Cerrado',revision:1}]]);
  [p,w]=await Promise.allSettled([createCycleService(empty).execute(sys,cycle('purge',1)),createR04Service(empty).execute(sys,command('r04.assignment.restore',{
    targetId:'absent',expectedRevision:1,expectedAssignmentRevision:1,
    payload:{generation:'absent',archiveHash:'absent',expectedCycleRevision:1,confirmed:true},
  }))]);
  assert.equal(p.status,'fulfilled');assert.equal(p.value.status,'ELIMINADO');
  assert.equal(w.status,'rejected');assert.equal(w.reason.code,'not-found');
  assert.equal((await empty.collection('asignaciones').get()).size,0);
  assert.equal((await empty.collection('recuperacion_asignaciones').get()).size,0);
  assert.equal((await get(empty,'ciclos/latest')).code,other);
  pass('RESTORE-RACE-03','Histórico vacío: purge válido; restauración concurrente sin archivo no crea registros.');
}

// Prototype inventory for this rehearsal's explicitly supported shapes only.
const kinds=['ciclos','grupos','asignaciones','solicitudes_compartidas','solicitudes_sistemas','ligas_meet','notificaciones','eventos_r03','bitacora',...privateCollections,'programas'];
const matches=cycles=>cycles.includes(target);
const unique=values=>[...new Set(values.filter(Boolean))];
async function scan(db,size=19){
  const unknown=(await db.listCollections()).map(c=>c.id).filter(k=>!kinds.includes(k));
  const observed=await db.runTransaction(async tx=>{
    const rows=new Map(),pages={};
    for(const k of kinds){
      let last;pages[k]=0;
      for(;;){
        let query=db.collection(k).orderBy(FieldPath.documentId()).limit(size);
        if(last)query=query.startAfter(last);
        const s=await tx.get(query);
        if(s.empty)break;
        pages[k]++;
        for(const d of s.docs){assert.ok(!rows.has(d.ref.path),'Duplicate cursor output');rows.set(d.ref.path,d.data());}
        if(s.size<size)break;
        last=s.docs.at(-1);
      }
    }
    return {rows,pages};
  },{readOnly:true});
  const {rows,pages}=observed,byGroup=new Map(),blocks={},exclusive=[],preserved=[];
  const note=(p,reason)=>{blocks[p]??=[];if(!blocks[p].includes(reason))blocks[p].push(reason);};
  for(const k of unknown)note(k,'COLECCION_NO_CLASIFICADA');
  for(const [path,g] of rows)if(path.startsWith('grupos/')){
    const previous=byGroup.get(g.fullGroup);
    if(previous){note(path,'GRUPO_AMBIGUO');note(previous.path,'GRUPO_AMBIGUO');}
    else byGroup.set(g.fullGroup,{path,cycle:g.cycleCode});
  }
  const edge=(path,facts,missing,declared)=>{
    const cycles=unique(facts);
    if(matches(cycles)&&(cycles.length>1||missing))note(path,cycles.length>1?'VINCULO_CRUZADO':'REFERENCIA_INCOMPLETA');
    else if(matches(cycles)&&declared!==false)exclusive.push(path);
    else preserved.push(path);
  };
  const assignCycle=id=>rows.get('asignaciones/'+id)?.cycle;
  const entityCycle=(entity,id)=>{
    if(!kinds.includes(entity)||!id)return undefined;
    const record=rows.get(entity+'/'+id);
    if(!record)return undefined;
    return entity==='grupos'?record.cycleCode:entity==='ciclos'?record.code:entity==='recuperacion_asignaciones'?record.snapshot?.cycle:record.cycle;
  };
  const groupFacts=names=>names.filter(Boolean).map(n=>byGroup.get(n)?.cycle);
  for(const [p,d] of rows){
    const k=p.split('/')[0];
    if(k==='programas'){preserved.push(p);continue;}
    if(k==='grupos'||k==='ciclos'){edge(p,[k==='grupos'?d.cycleCode:d.code],false);continue;}
    if(k==='asignaciones'||k==='recuperacion_asignaciones'){
      const a=k==='asignaciones'?d:d.snapshot||{};
      const groups=groupFacts([a.group,...(a.sharedGroups||[])]);
      const parent=a.sourceAssignmentId?assignCycle(a.sourceAssignmentId):null;
      edge(p,[a.cycle,...groups,parent],!a.cycle||!a.group||groups.some(v=>!v)||Boolean(a.sourceAssignmentId&&!parent));continue;
    }
    if(k==='ligas_meet'){
      const linked=assignCycle(d.assignmentId);
      edge(p,[d.cycle,linked],!linked||p!=='ligas_meet/'+d.assignmentId);continue;
    }
    if(k==='solicitudes_compartidas'||k==='solicitudes_sistemas'){
      const ids=[d.sourceAssignmentId,d.destinationAssignmentId,d.idCorrection?.assignmentId].filter(Boolean);
      const groups=groupFacts([d.sourceGroup,d.destinationGroup]);
      const refs=ids.map(assignCycle);
      edge(p,[d.cycle,d.targetCycle,...groups,...refs],groups.some(x=>!x)||refs.some(x=>!x));continue;
    }
    if(k==='notificaciones'){
      const event=d.r03EventId?rows.get('eventos_r03/'+d.r03EventId):null;
      const linked=entityCycle(d.entity,d.entityId);
      const viaEvent=event?.cycle||entityCycle(event?.entity,event?.entityId);
      edge(p,[d.cycle,linked,viaEvent],Boolean(d.r03EventId&&!event||d.entityId&&!linked));continue;
    }
    if(k==='bitacora'||k==='eventos_r03'){
      const linked=entityCycle(d.entity,d.entityId);
      const changes=(d.changes||[]).flatMap(c=>[c.before?.cycle,c.after?.cycle,entityCycle(c.collection,c.id)]);
      edge(p,[d.cycle,d.metadata?.cycle,linked,...changes],false,k==='bitacora');continue;
    }
    edge(p,[d.cycle,assignCycle(d.assignmentId)],false);
  }
  return {rows,pages,exclusive:exclusive.filter(p=>!blocks[p]),preserved,blocks,ready:Object.keys(blocks).length===0};
}

try{
  if(process.argv.includes('--restore-race-only')){
    await testRestoreRace();
    console.log(JSON.stringify({sha,run,passed:cases.length,demoWritten:false,retirementEnabled:false}));
  }else{
  const db=await prepare('writers',[...profileRows,
    ['ciclos/older',{code:target,status:'Captura',revision:1}],['ciclos/latest',{code:other,status:'Cerrado',revision:1}],
    ['grupos/target',{cycleCode:target,fullGroup:group,programAbbreviation:'ADM',status:'Activo',modality:'Escolarizado'}],
    ...['approve','reject','follow'].map(id=>['asignaciones/'+id,assignment(id,'EN_REVISION')]),
    ['asignaciones/loaded',assignment('loaded','CARGADO_MOODLE')],
  ]);
  const r04=createR04Service(db), cycles=createCycleService(db), requests={};
  for(const id of ['approve','reject','follow']){
    const r=await r04.execute(coord,request(id));requests[id]=r.requestId;
    assert.equal((await get(db,reqPath(r.requestId))).status,'PENDIENTE');
  }
  const approval=await resolveCommand(db,requests.approve,'APPROVE');
  await r04.execute(sys,approval);assert.equal((await get(db,reqPath(requests.approve))).status,'APROBADA');
  assert.equal(await get(db,'asignaciones/approve'),undefined);
  const archives=await db.collection('recuperacion_asignaciones').where('assignmentId','==','approve').get();
  assert.equal(archives.size,1);assert.equal(archives.docs[0].data().snapshot.cycle,target);
  pass('WRITER-01','r04.delete.request y APPROVE reales crean solicitud y archivo del ciclo.');
  await r04.execute(sys,loaded('loaded'));
  const rid=loadedRecoveryId('loaded',1);
  assert.equal((await get(db,'recuperacion_asignaciones/'+rid)).snapshot.cycle,target);
  assert.equal((await get(db,'retiros_moodle_r04/'+rid)).status,'PENDING');
  pass('WRITER-02','r04.delete.loaded real crea archivo y seguimiento del mismo ciclo.');
  await cycles.execute(sys,cycle('closeCapture',1));await cycles.execute(sys,cycle('close',2));
  assert.equal((await get(db,'ciclos/older')).status,'Cerrado');
  for(const [id,writer,want] of [
    ['FOLLOW_UP',await resolveCommand(db,requests.follow,'FOLLOW_UP'),'PENDIENTE'],
    ['REJECT',await resolveCommand(db,requests.reject,'REJECT'),'RECHAZADA'],
    ['CONFIRM',confirm(rid),'CONFIRMED'],
  ]){
    const c=cycle('purge',3);
    const [p,w]=await Promise.allSettled([cycles.execute(sys,c),r04.execute(sys,writer)]);
    assert.equal(p.status,'rejected');assert.equal(p.reason.code,'failed-precondition');assert.match(p.reason.message,/CICLO_CON_DEPENDENCIAS/);
    assert.equal(w.status,'fulfilled',String(w.reason));assert.equal(w.value.state,'CONFIRMED');
    assert.equal(await get(db,'ciclos_retirados/code_'+target),undefined);
    assert.equal((await get(db,'ciclos/older')).status,'Cerrado');
    assert.equal((await get(db,id==='CONFIRM'?'retiros_moodle_r04/'+rid:reqPath(id==='FOLLOW_UP'?requests.follow:requests.reject))).status,want);
    pass('WRITER-03-'+id,'Escritura real y purge concurrentes; bloqueo del retiro y dependencia conservada.');
  }
  const empty=await prepare('empty',[profileRows[0],profileRows[1],['ciclos/older',{code:target,status:'Cerrado',revision:1}],['ciclos/latest',{code:other,status:'Cerrado',revision:1}]]);
  const e=createR04Service(empty),cy=createCycleService(empty);
  const [purged,racing]=await Promise.allSettled([cy.execute(sys,cycle('purge',1)),e.execute(sys,loaded('missing'))]);
  assert.equal(purged.status,'fulfilled');assert.equal(purged.value.status,'ELIMINADO');
  assert.equal(racing.status,'rejected');assert.equal(racing.reason.code,'failed-precondition');
  await assert.rejects(()=>e.execute(coord,request('missing')),{code:'failed-precondition'});
  await assert.rejects(()=>e.execute(sys,confirm('missing')),{code:'not-found'});
  assert.equal(await get(empty,'ciclos/older'),undefined);
  for(const k of privateCollections)assert.equal((await empty.collection(k).get()).size,0);
  pass('WRITER-04','Purge real gana con histórico vacío; comandos reales concurrente y posteriores no escriben dependencias huérfanas.');

  const only=[
    ['ciclos/older',{code:target}],['ciclos/latest',{code:other}],
    ['grupos/target',{fullGroup:group,cycleCode:target}],['grupos/latest',{fullGroup:newGroup,cycleCode:other}],
    ['asignaciones/base',{group,cycle:target}],['asignaciones/new',{group:newGroup,cycle:other}],
    ['solicitudes_sistemas/target',{cycle:target,idCorrection:{assignmentId:'base'}}],
    ['ligas_meet/base',{cycle:target,assignmentId:'base'}],
    ['eventos_r03/target',{entity:'asignaciones',entityId:'base',cycle:target}],
    ['notificaciones/target',{entity:'asignaciones',entityId:'base',r03EventId:'target'}],
    ['bitacora/target',{entity:'asignaciones',entityId:'base',metadata:{cycle:target}}],
    ['programas/ADM',{code:'ADM'}],
    ...Array.from({length:221},(_,i)=>['notificaciones/fixture-'+String(i).padStart(3,'0'),{entity:'asignaciones',entityId:'new'}]),
  ];
  const clean=await prepare('clean',only),a=await scan(clean);
  assert.equal(a.ready,true);assert.equal(a.rows.size,only.length);assert.equal(a.pages.notificaciones,12);
  assert.ok(a.exclusive.includes('notificaciones/target'));assert.ok(a.preserved.includes('programas/ADM'));
  assert.ok(a.exclusive.includes('ligas_meet/base')&&a.exclusive.includes('bitacora/target'));
  pass('INVENTORY-01','222 avisos enumerados en 12 páginas; la referencia válida de la última página no se perdió.');
  const ambiguous=await prepare('ambiguous',[...only,
    ['asignaciones/new-cross',{cycle:other,group:newGroup,sharedGroups:[group],sourceAssignmentId:'base'}],
    ['solicitudes_compartidas/mixed',{cycle:other,targetCycle:target,sourceAssignmentId:'new',destinationAssignmentId:'base'}],
    ['ligas_meet/orphan',{cycle:target,assignmentId:'missing'}],
    ['notificaciones/discordant',{entity:'asignaciones',entityId:'new',r03EventId:'target'}],
    ['bitacora/mixed',{cycle:target,changes:[{collection:'asignaciones',id:'new',after:{cycle:other}}]}],
    ['sin_regla/fixture',{cycle:target}],
  ]);
  const b=await scan(ambiguous);
  assert.equal(b.ready,false);
  assert.deepEqual(b.blocks,{
    sin_regla:['COLECCION_NO_CLASIFICADA'],
    'asignaciones/new-cross':['VINCULO_CRUZADO'],
    'solicitudes_compartidas/mixed':['VINCULO_CRUZADO'],
    'ligas_meet/orphan':['REFERENCIA_INCOMPLETA'],
    'notificaciones/discordant':['VINCULO_CRUZADO'],
    'bitacora/mixed':['VINCULO_CRUZADO'],
  });
  assert.ok(Object.keys(b.blocks).every(k=>!b.exclusive.includes(k)));
  assert.equal((await ambiguous.doc('asignaciones/new-cross').get()).exists,true);
  pass('INVENTORY-02','Referencias inversas de otro ciclo, mezcla, Meet huérfano, discordancia aviso/evento, bitácora mixta y colección desconocida bloquean inventario.');
  console.log(JSON.stringify({sha,run,passed:cases.length,demoWritten:false,retirementEnabled:false}));
  }
}finally{await app.delete();}
