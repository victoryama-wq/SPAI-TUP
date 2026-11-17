import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {root,config,isolatedTest,localEnvironment} from '../local/config.mjs';
import {fixtures} from '../local/fixtures.mjs';

assert.ok(isolatedTest && process.env.SPAI_R04_HISTORY_GUARD_TEST==='true');
assert.equal(config.projectId,'demo-spai-tup');assert.equal(config.firestore,24080);
const hub=await fetch('http://127.0.0.1:26400/emulators',{signal:AbortSignal.timeout(7000)}).then(r=>r.json());
assert.equal(hub.firestore?.host,'127.0.0.1');assert.equal(hub.firestore?.port,26080);
assert.ok(!hub.auth&&!hub.functions&&!hub.storage);
Object.assign(process.env,localEnvironment(),{FIRESTORE_EMULATOR_HOST:'127.0.0.1:26080'});
const req=createRequire(resolve(root,'functions/package.json'));
const app=req('firebase-admin').initializeApp({projectId:config.projectId},'r04-history-guard');
const {getFirestore}=req('firebase-admin/firestore'),{createCycleService}=req('./cycles/service');
const run='r04-history-guard-'+randomUUID().slice(0,8), baseline=process.argv.includes('--baseline');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const sys={uid:'demo-sistemas'},cycleId='older',cycleCode='26-2',fence='r04_control/asignaciones';
const latest={code:'27-1',status:'Cerrado',revision:1},older={code:cycleCode,status:'Cerrado',revision:1};
const byCollection={
  recuperacion_asignaciones:{assignmentId:'fixture-a',snapshot:{cycle:cycleCode},state:'RECOVERABLE'},
  solicitudes_baja_r04:{assignmentId:'fixture-a',cycle:cycleCode,status:'APROBADA'},
  retiros_moodle_r04:{assignmentId:'fixture-a',cycle:cycleCode,status:'PENDING'},
};
const paths=Object.keys(byCollection),profile=fixtures().find(x=>x.path==='usuarios/demo-sistemas').data;
const command=(id=cycleId)=>({action:'purge',cycleId:id,expectedRevision:1,operationId:randomUUID(),reason:'Diagnóstico ficticio de protección R04'});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const wait=async promise=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('No se alcanzó la barrera de prueba')),15000);})]);}finally{clearTimeout(timer);}};
const read=async (db,path)=>(await db.doc(path).get()).data();
async function prepare(suffix,selected=[]){
  const name=run+'-'+suffix,db=getFirestore(app,name);
  assert.equal(db.databaseId,name);assert.equal((await db.listCollections()).length,0);
  await db.runTransaction(async tx=>{
    tx.create(db.doc('usuarios/'+sys.uid),profile);
    tx.create(db.doc('ciclos/'+cycleId),older);tx.create(db.doc('ciclos/latest'),latest);
    tx.create(db.doc(fence),{kind:'fixture'});
    for(const c of selected)tx.create(db.doc(c+'/fixture'),byCollection[c]);
  });return db;
}
async function auditState(db,c,n){
  const op=sys.uid+'_'+c.operationId;
  for(const path of ['operaciones_ciclo/'+op,'bitacora/ciclo_'+op,'eventos_ciclo/'+op,'ciclos_retirados/code_'+cycleCode,'ciclos_retirados/id_'+cycleId]){
    assert.equal((await db.doc(path).get()).exists,n===1,path);
  }
  assert.deepEqual(await read(db,'ciclos/latest'),latest);
}
function wrap(db,intercept){
  return new Proxy(db,{get(target,key){
    if(key==='runTransaction')return callback=>target.runTransaction(tx=>callback(new Proxy(tx,{get(real,method){
      if(method==='get')return ref=>intercept(real,ref);
      const v=Reflect.get(real,method,real);return typeof v==='function'?v.bind(real):v;
    }})));
    const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
  }});
}
async function fixtureWriter(db,{started,entered,release}={}){
  return db.runTransaction(async tx=>{
    started?.resolve();await tx.get(db.doc(fence));
    const [cycle,tombstone]=await tx.getAll(db.doc('ciclos/'+cycleId),db.doc('ciclos_retirados/code_'+cycleCode));
    if(!cycle.exists||tombstone.exists)throw Error('CICLO_NO_DISPONIBLE');
    tx.create(db.doc('recuperacion_asignaciones/racing'),byCollection.recuperacion_asignaciones);
    tx.set(db.doc(fence),{kind:'fictional-concurrent-writer'});
    entered?.resolve();if(release)await wait(release.promise);
  });
}
const results=[],report=(id,result,detail)=>{results.push({id,result,detail});console.log(JSON.stringify(results.at(-1)));};
try{
  for(const [index,selected] of [...paths.map(c=>[c]),paths].entries()){
    const db=await prepare('deps-'+index,selected),c=command(),service=createCycleService(db);
    if(baseline){
      const receipt=await service.execute(sys,c);assert.equal(receipt.status,'ELIMINADO');
      assert.equal(await read(db,'ciclos/'+cycleId),undefined);await auditState(db,c,1);
    }else{
      await assert.rejects(()=>service.execute(sys,c),e=>e.code==='failed-precondition'&&e.message.includes('CICLO_CON_DEPENDENCIAS')&&selected.every(s=>e.message.includes(s)));
      assert.deepEqual(await read(db,'ciclos/'+cycleId),older);await auditState(db,c,0);
    }
    for(const path of selected)assert.deepEqual(await read(db,path+'/fixture'),byCollection[path]);
    report('DEPENDENCIA-'+(index+1),baseline?'FAIL_CONTRATO':'PASS',{selected,cyclePreserved:!baseline,dependenciesPreserved:true});
  }
  if(!baseline){
    const empty=await prepare('empty'),emptyOp=command(),service=createCycleService(empty);
    await assert.rejects(()=>service.execute(sys,command('latest')),/Se conserva el último histórico/);
    const removed=await service.execute(sys,emptyOp);
    assert.equal(removed.status,'ELIMINADO');assert.deepEqual(await service.execute(sys,emptyOp),removed);
    assert.equal(await read(empty,'ciclos/'+cycleId),undefined);await auditState(empty,emptyOp,1);
    assert.equal((await empty.collection('bitacora').get()).size,1);
    report('CONTROL-VACIO-Y-ULTIMO','PASS','Sólo histórico anterior vacío eliminado; último protegido; reintento sin duplicados.');

    const writerWins=await prepare('writer-wins'),c1=command(),entered=deferred(),release=deferred(),purgeEntered=deferred();
    const first=fixtureWriter(writerWins,{entered,release});await wait(entered.promise);
    const wrapped1=wrap(writerWins,(tx,ref)=>{if(ref.path===fence)purgeEntered.resolve();return tx.get(ref);});
    const after=assert.rejects(()=>createCycleService(wrapped1).execute(sys,c1),/CICLO_CON_DEPENDENCIAS/);
    try{await wait(purgeEntered.promise);}finally{release.resolve();}
    await Promise.all([first,after]);
    assert.deepEqual(await read(writerWins,'ciclos/'+cycleId),older);
    assert.deepEqual(await read(writerWins,'recuperacion_asignaciones/racing'),byCollection.recuperacion_asignaciones);
    await auditState(writerWins,c1,0);
    report('CARRERA-DEPENDENCIA-PRIMERO','PASS','Escritura concurrente gana; se conserva el ciclo y la dependencia.');

    const purgeWins=await prepare('purge-wins'),c2=command(),afterScan=deferred(),releasePurge=deferred(),writerStarted=deferred();
    const wrapped2=wrap(purgeWins,async(tx,ref)=>{
      const result=await tx.get(ref);
      if(ref.path==='retiros_moodle_r04'){afterScan.resolve();await wait(releasePurge.promise);}
      return result;
    });
    const firstPurge=createCycleService(wrapped2).execute(sys,c2);await wait(afterScan.promise);
    const late=assert.rejects(()=>fixtureWriter(purgeWins,{started:writerStarted}),/CICLO_NO_DISPONIBLE/);
    try{await wait(writerStarted.promise);}finally{releasePurge.resolve();}
    const [purged]=await Promise.all([firstPurge,late]);assert.equal(purged.status,'ELIMINADO');
    assert.equal(await read(purgeWins,'recuperacion_asignaciones/racing'),undefined);
    assert.equal(await read(purgeWins,'ciclos/'+cycleId),undefined);await auditState(purgeWins,c2,1);
    report('CARRERA-PURGA-PRIMERO','PASS','Baja autorizada gana; el escritor ficticio se rechaza sin crear un huérfano.');
  }
  console.log(JSON.stringify({sha,run,mode:baseline?'BASELINE':'FIXED',cases:results.length,
    passed:results.filter(x=>x.result==='PASS').length,contractFailures:results.filter(x=>x.result==='FAIL_CONTRATO').length}));
}finally{await app.delete();}
