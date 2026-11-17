// Only newly created fixture databases. Never imports or mutates 4225.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root,withFirestoreLab} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal} from '../c05-plan/fixtures.mjs';
import {actorFrom} from '../c05-plan/plan.mjs';
import {inventory} from '../c05-plan/inventory.mjs';
import {fingerprint} from '../c05-plan/wire.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
import {createRetirementOperator} from './service.mjs';
const req=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const admin=installed('firebase-admin'),{getFirestore}=installed('firebase-admin/firestore');
const {createSecurityService}=req('./security/service'),P=req('./security/policy');
await mkdir(join(root,'.local/r04-c05-plan'),{recursive:true});
const output=await mkdtemp(join(root,'.local/r04-c05-plan/l03-systems-'));
const version=sourceVersion(root),results=[];
const toolPaths=['tools/e2-r04/c05-operator/unify-systems-tests.mjs','tools/e2-r04/c05-operator/service.mjs',...['inventory','security-artifacts','retire','plan'].map(n=>'tools/e2-r04/c05-plan/'+n+'.mjs')];
const toolHashes=await Promise.all(toolPaths.map(async path=>({path,sha256:createHash('sha256').update(await readFile(join(root,path))).digest('hex')})));
async function tree(folder){const rows=[];async function visit(rel=''){for(const e of await readdir(join(folder,rel),{withFileTypes:true})){const p=rel?rel+'/'+e.name:e.name;if(e.isDirectory())await visit(p);else rows.push({path:p,sha256:createHash('sha256').update(await readFile(join(folder,p))).digest('hex')});}}await visit();return rows.sort((a,b)=>a.path.localeCompare(b.path));}
const checkpoint=join(root,'.local/unified/checkpoints/2026-11-10T22-59-27-365Z-NsppwJ'),preserved=await tree(checkpoint);
const check=async(id,fn)=>{try{results.push({id,status:'PASS',evidence:await fn()});}catch(e){results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));};
let app,labError;
try{await withFirestoreLab(output,async lab=>{
  process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+lab.ports.origin;process.env.SPAI_LOCAL_MODE='true';
  app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'unify-'+randomUUID());
  let serial=0;
  async function fresh(){
    const name='c05-retire-systems-'+(++serial),source=lab.retirementSource(name),db=getFirestore(app,name);
    await source.fixtures.write(scenario(source.read.namespace));
    const user={authUid:'helper-local',name:'Persona ficticia',email:'persona.ficticia@tecplayacar.edu.mx',baseRole:'ADMIN_OPERATIVO',role:'Auxiliar de Sistemas',status:'Activo',permissionSchemaVersion:2,revision:3,delegationId:'grant-local',createdAt:'2026-01-01T00:00:00Z'};
    await db.doc('usuarios/helper-local').set(user);
    await db.doc('delegaciones/grant-local').set({userId:'helper-local',status:'ACTIVE',revision:1,permissions:P.levels(),capabilities:['RECOVER_RECORDS'],scope:P.scope(),grantedBy:principal.uid});
    const history={module:'usuarios',action:'ANTECEDENTE_FICTICIO',actor:{uid:'helper-local',name:user.name,role:'ADMIN_OPERATIVO'},createdAt:'2026-01-01T00:00:00Z'};
    await db.doc('bitacora/history-local').set(history);
    await db.doc('asignaciones_roles/third-party').set({userId:'other-local',status:'ACTIVE',assignedBy:'helper-local',assignedByDelegationId:'grant-local',revision:1});
    return{source,db,user,history,service:createSecurityService(db),command:{action:'unifySystems',targetId:'helper-local',expectedRevision:3,operationId:randomUUID(),reason:'Unificación aprobada de perfil ficticio',confirm:true}};
  }
  await check('SYS-01-ATOMIC-CONVERSION-HISTORY-IDEMPOTENCY',async()=>{
    const x=await fresh(),third=(await x.db.doc('asignaciones_roles/third-party').get()).data();
    const a=await x.service.execute(principal,x.command),b=await x.service.execute(principal,x.command);assert.deepEqual(a,b);
    const user=(await x.db.doc('usuarios/helper-local').get()).data();
    for(const key of ['authUid','email','name','createdAt','status'])assert.equal(user[key],x.user[key]);
    assert.equal(user.baseRole,'ADMIN_GENERAL');assert.equal(user.role,'Sistemas');assert.equal(user.revision,4);assert.equal(user.delegationId,null);
    assert.equal((await x.db.doc('delegaciones/grant-local').get()).data().status,'REVOKED');
    assert.deepEqual((await x.db.doc('bitacora/history-local').get()).data(),x.history);
    assert.deepEqual((await x.db.doc('asignaciones_roles/third-party').get()).data(),third);
    const audit=(await x.db.doc('bitacora/'+principal.uid+'_'+x.command.operationId).get()).data();
    assert.equal(audit.actor.uid,principal.uid);assert.equal(audit.reason,x.command.reason);assert.equal(audit.changes.find(c=>c.collection==='usuarios').before.baseRole,'ADMIN_OPERATIVO');
    assert.equal((await x.db.collection('operaciones_seguridad').get()).size,1);
    assert.equal(actorFrom(await x.source.read.get('usuarios/helper-local'),'helper-local').role,'ADMIN_GENERAL');
    await assert.rejects(x.service.execute(principal,{...x.command,reason:'Otro motivo distinto'}),{code:'already-exists'});
    return{sameUid:user.authUid,role:user.baseRole,historyUnchanged:true,thirdPartyAssignmentsUnchanged:true,auditActor:audit.actor,receiptCount:1,l03Authorized:true};
  });
  await check('SYS-02-INACTIVE-REMAINS-INACTIVE',async()=>{
    const x=await fresh();await x.db.doc('usuarios/helper-local').update({status:'Inactivo'});await x.service.execute(principal,x.command);
    const u=(await x.db.doc('usuarios/helper-local').get()).data();assert.equal(u.baseRole,'ADMIN_GENERAL');assert.equal(u.status,'Inactivo');assert.equal(P.effective(u,null).active,false);
    assert.throws(()=>actorFrom({exists:true,fields:{}} ,'helper-local'));return{active:false,role:u.baseRole};
  });
  await check('SYS-03-DENIALS-NO-EFFECTS',async()=>{
    const x=await fresh(),before=fingerprint((await x.source.read.scan()).rows);
    for(const [actor,patch,code] of [[principal,{confirm:false},'invalid-argument'],[principal,{reason:''},'invalid-argument'],[principal,{expectedRevision:2},'aborted'],[{uid:'helper-local'},{},'permission-denied']])await assert.rejects(x.service.execute(actor,{...x.command,...patch,operationId:randomUUID()}),{code});
    assert.equal(fingerprint((await x.source.read.scan()).rows),before);return{rejections:4,sourceUnchanged:true};
  });
  await check('SYS-04-RETIRED-PROFILE-NOT-CREATABLE-OR-INHERITABLE',async()=>{
    const x=await fresh(),before=fingerprint((await x.source.read.scan()).rows);
    for(const request of [
      {action:'saveUser',targetId:'new-local',expectedRevision:0,value:{name:'Ficticio nuevo',email:'nuevo@tecplayacar.edu.mx',baseRole:'ADMIN_OPERATIVO',status:'Activo'}},
      {action:'grantDelegation',targetId:'helper-local',expectedRevision:3},
      {action:'previewInheritance',sourceId:'helper-local',targetId:principal.uid,replace:true}
    ])await assert.rejects(x.service.execute(principal,{...request,operationId:randomUUID(),reason:'Prueba de perfil retirado'}));
    assert.equal(fingerprint((await x.source.read.scan()).rows),before);return{deniedRoutes:3,sourceUnchanged:true};
  });
  await check('SYS-05-CONCURRENT-CONVERSIONS-ONE-APPLIED',async()=>{
    const x=await fresh(),out=await Promise.allSettled([x.service.execute(principal,x.command),x.service.execute(principal,{...x.command,operationId:randomUUID()})]);
    assert.equal(out.filter(o=>o.status==='fulfilled').length,1);assert.equal((await x.db.collection('operaciones_seguridad').get()).size,1);return{applied:1,rejected:1};
  });
  await check('L03-SYS-06-REAL-ADMIN-RECORDS-CONSERVED',async()=>{
    const x=await fresh();await x.service.execute(principal,x.command);
    const graph=inventory(await x.source.read.scan(),input);assert.deepEqual(graph.blockers,[]);
    const receiptPath='operaciones_seguridad/'+principal.uid+'_'+x.command.operationId;
    for(const path of ['seguridad/control',receiptPath]){const e=graph.entries.find(e=>e.path===path);assert.equal(e.classification,'CONSERVAR');assert.ok(!e.copy);}
    const folder=join(output,'admin-plan');await mkdir(folder);
    const operator=await createRetirementOperator({source:x.source,destination:n=>lab.target(n).destination,folder,version});
    const prepared=await operator.execute({uid:'helper-local'},{action:'prepare',operationId:randomUUID(),...input});
    assert.equal(prepared.plan.state,'VERIFICADO_ENSAYO_LOCAL');
    const actor={uid:'helper-local'},planId=prepared.plan.planId;
    let out=await operator.execute(actor,{action:'confirm',operationId:randomUUID(),planId,confirmed:true,reason:'Retiro ficticio con cuenta unificada'});
    await x.service.execute(actor,{action:'deleteUser',targetId:principal.uid,expectedRevision:0,operationId:randomUUID(),reason:'Revocación ficticia durante retiro'});
    let steps=0;while(out.job.status==='EN_RETIRO'&&steps++<30)out=await operator.execute(actor,{action:'advance',operationId:randomUUID(),planId,expectedCursor:out.job.cursor,confirmed:true,reason:'Continuar mismo retiro ficticio'});
    assert.equal(out.job.status,'COMPLETADO');assert.equal(out.job.slotReleased,true);
    assert.equal((await x.db.doc(receiptPath).get()).exists,true);assert.equal((await x.db.doc('seguridad/control').get()).data().revision,2);
    assert.deepEqual((await x.db.doc('bitacora/history-local').get()).data(),x.history);
    return{plan:planId,state:out.job.status,conserved:[receiptPath,'seguridad/control'],actor:'helper-local',baselineRevision:1,postRevocationRevision:2,steps};
  });
  await check('L03-SYS-07-UNKNOWN-ADMIN-SCHEMA-BLOCKS',async()=>{
    const x=await fresh();await x.db.doc('seguridad/unknown').set({cycleId:input.cycleId});
    const graph=inventory(await x.source.read.scan(),input);assert.ok(graph.blockers.some(b=>b.path==='seguridad/unknown'));return{blockedPath:'seguridad/unknown'};
  });
});}catch(e){labError=e.stack;}finally{await app?.delete();}
await check('PRESERVE-4225',async()=>{assert.deepEqual(await tree(checkpoint),preserved);return{files:preserved.length,changed:0};});
const report={version,toolHashes,output,results,labError:labError??null,pass:results.filter(r=>r.status==='PASS').length,fail:results.filter(r=>r.status==='FAIL').length};
await writeFile(join(output,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output,pass:report.pass,fail:report.fail,labError}));
if(report.fail||labError)process.exitCode=1;
