// Narrow L03 regression: real R01 reductions, original sealed plan and engine.
// Owned fixture-only emulators; no workers, Auth service or accepted demo.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {root,withFirestoreLab,C05_FENCE} from './firestore-lab.mjs';
import {preparePlan} from './plan.mjs';
import {experimentalRetirement,securityReductionPaths} from './retire.mjs';
import {input,principal,profile,row,scenario,fields} from './fixtures.mjs';
import {fingerprint,interpret} from './wire.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const require=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app');
const {getFirestore}=installed('firebase-admin/firestore');
const {createSecurityService}=require('./security/service');
const P=require('./security/policy');
const parent=resolve(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'l03-engine-journal-'));
const version=sourceVersion(root),cases=[],only=process.argv[2]??null;let labError=null;
assert.ok(only===null||only==='L03-JOURNAL-05','Only the independent race case may be selected alone.');
const check=async(id,fn)=>{if(only&&id!==only)return;try{cases.push({id,status:'PASS',detail:await fn()});}catch(e){cases.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(cases.at(-1)));};
try{await withFirestoreLab(folder,async lab=>{
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
  const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'l03-engine-journal');
  const second={uid:'second-general'};
  const action=(name,target,op,expectedRevision=0)=>({action:name,targetId:target,operationId:op,expectedRevision,reason:'Prueba aislada de reducción de autoridad durante retiro'});
  async function seed(suffix){
    const name='c05-retire-journal-'+suffix,origin=lab.retirementSource(name),db=getFirestore(app,name);
    await origin.fixtures.write([...scenario(origin.read.namespace),
      row('usuarios/'+second.uid,{...profile,authUid:second.uid,name:'Segundo Sistemas ficticio',revision:0}),
      row('usuarios/journal-helper',{authUid:'journal-helper',name:'Auxiliar ficticio',baseRole:'ADMIN_OPERATIVO',status:'Activo',permissionSchemaVersion:2,revision:0,delegationId:'journal-grant'}),
      row('delegaciones/journal-grant',{userId:'journal-helper',status:'ACTIVE',revision:0,permissions:P.levels({ciclos:'EDIT'}),capabilities:['PURGE_CYCLE'],scope:P.scope({cycles:['*'],programs:['*']})}),
      row('asignaciones_roles/journal-assignment',{userId:'coord-ficticio',status:'ACTIVE',revision:0,assignedByDelegationId:'journal-grant',reviewStatus:'NOT_REQUIRED'}),
    ]);
    const bundle=await preparePlan({source:origin.read,destination:lab.target(name).destination,principal,input,outputRoot:folder,gitSha:version.head});
    assert.equal(bundle.manifest.state,'VERIFICADO_ENSAYO_LOCAL',JSON.stringify(bundle.manifest.blockers));
    const executor=experimentalRetirement(origin.retirement,bundle),service=createSecurityService(db);
    await executor.start(principal);
    return {origin,bundle,executor,service,db};
  }
  try{
    let context;
    await check('L03-JOURNAL-01',async()=>{
      context=await seed('resume');const {origin,executor,service,bundle}=context;
      await service.execute(second,action('deleteUser',principal.uid,'inactive-original'));
      const before=await origin.read.get(C05_FENCE);
      await assert.rejects(executor.advance(principal,0),{code:'PERMISO_PLAN'});
      const receipt=await executor.advance(second,0);
      const after=await origin.read.get(C05_FENCE),status=await executor.status(second);
      assert.deepEqual(after.fields.securityReductions,before.fields.securityReductions);
      assert.equal(status.actor.uid,principal.uid);assert.equal(receipt.actor.uid,second.uid);
      assert.equal(status.planSha,fingerprint(bundle.manifest));assert.equal(status.copySha,bundle.manifest.artifact.sha256);
      return 'Revocación real deniega al iniciador; segundo Sistemas reanuda el mismo manifiesto, copia y trabajo, conservando el diario.';
    });
    await check('L03-JOURNAL-02',async()=>{
      const {origin,executor,service}=context;
      const command=action('revokeDelegation','journal-grant','revoke-helper');
      await service.execute(second,command);await service.execute(second,command);
      const fence=await origin.read.get(C05_FENCE),journal=interpret(fence.fields).securityReductions;
      assert.equal(journal.length,2);
      assert.ok(journal[1].paths.includes('revisiones_roles/journal-grant_journal-assignment'));
      let status=await executor.status(second);
      while(status.status==='EN_RETIRO'){await executor.advance(second,status.cursor);status=await executor.status(second);}
      assert.equal(status.slotReleased,true);
      assert.deepEqual((await origin.read.get(C05_FENCE)).fields.securityReductions,fence.fields.securityReductions);
      for(const entry of journal) for(const path of entry.paths)assert.ok(await origin.read.get(path),path);
      assert.ok(await origin.read.get('ciclos/a-ultimo'));assert.equal(await origin.read.get('ciclos/z-anterior'),undefined);
      return 'Revocación de delegación y roles derivados conserva exactamente sus registros; reintento no duplica el diario; retiro finaliza sin destruir evidencia.';
    });
    await check('L03-JOURNAL-03',async()=>{
      const {origin,bundle,db}=context,cut=await origin.read.scan(),seen=new Map(cut.rows.map(r=>[r.path,r]));
      const fence=seen.get(C05_FENCE),valid=securityReductionPaths(fence,bundle.manifest,seen);
      assert.ok(valid.has('usuarios/'+principal.uid));
      const mutate=(fn)=>{const copy=structuredClone(fence),d=interpret(copy.fields);fn(d);copy.fields=fields(d);return copy;};
      for(const bad of [
        mutate(d=>d.securityReductions[0].paths.push('asignaciones/base')),
        mutate(d=>d.securityReductions[0].paths.push('usuarios/inventado')),
        mutate(d=>d.securityReductions[0].action='grantDelegation'),
        mutate(d=>d.securityReductions.push(d.securityReductions[0])),
      ])assert.throws(()=>securityReductionPaths(bad,bundle.manifest,seen),{code:'DIARIO_REVOCACION_INVALIDO'});
      const changedManifest=structuredClone(bundle.manifest);
      changedManifest.entries.find(e=>e.path==='usuarios/'+principal.uid).classification='ARCHIVAR';
      assert.throws(()=>securityReductionPaths(fence,changedManifest,seen),{code:'DIARIO_REVOCACION_INVALIDO'});
      const altered=new Map(seen),profileRow=structuredClone(seen.get('usuarios/'+principal.uid));
      profileRow.fields.status={stringValue:'Activo'};altered.set(profileRow.path,profileRow);
      assert.throws(()=>securityReductionPaths(fence,bundle.manifest,altered),{code:'DIARIO_REVOCACION_INVALIDO'});
      assert.equal((await db.doc('usuarios/'+principal.uid).get()).data().status,'Inactivo');
      return 'Rutas arbitrarias, concesiones, duplicados, ARCHIVAR y alteración posterior rechazados por el validador; controles positivos sobre diario real.';
    });
    await check('L03-JOURNAL-04',async()=>{
      const {origin,executor}=await seed('outside');
      await origin.fixtures.profiles([row('usuarios/'+second.uid,{...profile,authUid:second.uid,name:'Alteración sin diario'})]);
      await assert.rejects(executor.advance(principal,0),{code:'ORIGEN_CAMBIO'});
      assert.equal((await executor.status(principal)).cursor,0);
      assert.ok(await origin.read.get('ciclos/z-anterior'));
      return 'Cambio global no registrado bloquea el lote; ya no existe excepción general para usuarios/*.';
    });
    await check('L03-JOURNAL-05',async()=>{
      const {origin,executor,service}=await seed('race');
      await assert.rejects(executor.advance(principal,0,{beforeCommit:()=>service.execute(second,action('deleteUser',principal.uid,'revoke-at-commit'))}),{code:'PERMISO_PLAN'});
      assert.equal((await executor.status(second)).cursor,0);
      assert.ok(await origin.read.get('ciclos/z-anterior'));
      const replayBefore=(await origin.read.scan()).rows.filter(r=>r.path.startsWith('r04_control/c05-laboratory-receipt-'));
      assert.equal(replayBefore.length,0);
      const receipt=await executor.advance(second,0);
      assert.equal(receipt.cursor,1);
      assert.equal((await executor.status(second)).actor.uid,principal.uid);
      return 'Revocación real entre comprobación y commit no permite un lote obsoleto; otro actor autorizado reanuda el mismo trabajo.';
    });
  }finally{await deleteApp(app);}
});}catch(e){labError=e.stack;console.error(e);}
const result={version,command:'node tools/e2-r04/c05-plan/retirement-security-journal-tests.mjs'+(only?' '+only:''),scope:'Real R01 reduction commands + C05 retirement, owned fixtures only',cases,labError,passed:cases.filter(c=>c.status==='PASS').length};
await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({folder,passed:result.passed,failed:cases.filter(c=>c.status==='FAIL').length,labError}));
process.exitCode=result.passed===(only?1:5)&&!labError?0:1;
