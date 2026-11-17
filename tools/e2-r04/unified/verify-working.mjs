import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createRequire} from 'node:module';
const root=resolve(import.meta.dirname,'../../..'),require=createRequire(join(root,'functions/package.json'));
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:60080';process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:61099';
const {initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore}=require('firebase-admin/firestore');
const app=initializeApp({projectId:'demo-spai-tup'},'unified-verification'),db=getFirestore(app);
async function login(email){const r=await fetch('http://127.0.0.1:61099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:'Demo-only-2026!',returnSecureToken:true}),redirect:'error'});const j=await r.json();assert(r.ok,'Local fixture login failed');return j.idToken;}
async function call(name,token,data={}){const r=await fetch('http://127.0.0.1:57001/demo-spai-tup/us-central1/'+name,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({data}),signal:AbortSignal.timeout(60000),redirect:'error'});return {status:r.status,...await r.json()};}
const results=[];async function check(id,fn){try{results.push({id,status:'PASS',observed:await fn()});}catch(e){results.push({id,status:'FAIL',observed:e.message});}}
try{
 const admin=await login('demo.sistemas@tecplayacar.edu.mx');
 if(process.argv.includes('--unify-approved-working-account')){
  const profile=(await db.doc('usuarios/demo-auxiliar').get()).data();
  if(profile.baseRole==='ADMIN_OPERATIVO'){
   const r=await call('securityCommand',admin,{action:'unifySystems',operationId:'unified-working-systems-20261111',targetId:'demo-auxiliar',expectedRevision:profile.revision??0,reason:'Unificación en Sistemas aprobada por la propietaria; sólo copia ficticia de trabajo.',confirm:true});
   assert(!r.error,JSON.stringify(r));
  }
 }
 const secondary=await login('demo.auxiliar@tecplayacar.edu.mx'),coordinator=await login('demo.coordinacion.a@tecplayacar.edu.mx');
 for(const [label,token] of [['Sistemas',admin],['Sistemas2',secondary]]){
  await check(label+'-recovery',async()=>{const r=await call('r04RecoveryList',token);assert(!r.error,JSON.stringify(r));return {result:r.result};});
  await check(label+'-requests',async()=>{const r=await call('r04Requests',token);assert(!r.error,JSON.stringify(r));return {result:r.result};});
  await check(label+'-retired-cycles',async()=>{const r=await call('rat04RetiredCycleQuery',token,{action:'list'});assert(!r.error,JSON.stringify(r));assert(r.result.cycles.some(c=>c.code==='26-3'));return r.result;});
  await check(label+'-operator-list',async()=>{const r=await call('c05RetirementOperator',token,{action:'list'});assert(!r.error,JSON.stringify(r));assert.equal(r.result.cycles.length,2);return {cycles:r.result.cycles,plans:r.result.plans.length};});
  await check(label+'-original-simulated-job',async()=>{const r=await fetch('http://127.0.0.1:4225/api/jobs',{headers:{authorization:'Bearer '+token},redirect:'error'});const j=await r.json();assert(r.ok,JSON.stringify(j));const job=j.find(x=>x.jobId==='persistent-job-e73a73b15b2c6722');assert.equal(job.state,'COMPLETADO_VERIFICADO_SIMULADO');assert.equal(job.progress,1);assert.equal(job.total,1);return job;});
 }
 for(const [name,input] of [['r04RecoveryList',{}],['rat04RetiredCycleQuery',{action:'list'}],['c05RetirementOperator',{action:'list'}]])await check('Coordinacion-denied-'+name,async()=>{const r=await call(name,coordinator,input);assert.equal(r.error?.status,'PERMISSION_DENIED',JSON.stringify(r));return r.error;});
 await check('Coordinacion-denied-private-simulation',async()=>{const r=await fetch('http://127.0.0.1:4225/api/jobs',{headers:{authorization:'Bearer '+coordinator},redirect:'error'});const j=await r.json();assert.equal(r.status,403);return j;});
 await check('Anonymous-denied-private-simulation',async()=>{const r=await fetch('http://127.0.0.1:4225/api/jobs',{redirect:'error'});assert.equal(r.status,401);return await r.json();});
 await check('Retired-window-preserved',async()=>{const docs=await db.collection('consultas_ciclos_retirados').get();const values=docs.docs.map(d=>({id:d.id,...d.data()}));assert(values.length>0);return values;});
 await check('Histories-preserved',async()=>{const archives=await db.collection('recuperacion_asignaciones').get();assert.equal(archives.size,31);const requests=await db.collection('solicitudes_baja_r04').get();assert.equal(requests.size,79);return {archives:archives.size,requests:requests.size};});
 await check('Operational-roles-unified',async()=>{const p=(await db.doc('usuarios/demo-auxiliar').get()).data();assert.equal(p.baseRole,'ADMIN_GENERAL');assert.equal(p.authUid,'demo-auxiliar');return {uid:p.authUid,baseRole:p.baseRole,historyPreserved:true};});
}finally{
 await deleteApp(app);await writeFile(join(meta.folder,'verification-api-private.json'),JSON.stringify({at:new Date().toISOString(),head:meta.codeIdentity.head,applicationFingerprint:meta.codeIdentity.applicationFingerprint,compilation:meta.compilation,noAcademicCommandsExecuted:true,results},null,2));
 console.log(JSON.stringify(results.map(r=>({id:r.id,status:r.status,...(r.status==='FAIL'?{error:r.observed}:{})}))));
}
