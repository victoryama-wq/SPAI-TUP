// Tests only a new named emulator database and new fixture files. Never uses
// the default database or the custody directory of the user's demo.
import assert from 'node:assert/strict';
import {mkdir,copyFile,readFile,writeFile,mkdtemp,lstat,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {fixtureCycleDeletion} from './retired-fixture-delete.mjs';
const req=createRequire(resolve('C:/Users/Lizett Mendez/Documents/Codex/2026-07-30/hola-codex-continuaremos-el-proyecto-spai/SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const {initializeApp,deleteApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore');
const C=req(resolve('functions/r04/copy-coordination.js'));
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:60080';process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:61099';process.env.SPAI_LOCAL_MODE='true';
const fixture=JSON.parse(await readFile(resolve(process.argv[2]),'utf8'));
const tmp=await realpath(await mkdtemp(join(tmpdir(),'spai-r04-owned-fixture-')));
const folder=join(tmp,fixture.marker.planSha);await mkdir(folder);
for(const name of ['copia.json','manifiesto.json'])await copyFile(join(fixture.folder,name),join(folder,name));
await writeFile(join(folder,'r04-fixture-owner.json'),JSON.stringify({type:'R04_4225_NEW_FIXTURE',cycleId:fixture.marker.id,planSha:fixture.marker.planSha,copySha:fixture.marker.copySha}),{flag:'wx'});
const app=initializeApp({projectId:'demo-spai-tup'},'r04-test-'+randomUUID());
const db=getFirestore(app,'r04-test-'+randomUUID().replaceAll('-','').slice(0,20));
const uid='r04-fixture-system-'+randomUUID(),profile={authUid:uid,name:'Sistemas ficticio',status:'Activo',baseRole:'ADMIN_GENERAL',permissionSchemaVersion:2};
const auth={async verifyIdToken(token){if(token!=='fixture-token')throw Error('DENEGADO');return {uid};}};
const run=fixtureCycleDeletion({db,auth,custodyRoot:tmp});
// Exercise a verified retired record without the fixture-owner marker: the
// server must bind to the actual archive and not merely the fixture prefix.
const m={...fixture.marker};delete m.fixtureOwner;
const {selectionBinding}=req(resolve('functions/r04/retired-cycle-artifact.js'));
const operationId='fixture-r04-delete-'+randomUUID(),input={cycleId:m.id,operationId,selectionBinding:selectionBinding(m),reason:'Prueba ficticia de eliminación',confirmed:true};
const results=[];
try{
  await db.doc('usuarios/'+uid).create(profile);
  await db.doc('ciclos_retirados/id_'+m.id).create(m);
  await db.doc('ciclos_retirados/code_'+m.code).create(m);
  await db.doc('r04_control/c05-laboratory-job-'+m.jobId).create(fixture.job);
  await assert.rejects(run('wrong',input));results.push('Identidad inválida rechazada');
  await db.doc('usuarios/'+uid).update({status:'Inactivo'});
  await assert.rejects(run('fixture-token',input),/SOLO_SISTEMAS_VIGENTE/);
  assert.ok(await lstat(join(folder,'copia.json')));await db.doc('usuarios/'+uid).update({status:'Activo'});
  results.push('Autorización revocada rechazada sin borrar');
  const other={...input,cycleId:'fixture-r04-cycle-not-owned-00000000'};
  await assert.rejects(run('fixture-token',other));results.push('Otro ciclo no autorizado rechazado');
  const reader=db.doc('r04_copy_readers/fixture-reader');
  await reader.create({copyId:C.copyIdForCycle(m),state:'OPEN',expiresAt:Date.now()+60000});
  await assert.rejects(run('fixture-token',input),/COPIA_CAMBIO_O_TIENE_LECTURAS/);
  assert.ok(await lstat(join(folder,'copia.json')));results.push('Lectura abierta bloquea la eliminación');
  await reader.update({state:'CLOSED'});
  const result=await run('fixture-token',input);assert.equal(result.status,'VERIFICADO');
  await assert.rejects(lstat(join(folder,'copia.json')),e=>e.code==='ENOENT');
  assert.equal((await db.doc('ciclos_retirados/id_'+m.id).get()).exists,false);
  assert.equal((await db.doc('ciclos_retirados/code_'+m.code).get()).exists,false);
  assert.equal((await db.doc('bitacora/'+operationId).get()).exists,true);
  results.push('Sólo la copia ficticia seleccionada se elimina y queda auditada');
  assert.equal((await run('fixture-token',input)).status,'VERIFICADO');
  assert.equal((await run('fixture-token',{cycleId:m.id,operationId,action:'status'})).status,'VERIFICADO');
  results.push('Reintento y consulta devuelven el mismo resultado sin redispatch');
  console.log(JSON.stringify({mode:'DATOS FICTICIOS',database:db.databaseId||'named',results,sourcePreserved:!!(await lstat(join(fixture.folder,'copia.json')))}));
}finally{await deleteApp(app);}
