'use strict';
// Preparation defaults to local validation. No labels are converted implicitly.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const P=require('../../functions/security/policy'),{minimalAudit}=require('../../functions/shared/minimal-audit');
const AUTHORIZATION_KEYS=['permissionSchemaVersion','baseRole','permissions','basePermissions','scope','baseScope','assignedPrograms',
 'capabilities','baseCapabilities','access','migrationDenials','migrationVersion','migrationStatus','revision','migrationApproval'];
function patchFor(row,before){
 const d=row.decision;P.assert(d&&d.reviewed===true,'PERMISSION_DECISION_PENDING','failed-precondition');
 P.assert(['ADMIN_GENERAL','COORDINACION_ACADEMICA','ALTA_DOCENTES','CUSTOM'].includes(d.baseRole),'BASE_ROLE_INVALID','invalid-argument');
 P.assert(before.authUid===row.uid&&before.status==='Activo'&&!before.deletedAt&&!before.identityAliasOf&&before.permissionSchemaVersion!==2,'PROFILE_CHANGED','failed-precondition');
 P.assert(d.scope&&['programs','cycles','teachers','fields'].every(k=>Array.isArray(d.scope[k])),'SCOPE_DECISION_PENDING','failed-precondition');
 P.assert(d.permissions&&P.MODULES.every(k=>['NONE','VIEW','EDIT'].includes(d.permissions[k])),'MODULE_DECISION_PENDING','failed-precondition');
 const scope=P.scope(d.scope),permissions=P.levels(d.permissions),capabilities=P.list(d.capabilities);
 if(d.baseRole!=='ADMIN_GENERAL')P.customDefinition({name:'Migration',permissions,scope,capabilities});
 else P.assert(P.MODULES.every(k=>permissions[k]==='EDIT'&&before.access?.[k]===true)&&Object.values(scope).every(v=>v.length===1&&v[0]==='*'),'SYSTEMS_DECISION_INVALID','failed-precondition');
 P.assert(P.MODULES.every(k=>before.access?.[k]!==false||permissions[k]==='NONE'),'EXPLICIT_DENIAL_CHANGED','failed-precondition');
 P.assert(P.MODULES.every(k=>String(before.permissions?.[k]).toUpperCase()!=='NONE'||permissions[k]==='NONE'),'EXPLICIT_DENIAL_CHANGED','failed-precondition');
 P.assert(d.baseRole!=='ADMIN_GENERAL'||capabilities.length===0,'SYSTEMS_CAPABILITIES_ARE_DERIVED','invalid-argument');
 return {permissionSchemaVersion:2,baseRole:d.baseRole,permissions,basePermissions:permissions,scope,baseScope:scope,assignedPrograms:[...scope.programs],
  capabilities,baseCapabilities:capabilities,access:Object.fromEntries(P.MODULES.map(k=>[k,permissions[k]!=='NONE'])),
  migrationDenials:P.MODULES.filter(k=>before.access?.[k]===false||String(before.permissions?.[k]).toUpperCase()==='NONE'),migrationVersion:P.MAPPING_VERSION,migrationStatus:'READY',
  revision:(Number.isSafeInteger(before.revision)?before.revision:0)+1};
}
function authorizationChange(row,before,after){
 const keys=Object.keys(after);
 P.assert(keys.every(k=>AUTHORIZATION_KEYS.includes(k)),'AUTHORIZATION_FIELDS_INVALID','failed-precondition');
 return {uid:row.uid,previousUpdateTime:row.expectedUpdateTime,
  before:Object.fromEntries(keys.filter(k=>Object.hasOwn(before,k)).map(k=>[k,before[k]])),keys,afterRevision:after.revision,after};
}
// Pure inverse for a reviewed transaction: preserve absence versus [] and refuse
// any intervening authorization change. No database/network or delete is performed.
function rollbackPatchFor(change,current){
 P.assert(Array.isArray(change?.keys)&&change.keys.length>0&&new Set(change.keys).size===change.keys.length
  &&change.keys.every(k=>AUTHORIZATION_KEYS.includes(k))&&change.before&&change.after
  &&change.keys.includes('assignedPrograms')&&change.keys.includes('migrationApproval')
  &&Object.keys(change.after).length===change.keys.length
  &&Object.keys(change.before).every(k=>change.keys.includes(k)),'ROLLBACK_RECEIPT_INVALID','failed-precondition');
 P.assert(current?.revision===change.afterRevision&&change.keys.every(k=>Object.hasOwn(change.after,k)
  &&Object.hasOwn(current,k)&&isDeepStrictEqual(current[k],change.after[k])),'ROLLBACK_PROFILE_CHANGED','failed-precondition');
 return {set:{...change.before},remove:change.keys.filter(k=>!Object.hasOwn(change.before,k))};
}
async function applyReviewed(db,authAdmin,plan,actualPrincipal){
 P.assert(plan.project==='spai-6ef68'&&plan.approval?.principal===actualPrincipal&&plan.approval?.reference&&Number.isFinite(Date.parse(plan.approval?.at)),'MIGRATION_APPROVAL_REQUIRED','failed-precondition');
 P.assert(plan.profiles.length===16&&new Set(plan.profiles.map(p=>p.uid)).size===16,'PROFILE_SET_CHANGED','failed-precondition');
 const identities=await authAdmin.getUsers(plan.profiles.map(p=>({uid:p.uid})));
 P.assert(!identities.notFound.length,'AUTH_IDENTITY_MISSING','failed-precondition');
 return db.runTransaction(async tx=>{
  const users=await tx.get(db.collection('usuarios')),control=await tx.get(db.doc('r04_control/release-policy'));
  P.assert(users.size===plan.profiles.length,'PROFILE_SET_CHANGED','failed-precondition');
  P.assert(!control.exists||Object.values(control.data().r04||{}).every(v=>v!==true),'RETENTION_ALREADY_ENABLED','failed-precondition');
  const pending=plan.profiles.map(row=>{
   const doc=users.docs.find(d=>d.id===row.uid),before=doc?.data(),identity=identities.users.find(u=>u.uid===row.uid);
   // Compare the original seconds/nanoseconds directly. toDate() rounds at a
   // millisecond boundary and cannot represent this optimistic precondition.
   P.assert(doc?.updateTime.seconds===Math.floor(Date.parse(row.expectedUpdateTime)/1000)
    &&doc.updateTime.nanoseconds===Number((row.expectedUpdateTime.match(/\.(\d+)Z$/)?.[1]||'').padEnd(9,'0')),'PROFILE_CHANGED','failed-precondition');
   P.assert(identity&&!identity.disabled&&identity.emailVerified&&identity.email===before.email,'AUTH_IDENTITY_MISMATCH','failed-precondition');
   return {row,doc,before,patch:patchFor(row,before)};
  });
  P.assert(pending.some(p=>p.patch.baseRole==='ADMIN_GENERAL'),'ADMIN_GENERAL_REQUIRED','failed-precondition');
  const at=new Date().toISOString();
  for(const p of pending){
   p.appliedPatch={...p.patch,migrationApproval:{principal:actualPrincipal,reference:plan.approval.reference,at}};
   tx.update(p.doc.ref,p.appliedPatch);
   const id='r04_profile_'+p.row.uid;
   tx.create(db.doc('bitacora/'+id),minimalAudit({module:'usuarios',action:'R01_EXISTING_PROFILE_MIGRATION',
    entity:'usuarios',entityId:p.row.uid,actorId:actualPrincipal,actorName:actualPrincipal,actorRole:'IAM_OPERATOR',
    createdAt:at,source:'SERVIDOR',integrity:'VERIFICADO_SERVIDOR',result:{state:'MIGRATED',reference:plan.approval.reference}},id));
  }
  const receiptId='r04_profiles_'+createHash('sha256').update(JSON.stringify(plan.approval)).digest('hex');
  tx.create(db.doc('operaciones_seguridad/'+receiptId),{schemaVersion:2,kind:'R01_EXISTING_PROFILE_MIGRATION',createdAt:at,principal:actualPrincipal,
   approvalReference:plan.approval.reference,state:'MIGRATED',
   authorizationChanges:pending.map(p=>authorizationChange(p.row,p.before,p.appliedPatch))});
  return {state:'MIGRATED',uids:pending.map(p=>p.row.uid),receiptId,authenticationAccountsChanged:0};
 });
}
module.exports={patchFor,applyReviewed,authorizationChange,rollbackPatchFor};
if(require.main===module){
 const file=process.argv.find(a=>a.startsWith('--plan='))?.slice(7)||path.join(__dirname,'profile-migration.review.json');
 const plan=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!process.argv.includes('--apply-reviewed')){
  const rows=plan.profiles.map(p=>{
   if(p.decision?.reviewed!==true)return {uid:p.uid,state:p.unresolved?.length?'FUNCTIONAL_DECISION_PENDING':'PREPARED_APPLICATION_REVIEW_PENDING',
    pendingDecisions:p.unresolved||[],technicalResolution:p.technicalResolution?.status,applicationApproved:false};
   try{patchFor(p,p.observed);return {uid:p.uid,state:'REVIEWED_PATCH_VALID'};}catch(e){return {uid:p.uid,state:e.message};}
  });
  console.log(JSON.stringify({state:'LOCAL_REVIEW_ONLY',writes:0,rows},null,2));
 }else (async()=>{
  if(process.env.FIRESTORE_EMULATOR_HOST||process.env.FIREBASE_AUTH_EMULATOR_HOST)throw Error('INSTITUTIONAL_MIGRATION_REJECTS_EMULATOR');
  const {GoogleAuth}=require('google-auth-library'),client=await new GoogleAuth({scopes:['https://www.googleapis.com/auth/cloud-platform','https://www.googleapis.com/auth/userinfo.email']}).getClient();
  const identity=(await client.request({url:'https://www.googleapis.com/oauth2/v3/userinfo'})).data;
  P.assert(identity.email_verified===true&&identity.email,'IAM_IDENTITY_UNVERIFIED','failed-precondition');
  const {initializeApp}=require('firebase-admin/app'),{getFirestore}=require('firebase-admin/firestore'),{getAuth}=require('firebase-admin/auth');
  const app=initializeApp({projectId:'spai-6ef68'});
  console.log(JSON.stringify(await applyReviewed(getFirestore(app),getAuth(app),plan,'user:'+identity.email)));
 })().catch(e=>{console.error(JSON.stringify({state:'MIGRATION_NOT_CONFIRMED',code:e.code||e.name,message:e.message}));process.exitCode=1;});
}
