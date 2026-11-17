'use strict';
// Default: offline preview. Running this file never creates Storage, IAM, a
// scheduler or a fixture, and never activates any capability.
const fs=require('node:fs'),path=require('node:path');
const release=JSON.parse(fs.readFileSync(path.join(__dirname,'release.json'),'utf8'));
const proposed=JSON.parse(fs.readFileSync(path.join(__dirname,'release-policy.json'),'utf8'));
if(!process.argv.includes('--apply-release-control')){
 console.log(JSON.stringify({status:'OFFLINE_PREVIEW',release,proposed},null,2));
}else{
 (async()=>{
  if(process.env.FIRESTORE_EMULATOR_HOST||process.env.GOOGLE_CLOUD_PROJECT&&process.env.GOOGLE_CLOUD_PROJECT!=='spai-6ef68')throw Error('R04_PROJECT_MISMATCH');
  if(Object.values(proposed.r04).some((value,key)=>typeof value==='boolean'&&value))throw Error('R04_STAGE_MUST_REMAIN_DISABLED');
  const {initializeApp}=require('firebase-admin/app'),{getFirestore}=require('firebase-admin/firestore'),{getStorage}=require('firebase-admin/storage');
  const app=initializeApp({projectId:'spai-6ef68'}),db=getFirestore(app);
  const bucket=getStorage(app).bucket(release.custody.bucket);
  const provenanceFile=process.argv.find(a=>a.startsWith('--bucket-provenance='))?.slice('--bucket-provenance='.length);
  const provisioningProof=provenanceFile?JSON.parse(fs.readFileSync(provenanceFile,'utf8')):null;
  const {createFirebaseCustody,matchesProvisioningProof}=require('../../functions/r04/firebase-custody');
  const custody=createFirebaseCustody(bucket,{provisioningProof:async()=>provisioningProof}),metadata=await custody.policy();
  // The academic bucket must be freshly provisioned, private and empty; a
  // pre-existing destination cannot be silently adopted by this bootstrap.
  if(String(metadata.metageneration)!=='1'&&!matchesProvisioningProof(metadata,provisioningProof))throw Error('R04_FRESH_BUCKET_POLICY_UNVERIFIED');
  const [files]=await bucket.getFiles({maxResults:1,autoPaginate:false,versions:true});
  if(files.length)throw Error('R04_DESTINATION_NOT_EMPTY');
  await db.runTransaction(async tx=>{
   const target=db.doc('r04_control/release-policy'),old=await tx.get(target),lab=await tx.get(db.doc('r04_control/c05-laboratory-fence'));
   if(old.exists||lab.exists)throw Error('R04_EXISTING_CONTROL_REQUIRES_REVIEW');
   tx.create(target,{...proposed,r04:{...proposed.r04,bucketMetadata:{name:metadata.name,projectNumber:String(metadata.projectNumber),
    timeCreated:metadata.timeCreated,metageneration:String(metadata.metageneration),...(provisioningProof?{provisioningProof}:{})}}});
  });
  console.log(JSON.stringify({status:'STAGED_DISABLED',resource:'projects/spai-6ef68/databases/(default)/documents/r04_control/release-policy'}));
 })().catch(e=>{console.error(e.message);process.exitCode=1;});
}
