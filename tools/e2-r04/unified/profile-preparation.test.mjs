// Only the affected migration/program-scope/inverse path. Reuses the existing
// ephemeral Firestore harness; no Auth sessions, workers, production or 4225.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {withFirestoreLab,root} from '../c05-plan/firestore-lab.mjs';
const req=createRequire(join(root,'functions/package.json'));
const {patchFor,applyReviewed,authorizationChange,rollbackPatchFor}=req('../deployment/r04/profile-migration.cjs');
const P=req('./security/policy'),admin=req('firebase-admin'),{getFirestore,FieldValue}=req('firebase-admin/firestore');
const folder=await mkdtemp(join(await mkdir(resolve(process.argv[2]),{recursive:true}).then(()=>resolve(process.argv[2])),'profiles-'));
const cases=[];let app;
const pass=name=>cases.push({name,state:'PASS'});
const fixture=(uid,role='CUSTOM')=>{
 const systems=role==='ADMIN_GENERAL';
 const access=Object.fromEntries(P.MODULES.map(k=>[k,systems||['dashboard','docentes','asignaciones'].includes(k)]));
 const observed={authUid:uid,email:uid+'@fixture.invalid',status:'Activo',name:'Persona ficticia',access,assignedPrograms:[],note:'PRESERVE'};
 const decision={reviewed:true,baseRole:role,permissions:Object.fromEntries(P.MODULES.map(k=>[k,!access[k]?'NONE':systems?'EDIT':'VIEW'])),
  scope:{programs:['*'],cycles:['27-1','27-2'],teachers:['*'],fields:[]},capabilities:[]};
 if(systems)decision.scope={programs:['*'],cycles:['*'],teachers:['*'],fields:['*']};
 return {uid,observed,decision};
};
try{
 const review=JSON.parse(await readFile(join(root,'deployment/r04/profile-migration.review.json'),'utf8'));
 assert.equal(review.approval,null);assert.equal(review.profiles.length,16);
 assert.deepEqual(review.preparation.pendingDecisions,[]);
 assert.equal(review.profiles.filter(r=>r.decision.baseRole!==null).length,16);
 for(const row of review.profiles){
  assert.equal(row.decision.reviewed,false);
  assert.throws(()=>patchFor(row,row.observed),/PERMISSION_DECISION_PENDING/);
  for(const key of row.explicitDenials)assert.equal(row.decision.permissions[key],'NONE');
  assert.deepEqual(row.decision.scope.cycles,['*']);
  const prepared=patchFor({...row,decision:{...row.decision,reviewed:true}},row.observed);
  assert.deepEqual(prepared.scope.programs,prepared.assignedPrograms);
  if(row.decision.baseRole==='COORDINACION_ACADEMICA')assert.deepEqual(row.decision.scope.programs,row.observed.assignedPrograms);
 }
 const gtu=review.profiles.find(r=>r.uid==='ag8g3kNNGTTFVj7dAhiTNE5EvBV2');
 assert.equal(gtu.decision.baseRole,'COORDINACION_ACADEMICA');assert.deepEqual(gtu.decision.scope.programs,[]);
 pass('Sixteen profiles fully determined, GTU academic/current programs, automatic cycle scope, denials and application gate preserved');
 const row=fixture('unit-synthetic');
 assert.throws(()=>patchFor({...row,decision:{...row.decision,scope:{...row.decision.scope,cycles:null}}},row.observed),/SCOPE_DECISION_PENDING/);
 assert.throws(()=>patchFor({...row,decision:{...row.decision,permissions:{...row.decision.permissions,docentes:null}}},row.observed),/MODULE_DECISION_PENDING/);
 pass('Undecided cycle or module cannot become a grant even if reviewed is toggled');
 for(const original of [{...row.observed},{...row.observed,assignedPrograms:['OLD']}]){
  const patch=patchFor(row,original);assert.deepEqual(patch.scope.programs,patch.baseScope.programs);assert.deepEqual(patch.scope.programs,patch.assignedPrograms);
 }
 pass('All-program research scope synchronizes scope, baseScope and assignedPrograms');
 assert.throws(()=>patchFor(row,{...row.observed,access:{...row.observed.access,docentes:false}}),/EXPLICIT_DENIAL_CHANGED/);
 assert.throws(()=>patchFor(row,{...row.observed,permissions:{docentes:'NONE'}}),/EXPLICIT_DENIAL_CHANGED/);
 pass('Boolean and explicit NONE denials cannot be expanded');
 for(const kind of ['missing','empty','old']){
  const before=structuredClone(row.observed);
  if(kind==='missing')delete before.assignedPrograms;
  else before.assignedPrograms=kind==='empty'?[]:['OLD'];
  const after={...patchFor(row,before),migrationApproval:{reference:'SYNTHETIC_ONLY'}};
  const change=authorizationChange(row,before,after),inverse=rollbackPatchFor(change,{...before,...after});
  const restored={...before,...after,...inverse.set};for(const key of inverse.remove)delete restored[key];
  assert.deepEqual(restored,before);assert(!Object.hasOwn(change.before,'email'));assert(!Object.hasOwn(change.before,'name'));
  assert.throws(()=>rollbackPatchFor(change,{...before,...after,assignedPrograms:['NEWER']}),/ROLLBACK_PROFILE_CHANGED/);
  assert.throws(()=>rollbackPatchFor({...change,keys:[...change.keys,'email']},{...before,...after}),/ROLLBACK_RECEIPT_INVALID/);
 }
 pass('Inverse restores absent, empty and previous program lists, rejects later authority changes and unrelated fields');
 await withFirestoreLab(folder,async lab=>{
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;
  app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'profile-preparation-'+randomUUID());const db=getFirestore(app);
  const rows=[],identities=[];
  for(let i=0;i<16;i++){
   const row=fixture('profile-fixture-'+i,i===0?'ADMIN_GENERAL':'CUSTOM');
   if(i===1)delete row.observed.assignedPrograms;
   if(i===2)row.observed.assignedPrograms=['OLD'];
   await db.doc('usuarios/'+row.uid).set(row.observed);
   const {seconds,nanoseconds}= (await db.doc('usuarios/'+row.uid).get()).updateTime;
   row.expectedUpdateTime=new Date(seconds*1000).toISOString().replace('.000Z','.'+String(nanoseconds).padStart(9,'0')+'Z');rows.push(row);
   identities.push({uid:row.uid,email:row.observed.email,emailVerified:true,disabled:false});
  }
  const principal='user:operator@fixture.invalid',plan={project:'spai-6ef68',profiles:rows,approval:{principal,at:'2026-11-14T12:00:00Z',reference:'LOCAL_SYNTHETIC_ONLY'}};
  const auth={getUsers:async()=>({users:identities,notFound:[]})};
  const pending=structuredClone(plan);pending.profiles[15].decision.scope.cycles=null;
  await assert.rejects(applyReviewed(db,auth,pending,principal),/SCOPE_DECISION_PENDING/);
  assert((await db.collection('usuarios').get()).docs.every(d=>d.data().permissionSchemaVersion===undefined));
  assert.equal((await db.collection('bitacora').get()).size,0);
  pass('Firestore transaction with one pending scope writes no profiles or audit');
  const result=await applyReviewed(db,auth,plan,principal),receipt=(await db.doc('operaciones_seguridad/'+result.receiptId).get()).data();
  assert.equal(receipt.schemaVersion,2);assert.equal(receipt.authorizationChanges.length,16);
  for(const change of receipt.authorizationChanges){
   const current=(await db.doc('usuarios/'+change.uid).get()).data();
   assert.deepEqual(current.assignedPrograms,['*']);assert.deepEqual(current.scope.programs,current.assignedPrograms);
   assert.deepEqual(current.baseScope.programs,current.assignedPrograms);assert.equal(current.note,'PRESERVE');
   assert(change.keys.includes('assignedPrograms'));assert.deepEqual(change.after.migrationApproval,current.migrationApproval);
  }
  assert.equal((await db.collection('bitacora').get()).size,16);
  assert((await db.collection('bitacora').get()).docs.every(d=>!d.data().snapshot&&!d.data().authorizationChanges));
  pass('Atomic migration records synchronized programs and exact inverse provenance outside minimal audit');
  // An authorized rollback must read and update in one transaction. Exercise
  // that path only on these synthetic identities, without a production CLI.
  await db.runTransaction(async tx=>{
   const snapshots=await Promise.all(receipt.authorizationChanges.map(c=>tx.get(db.doc('usuarios/'+c.uid))));
   const inverses=receipt.authorizationChanges.map((c,i)=>rollbackPatchFor(c,snapshots[i].data()));
   inverses.forEach((inverse,i)=>tx.update(snapshots[i].ref,{...inverse.set,...Object.fromEntries(inverse.remove.map(k=>[k,FieldValue.delete()]))}));
  });
  for(const row of rows)assert.deepEqual((await db.doc('usuarios/'+row.uid).get()).data(),row.observed);
  pass('Firestore transaction restores exact previous authorization including program absence; identity fields unchanged');
  await db.terminate();
 });
}catch(error){cases.push({name:'Affected profile preparation',state:'FAIL',error:error.stack});process.exitCode=1;}
finally{if(app){try{await getFirestore(app).terminate();}catch{}await app.delete();}}
const result={cases,realFirebaseTouched:false,live4225Accessed:false,workersStarted:false,executor:'Codex',humanAcceptance:false};
await writeFile(join(folder,'validation.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({folder,...result},null,2));
