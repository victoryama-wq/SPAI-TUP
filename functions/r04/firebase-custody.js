'use strict';
const {createHash}=require('node:crypto');
const P=require('../security/policy');
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':Object.is(v,-0)?'-0':JSON.stringify(v);
const hash=v=>sha(canonical(v));
const valid=(v,c)=>P.assert(v,c,'failed-precondition');
const id=v=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v);
const generation=v=>typeof v==='string'&&/^\d{1,30}$/.test(v);
const notFound=e=>Number(e.code)===404;
// IAM provisioning also increments bucket metageneration. A recorded creation
// proof can replace the initial-generation shortcut, but only for this exact
// bucket incarnation and metadata revision. It is written by authorized setup,
// never supplied by a browser or inferred from a missing object.
function matchesProvisioningProof(metadata,proof){
 return proof?.schemaVersion===1&&proof.source==='TERRAFORM_CREATE_AND_ADMIN_ACTIVITY'
  &&proof.softDeleteDisabledAtCreation===true&&/^[a-f0-9]{64}$/.test(proof.planSha256||'')
  &&proof.name===metadata.name&&proof.generation===metadata.generation&&proof.timeCreated===metadata.timeCreated
  &&String(proof.projectNumber)===String(metadata.projectNumber)&&proof.metageneration===String(metadata.metageneration)
  &&typeof proof.createEvent==='string'&&proof.createEvent.length>0&&Array.isArray(proof.iamOnlyEvents)
  &&proof.iamOnlyEvents.every(e=>typeof e==='string'&&e.length>0)
  &&String(1+proof.iamOnlyEvents.length)===String(metadata.metageneration);
}
// One immutable object for the package, one for its final manifest. No extra
// replicas, browser download tokens, signed URLs or copies for fixtures.
function createFirebaseCustody(bucket,{projectNumber='498841496215',maxBytes=16*1024*1024,provisioningProof=async()=>null}={}){
 async function policy(){
  const [m]=await bucket.getMetadata();
  valid(String(m.projectNumber)===projectNumber&&!m.name.startsWith('gcf-'),'R04_CUSTODY_PROJECT_MISMATCH');
  valid(!m.versioning?.enabled&&Number(m.softDeletePolicy?.retentionDurationSeconds||0)===0&&!m.retentionPolicy&&!m.defaultEventBasedHold,
   'R04_CUSTODY_RETENTION_NOT_COMPATIBLE');
  valid(m.iamConfiguration?.uniformBucketLevelAccess?.enabled&&m.iamConfiguration?.publicAccessPrevention==='enforced','R04_CUSTODY_PRIVATE_REQUIRED');
  return m;
 }
 function locator(l){valid(l?.bucket===bucket.name&&/^r04\/cycles\/[\w-]+\/[\w-]+\/(archive|manifest)\.json$/.test(l.object)&&generation(l.generation)&&/^[a-f0-9]{64}$/.test(l.sha256)&&Number.isSafeInteger(l.bytes)&&l.bytes>0&&l.bytes<=maxBytes,'R04_OBJECT_IDENTITY_INVALID');return l;}
 async function read(l){locator(l);await policy();const file=bucket.file(l.object,{generation:l.generation});
  const [m]=await file.getMetadata();valid(m.generation===l.generation&&Number(m.size)===l.bytes&&!m.temporaryHold&&!m.eventBasedHold&&!m.retentionExpirationTime,'R04_OBJECT_CHANGED_OR_HELD');
  const [bytes]=await file.download({validation:'crc32c'});valid(bytes.length===l.bytes&&sha(bytes)===l.sha256,'R04_OBJECT_HASH_MISMATCH');return bytes;
 }
 async function write({cycleId,planId,kind,value}){
  valid(id(cycleId)&&id(planId)&&['archive','manifest'].includes(kind),'R04_OBJECT_IDENTITY_INVALID');await policy();
  const object=`r04/cycles/${cycleId}/${planId}/${kind}.json`,bytes=Buffer.from(canonical(value)+'\n');valid(bytes.length<=maxBytes,'R04_ARCHIVE_SIZE_LIMIT');
  const file=bucket.file(object);let failure;
  try{await file.save(bytes,{resumable:false,validation:'crc32c',preconditionOpts:{ifGenerationMatch:0},metadata:{contentType:'application/json',cacheControl:'no-store',metadata:{r04PlanId:planId,r04CycleId:cycleId,sha256:sha(bytes)}}});}
  catch(e){failure=e;}
  // Includes create replay and lost acknowledgement. Never overwrite an object.
  let m;try{[m]=await file.getMetadata();}catch(e){throw failure||e;}
  valid(m.metadata?.r04PlanId===planId&&m.metadata?.r04CycleId===cycleId&&m.metadata?.sha256===sha(bytes),'R04_OBJECT_ALREADY_EXISTS_WITH_OTHER_CONTENT');
  const l={bucket:bucket.name,object,generation:m.generation,sha256:sha(bytes),bytes:bytes.length};await read(l);return l;
 }
 async function versions(l){locator(l);const metadata=await policy(),all=[];for(const softDeleted of [false,true]){
  let query={prefix:l.object,autoPaginate:false,maxResults:1000,...(softDeleted?{softDeleted:true}:{versions:true})};const seen=new Set();
  while(query){let page;try{page=await bucket.getFiles(query);}catch(error){
    // Only this precise provider response can use verified creation history.
    // A 403, another 400, changed metadata or an unknown bucket stays uncertain.
    const missingPolicy=Number(error.code)===400&&error.errors?.some(e=>
      ['invalid','invalidArgument'].includes(e.reason)&&e.message==='Soft delete policy is required to list soft-deleted versions');
    if(softDeleted&&missingPolicy&&(String(metadata.metageneration)==='1'||matchesProvisioningProof(metadata,await provisioningProof())))break;
    throw error;
   }
   const [files,next]=page;for(const f of files)if(f.name===l.object)all.push({generation:f.metadata.generation,softDeleted});
   valid(all.length<=1000,'R04_VERSION_INVENTORY_LIMIT');if(next?.pageToken){valid(!seen.has(next.pageToken),'R04_VERSION_CURSOR_REPEATED');seen.add(next.pageToken);}query=next;}
 }return all;}
 async function verifyDeleted(l){await policy();const all=await versions(l);return {state:all.length?'UNCERTAIN':'VERIFIED_STORAGE',resource:`gs://${l.bucket}/${l.object}`,generation:l.generation,remainingVersions:all};}
 async function remove(l){await policy();const all=await versions(l);
  valid(all.every(x=>x.generation===l.generation&&!x.softDeleted),'R04_UNSELECTED_VERSION_PRESENT');
  if(!all.length)return verifyDeleted(l);
  await read(l);
  try{await bucket.file(l.object,{generation:l.generation}).delete({ifGenerationMatch:l.generation});}
  catch(e){if(!notFound(e))throw e;}
  return verifyDeleted(l);
 }
 async function locate(intent){
  locator({...intent,generation:'1'});await policy();
  const [metadata]=await bucket.file(intent.object).getMetadata();
  const found={...intent,generation:metadata.generation};await read(found);return found;
 }
 return {write,read,locate,remove,verifyDeleted,versions,policy};
}
module.exports={createFirebaseCustody,matchesProvisioningProof,canonical,hash,sha,id,valid};
