// Directed actual R01-service regression for the L03 retirement barrier.
// Only an owned empty Firestore lab; no Auth deletion or notification workers.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {root,withFirestoreLab,C05_FENCE} from './firestore-lab.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const require=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=installed('firebase-admin/app');
const {getFirestore}=installed('firebase-admin/firestore');
const {createSecurityService}=require('./security/service');
const {guardedSecurityRevocation}=require('./cycles/retirement-fence');
const P=require('./security/policy');
const parent=resolve(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,'l03-revocation-'));
const cases=[];let labError=null;
const check=async(id,fn)=>{try{cases.push({id,status:'PASS',detail:await fn()});}catch(e){cases.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(cases.at(-1)));};
try{await withFirestoreLab(folder,async lab=>{
  const database='c05-retire-security-revocation',origin=lab.retirementSource(database);
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
  const app=initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'l03-security-revocation');
  const db=getFirestore(app,database),service=createSecurityService(db);
  const general=uid=>({id:uid,authUid:uid,name:'Sistemas '+uid,baseRole:'ADMIN_GENERAL',status:'Activo',permissionSchemaVersion:2,revision:0});
  const helper=(uid,grant)=>({...general(uid),baseRole:'ADMIN_OPERATIVO',delegationId:grant});
  const grant=(uid)=>({userId:uid,status:'ACTIVE',revision:0,permissions:P.levels({ciclos:'EDIT'}),capabilities:['PURGE_CYCLE','RECOVER_DELETED_RECORDS'],scope:P.scope({cycles:['*'],programs:['*']})});
  const read=async path=>(await db.doc(path).get()).data();
  const action=(name,target,op,expectedRevision=0)=>({action:name,targetId:target,operationId:op,expectedRevision,reason:'Prueba local de revocación durante retiro'});
  try{
    assert.equal((await db.listCollections()).length,0);
    await db.runTransaction(async tx=>{
      tx.create(db.doc('usuarios/admin-a'),general('admin-a'));
      tx.create(db.doc('usuarios/admin-b'),general('admin-b'));
      tx.create(db.doc('usuarios/helper-a'),helper('helper-a','grant-a'));
      tx.create(db.doc('usuarios/helper-b'),helper('helper-b','grant-b'));
      tx.create(db.doc('delegaciones/grant-a'),grant('helper-a'));
      tx.create(db.doc('delegaciones/grant-b'),grant('helper-b'));
      tx.create(db.doc(C05_FENCE),{state:'LOCKED',token:'original-fixture-token'});
    });
    await check('L03-SEC-01',async()=>{
      const before=await origin.read.get(C05_FENCE);
      const result=await service.execute({uid:'admin-a'},action('deleteUser','admin-b','inactive-b'));
      assert.equal(result.action,'deleteUser');
      assert.equal((await read('usuarios/admin-b')).status,'Inactivo');
      assert.equal((await read('usuarios/admin-b')).authUid,'admin-b');
      assert.equal((await read(C05_FENCE)).state,'LOCKED');
      assert.deepEqual((await read(C05_FENCE)).securityReductions,[{action:'deleteUser',actorUid:'admin-a',targetId:'admin-b',operationId:'inactive-b',paths:[
        'bitacora/admin-a_inactive-b','eventos_seguridad/admin-a_inactive-b','operaciones_seguridad/admin-a_inactive-b','seguridad/control','usuarios/admin-b',
      ]}]);
      assert.notEqual((await origin.read.get(C05_FENCE)).updateTime,before.updateTime);
      await assert.rejects(origin.retirement.commit(before,'LOCKED',[],[]),e=>e.code==='FIRESTORE_FAILED_PRECONDITION');
      return 'Inactivación lógica autorizada, identidad conservada, cerca LOCKED mantenida y CAS anterior rechazado.';
    });
    await check('L03-SEC-02',async()=>{
      await assert.rejects(service.execute({uid:'admin-b'},action('revokeDelegation','grant-a','revoked-actor')),{code:'permission-denied'});
      await assert.rejects(service.execute({uid:'helper-a'},action('revokeDelegation','grant-b','helper-denied')),{code:'permission-denied'});
      assert.equal((await read('delegaciones/grant-a')).status,'ACTIVE');
      assert.equal((await read('delegaciones/grant-b')).status,'ACTIVE');
      assert.equal(await read('operaciones_seguridad/admin-b_revoked-actor'),undefined);
      assert.equal(await read('operaciones_seguridad/helper-a_helper-denied'),undefined);
      return 'Actor inactivado y auxiliar con EDIT/PURGE/recovery no adquieren autoridad de revocación.';
    });
    await check('L03-SEC-03',async()=>{
      const input=action('revokeDelegation','grant-a','revoke-a');
      const a=await service.execute({uid:'admin-a'},input);
      const b=await service.execute({uid:'admin-a'},input);
      assert.deepEqual(a,b);
      assert.equal((await read('delegaciones/grant-a')).status,'REVOKED');
      assert.deepEqual((await read('usuarios/helper-a')).capabilities,[]);
      assert.equal((await db.collection('bitacora').where('action','==','revokeDelegation').get()).size,1);
      assert.equal((await db.collection('eventos_seguridad').where('action','==','revokeDelegation').get()).size,1);
      const journal=(await read(C05_FENCE)).securityReductions;
      assert.equal(journal.length,2);
      assert.deepEqual(journal[1].paths,[
        'bitacora/admin-a_revoke-a','delegaciones/grant-a','eventos_seguridad/admin-a_revoke-a',
        'operaciones_seguridad/admin-a_revoke-a','seguridad/control','usuarios/helper-a',
      ]);
      return 'Revocación real R01 y reintento con mismo recibo, una bitácora y un evento; no se ejecutó trabajador.';
    });
    await check('L03-SEC-04',async()=>{
      await assert.rejects(service.execute({uid:'admin-a'},action('suspendDelegation','grant-b','stale',2)),{code:'aborted'});
      assert.equal((await read('delegaciones/grant-b')).status,'ACTIVE');
      await service.execute({uid:'admin-a'},action('suspendDelegation','grant-b','suspend-b'));
      assert.equal((await read('delegaciones/grant-b')).status,'SUSPENDED');
      assert.deepEqual((await read('usuarios/helper-b')).capabilities,[]);
      return 'Versión obsoleta rechazada; suspensión vigente reduce autoridad conservando la cerca.';
    });
    await check('L03-SEC-05',async()=>{
      for(const name of ['saveUser','grantDelegation','assignRole','applyInheritance']){
        await assert.rejects(service.execute({uid:'admin-a'},action(name,'helper-a','deny-'+name)),{code:'failed-precondition',message:/RETIRO_EN_CURSO/});
        assert.equal(await read('operaciones_seguridad/admin-a_deny-'+name),undefined);
      }
      let called=false;
      assert.throws(()=>guardedSecurityRevocation(db,'grantDelegation',()=>{called=true;}),{code:'invalid-argument'});
      assert.equal(called,false);
      return 'La excepción no reabre edición, concesiones, roles ni herencia, incluso mediante el ayudante interno.';
    });
    await check('L03-SEC-06',async()=>{
      await assert.rejects(service.execute({uid:'admin-a'},action('deleteUser','admin-a','self-denied')),{code:'permission-denied'});
      assert.equal((await read('usuarios/admin-a')).status,'Activo');
      assert.equal((await db.collection('usuarios').get()).docs.filter(s=>P.isGeneral(s.data())).length,1);
      assert.equal(await read('operaciones_seguridad/admin-a_self-denied'),undefined);
      return 'No permite auto-inactivación; se conserva el último ADMIN_GENERAL vinculado.';
    });
  }finally{await deleteApp(app);}
});}catch(e){labError=e.stack;console.error(e);}
const result={version:sourceVersion(root),scope:'R01 commands during local retirement LOCKED; owned emulator; no Auth/external workers',cases,labError,passed:cases.filter(c=>c.status==='PASS').length};
await writeFile(join(folder,'results.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({folder,passed:result.passed,failed:cases.filter(c=>c.status==='FAIL').length,labError}));
process.exitCode=result.passed===6&&!labError?0:1;
