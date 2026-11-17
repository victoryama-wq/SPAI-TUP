'use strict';
// Future authorized provisioning only. Never reads/prints a secret value.
const {randomBytes}=require('node:crypto');
const makePreviewKey=()=>Buffer.from(randomBytes(48).toString('base64url'),'utf8');
module.exports={makePreviewKey};
const resource='projects/spai-6ef68/secrets/SPAI_USER_DELETION_PREVIEW_KEY';
if(require.main===module){if(!process.argv.includes('--create-missing-version')){
 console.log(JSON.stringify({state:'PREPARED_NOT_EXECUTED',resource,action:'Create the first random version only if none exists; no rotation'}));
}else{
 (async()=>{
  if(process.env.FIRESTORE_EMULATOR_HOST)throw Error('INSTITUTIONAL_PROVISIONING_REJECTS_EMULATOR');
  const {GoogleAuth}=require('google-auth-library');
  const client=await new GoogleAuth({scopes:['https://www.googleapis.com/auth/cloud-platform']}).getClient();
  const versions=(await client.request({url:'https://secretmanager.googleapis.com/v1/'+resource+'/versions?pageSize=1'})).data.versions||[];
  if(versions.length)throw Error('EXISTING_VERSION_REQUIRES_REVIEW_NO_ROTATION');
  // Environment-bound secrets must be printable UTF-8, not raw random bytes.
  const payload=makePreviewKey();
  try{
   const result=await client.request({url:'https://secretmanager.googleapis.com/v1/'+resource+':addVersion',method:'POST',data:{payload:{data:payload.toString('base64')}}});
   console.log(JSON.stringify({state:'VERSION_CREATED',name:result.data.name}));
  }finally{payload.fill(0);}
 })().catch(e=>{console.error(JSON.stringify({state:'NOT_CONFIRMED',code:e.code||e.name}));process.exitCode=1;});
}}
