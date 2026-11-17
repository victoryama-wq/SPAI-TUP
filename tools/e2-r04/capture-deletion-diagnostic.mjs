import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { config, isolatedTest, localEnvironment, password, root } from '../local/config.mjs';
import { fixtures } from '../local/fixtures.mjs';
import { classify } from '../e2-r02/rules-diagnostic/classifier.mjs';

assert.ok(isolatedTest && process.env.SPAI_R04_RULES_ISOLATED === 'true');
assert.equal(config.firestore, 24080);
assert.equal(config.auth, 25099);
Object.assign(process.env, localEnvironment(), { FIRESTORE_EMULATOR_HOST: '127.0.0.1:26080' });
const origin = 'http://127.0.0.1:26080', project = 'demo-spai-tup';
const require = createRequire(resolve(root, 'functions/package.json'));
const app = require('firebase-admin').initializeApp({ projectId: project }, 'capture-deletion-diagnostic');
const db = app.firestore(), snapshot = async path => (await db.doc(path).get()).data();
const rules = readFileSync(resolve(root, 'firestore.rules'), 'utf8');
const rulesApi = origin+'/emulator/v1/projects/'+project;
const base = origin+'/v1/projects/'+project+'/databases/(default)/documents';
const sha = execFileSync('git', ['rev-parse', 'HEAD'], {cwd:root, encoding:'utf8'}).trim();
const systems = fixtures().find(x=>x.path==='usuarios/demo-sistemas').data;
const teacher = fixtures().find(x=>x.path==='asignaciones/demo-asignacion-a').data;
const testRows = [];
function report(id, status, observed) {
  testRows.push({id,status,observed});
  console.log(JSON.stringify(testRows.at(-1)));
}
try {
  assert.equal((await db.listCollections()).length,0,'Instancia de Rules separada y vacía requerida.');
  const login = await fetch('http://127.0.0.1:25099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-spai-tup-not-a-real-key',{
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({email:'demo.sistemas@tecplayacar.edu.mx',password,returnSecureToken:true}),
    signal:AbortSignal.timeout(10000),
  }).then(r=>r.json());
  assert.equal(login.localId,'demo-sistemas');
  async function call(method,id,{reload=true,trace=true}={}) {
    if(reload){
      const loaded=await fetch(rulesApi+':securityRules',{method:'PUT',headers:{'content-type':'application/json'},
        body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}}),signal:AbortSignal.timeout(10000)});
      assert.equal(loaded.status,200);
    }
    const r=await fetch(base+'/asignaciones/'+id,{method,headers:{authorization:'Bearer '+login.idToken},signal:AbortSignal.timeout(10000)});
    return {response:{status:r.status,body:await r.json()},coverage:trace?await fetch(rulesApi+':ruleCoverage').then(r=>r.json()):null};
  }
  const doc=(id,extra={})=>({...teacher,status:'EN_CAPTURA',moodleId:id,normalizedMoodleId:id,cycle:'27-1',program:'ADM',group:'27-1 ADM 11 01',
    sourceAssignmentId:'',assignmentType:'REGULAR',shared:false,sharedGroups:[],sharedPrograms:[],pendingDeletionRequestId:null,revision:1,...extra});
  const child={program:'DER',group:'27-1 DER 11 01',status:'EN_REVISION',sourceAssignmentId:'legacy-base',shared:true};
  await db.runTransaction(async tx=>{
    for(const [path,data] of [
      ['usuarios/demo-sistemas',systems],
      ['ciclo_control/operativo',{state:'READY',code:'27-1',cycleId:'captura-ficticia',status:'Captura',specialsEnabled:false}],
      ['asignaciones/individual',doc('individual')],
      ['asignaciones/shared-canonical',doc('shared-canonical',{shared:true,sharedGroups:['27-1 DER 11 01'],sharedPrograms:['DER']})],
      ['asignaciones/legacy-base',doc('legacy-base',{shared:true})],
      ['asignaciones/legacy-child',doc('legacy-child',child)],
      ['asignaciones/closed-control',doc('closed-control')],
    ])tx.create(db.doc(path),data);
  });
  const archived=async()=> (await db.collection('recuperacion_asignaciones').get()).size;
  if(process.argv.includes('--fixed')){
    const positive=classify({...await call('GET','individual'),expected:'allow',operation:'get'});
    assert.equal(positive.status,'PASS');
    for(const id of ['individual','shared-canonical','legacy-base','legacy-child']){
      const before=await snapshot('asignaciones/'+id);
      const result=classify({...await call('DELETE',id),expected:'deny',operation:'delete',positive});
      assert.ok(before);assert.deepEqual(await snapshot('asignaciones/'+id),before);
      report('R04-CAPTURA-RULES-'+id,result.status,result.reason);
    }
    console.log(JSON.stringify({sha,emulator:origin,reviewDemoWritten:false,passed:testRows.filter(x=>x.status==='PASS').length,total:testRows.length}));
    process.exitCode=testRows.every(x=>x.status==='PASS')?0:1;
  }else{
  const positive=classify({...await call('DELETE','individual'),expected:'allow',operation:'delete'});
  assert.equal(positive.status,'PASS',JSON.stringify(positive));
  assert.equal(await snapshot('asignaciones/individual'),undefined);
  assert.equal(await archived(),0);
  report('R04-CAPTURA-01','FAIL_CONTRATO','Borrado directo aceptado; desapareció el activo sin crear copia privada.');

  const shared=await snapshot('asignaciones/shared-canonical');
  assert.deepEqual(shared.sharedGroups,['27-1 DER 11 01']);
  assert.equal(classify({...await call('DELETE','shared-canonical'),expected:'allow',operation:'delete'}).status,'PASS');
  assert.equal(await snapshot('asignaciones/shared-canonical'),undefined);
  assert.equal(await archived(),0);
  report('R04-CAPTURA-02','FAIL_CONTRATO','Desapareció la base canónica con su vínculo compartido, sin copia para recuperarlo.');

  const denial=classify({...await call('DELETE','legacy-child'),expected:'deny',operation:'delete',positive});
  assert.ok(await snapshot('asignaciones/legacy-child'));
  const outcomes=await Promise.all(['legacy-base','legacy-child'].map(id=>call('DELETE',id,{reload:false,trace:false})));
  assert.deepEqual(outcomes.map(x=>x.response.status),[200,403]);
  assert.equal(await snapshot('asignaciones/legacy-base'),undefined);
  assert.equal((await snapshot('asignaciones/legacy-child')).sourceAssignmentId,'legacy-base');
  assert.equal(await archived(),0);
  report('R04-CAPTURA-03','FAIL_CONTRATO',{concurrentHttp:[200,403],isolatedDeniedTrace:denial.status,
    state:'Base eliminada; derivada permanece apuntando a una base inexistente; sin copia privada.'});

  await db.doc('ciclo_control/operativo').update({status:'Captura cerrada'});
  const closed=classify({...await call('DELETE','closed-control'),expected:'deny',operation:'delete',positive});
  assert.ok(await snapshot('asignaciones/closed-control'));
  report('R04-CAPTURA-04',closed.status,{reason:closed.reason,assignmentUnchanged:true});
  console.log(JSON.stringify({sha,emulator:origin,reviewDemoWritten:false,cases:testRows.length,contractFailures:testRows.filter(x=>x.status==='FAIL_CONTRATO').length}));
  process.exitCode=testRows.every(x=>x.status==='PASS')?0:1;
  }
}finally{await app.delete();}
