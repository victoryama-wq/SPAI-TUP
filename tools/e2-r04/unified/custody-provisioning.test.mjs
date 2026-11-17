import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const req=createRequire(import.meta.url),{createFirebaseCustody,matchesProvisioningProof}=req('../../../functions/r04/firebase-custody');
const metadata={name:'spai-6ef68-academic-r04',projectNumber:'498841496215',generation:'12345',metageneration:'2',timeCreated:'2026-11-14T16:11:28.031Z',
 softDeletePolicy:{retentionDurationSeconds:'0'},versioning:{enabled:false},iamConfiguration:{uniformBucketLevelAccess:{enabled:true},publicAccessPrevention:'enforced'}};
const proof={schemaVersion:1,source:'TERRAFORM_CREATE_AND_ADMIN_ACTIVITY',name:metadata.name,projectNumber:metadata.projectNumber,generation:metadata.generation,
 metageneration:'2',timeCreated:metadata.timeCreated,planSha256:'a'.repeat(64),softDeleteDisabledAtCreation:true,createEvent:'create-fixture',iamOnlyEvents:['iam-fixture']};
const locator={bucket:metadata.name,object:'r04/cycles/fixture/fixture/archive.json',generation:'10',sha256:'b'.repeat(64),bytes:10};
const missing=()=>Object.assign(Error('provider missing policy'),{code:400,errors:[{reason:'invalid',message:'Soft delete policy is required to list soft-deleted versions'}]});
const bucket={name:metadata.name,getMetadata:async()=>[{...metadata}],getFiles:async query=>{if(query.softDeleted)throw missing();return [[],null];}};
const cases=[],pass=name=>cases.push({name,state:'PASS'});
assert(matchesProvisioningProof(metadata,proof));assert.equal((await createFirebaseCustody(bucket,{provisioningProof:async()=>proof}).verifyDeleted(locator)).state,'VERIFIED_STORAGE');
pass('Actual GCS invalid response with exact incarnation, revision and reviewed IAM-only provenance verifies empty version history');
for(const field of ['generation','metageneration','timeCreated','projectNumber']){
 const altered={...metadata,[field]:'changed'},other={...bucket,getMetadata:async()=>[altered]};
 await assert.rejects(createFirebaseCustody(other,{provisioningProof:async()=>proof}).verifyDeleted(locator));
}pass('Changed bucket incarnation, metadata, creation time or project cannot reuse prior provenance');
await assert.rejects(createFirebaseCustody(bucket).verifyDeleted(locator));pass('Metadata revision 2 without creation evidence remains blocked');
for(const changed of [{...proof,softDeleteDisabledAtCreation:false},{...proof,iamOnlyEvents:[]},{...proof,planSha256:''}])assert(!matchesProvisioningProof(metadata,changed));
pass('Unknown creation policy, incomplete IAM chain or absent plan identity is rejected');
for(const error of [Object.assign(Error('denied'),{code:403}),Object.assign(Error('other'),{code:400,errors:[{reason:'invalid',message:'Other invalid argument'}]})]){
 const other={...bucket,getFiles:async query=>{if(query.softDeleted)throw error;return [[],null];}};
 await assert.rejects(createFirebaseCustody(other,{provisioningProof:async()=>proof}).verifyDeleted(locator));
}pass('Permissions errors and unrelated 400 responses never certify absence');
const readable={...bucket,getFiles:async()=>[[],null]};assert.equal((await createFirebaseCustody(readable).verifyDeleted(locator)).state,'VERIFIED_STORAGE');
pass('A successful actual soft-deleted-version inventory remains independently usable');
const visible={...bucket,getFiles:async query=>query.softDeleted?Promise.reject(missing()):[[{name:locator.object,metadata:{generation:'10'}}],null]};
assert.equal((await createFirebaseCustody(visible,{provisioningProof:async()=>proof}).verifyDeleted(locator)).state,'UNCERTAIN');
pass('A remaining selected generation never becomes a verified deletion');
const folder=resolve(process.argv[2]);await mkdir(folder,{recursive:true});
const report={cases,provider:'Local SDK doubles matching observed response',realFirebaseTouched:false,humanAcceptance:false,executor:'Codex'};
await writeFile(join(folder,'custody-provisioning-validation.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
