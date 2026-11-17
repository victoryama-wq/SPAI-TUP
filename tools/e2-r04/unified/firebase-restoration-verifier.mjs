// Systems' existing emulator/restore tools, driven by one IAM-only claim.
// Importing this module performs no network calls or institutional writes.
import {mkdir,mkdtemp,realpath,rm,access,readFile,writeFile,rename,unlink,open} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {resolve,join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {withFirestoreLab} from '../c05-plan/firestore-lab.mjs';
import {restoreVerifiedCopy} from '../c05-plan/plan.mjs';
const require=createRequire(import.meta.url);
export async function verifyPackage(task,{workRoot,lab=withFirestoreLab,restore=restoreVerifiedCopy,onTemporary=async()=>{}}){
 const root=await realpath(workRoot);
 if(dirname(root)===root)throw Error('R04_OWNED_WORK_DIRECTORY_REQUIRED');
 const temporary=await mkdtemp(join(root,'r04-verifier-'));
 const expected=resolve(temporary);
 let verification={archiveGeneration:task.archive.generation,archiveSha256:task.archive.sha256,
  documents:0,sourceSha256:null,restoredSha256:null,destination:null,cleanupVerified:false,
  workersStarted:false,authImported:false,storageImported:false,temporaryResource:expected};
 let attempted=false,stopped=false;
 try{
  await onTemporary(expected);
  attempted=true;
  await lab(temporary,async runtime=>{
   const name='c05-verifier-'+task.claimId.replaceAll('-','').slice(0,24);
   try{verification={...verification,...await restore(task.copy,runtime.target(name).destination,task.manifest)};}
   catch(error){verification.failure=String(error.code||'RESTORATION_FAILED');}
  });
  stopped=true;
 }catch(error){verification.failure=String(error.code||'RESTORATION_FAILED');}
 finally{
  // Never clean another run, a symlink target, a shared working directory, or
  // an emulator that is still running. withFirestoreLab awaits owned shutdown.
  try{
   if(attempted&&!stopped||dirname(expected)!==root||!basename(expected).startsWith('r04-verifier-')||await realpath(temporary)!==expected)throw Error('R04_CLEANUP_BOUNDARY');
   await rm(expected,{recursive:true,force:false});
   try{await access(expected);}catch(e){if(e.code==='ENOENT')verification.cleanupVerified=true;else throw e;}
  }catch{verification.cleanupVerified=false;}
 }
 return verification;
}
export async function runOnce({call,workRoot,verify=verifyPackage}){
 const root=await realpath(workRoot),journal=join(root,'r04-verifier-receipt.json'),lock=join(root,'r04-verifier.lock');
 // A dead process leaves an explicit lock; another process must not assume
 // the first emulator/temporary copy stopped just because a lease elapsed.
 let handle;try{handle=await open(lock,'wx',0o600);}catch(e){if(e.code==='EEXIST')return {state:'BLOCKED',reason:'ORIGINAL_LOCAL_RUN_REQUIRES_REVIEW',resource:lock};throw e;}
 const save=async row=>{const temp=journal+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(row),{flag:'wx',mode:0o600});await rename(temp,journal);};
 try{
  let record;try{record=JSON.parse(await readFile(journal,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(record?.phase==='RUNNING')return {state:'BLOCKED',reason:'ORIGINAL_TEMPORARY_COPY_REQUIRES_REVIEW',resource:record.temporaryResource||journal};
  if(!record){record={phase:'CLAIM',claimId:randomUUID()};await save(record);}
  if(record.phase==='CLAIM'){
   const task=await call({action:'claim',claimId:record.claimId});
   if(!task){await unlink(journal);return {state:'IDLE'};}
   record={phase:'RUNNING',claimId:task.claimId,planId:task.planId};await save(record);
   const verification=await verify(task,{workRoot,onTemporary:async resource=>{record.temporaryResource=resource;await save(record);}});
   record={...record,phase:'RESULT',verification};await save(record);
  }
  const result=await call({action:'complete',planId:record.planId,claimId:record.claimId,verification:record.verification});
  await unlink(journal);return result;
 }finally{await handle.close();await unlink(lock);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(!process.argv.includes('--run'))throw Error('R04_EXPLICIT_RUN_REQUIRED');
 const endpoint=process.env.SPAI_R04_VERIFIER_ENDPOINT,workRoot=process.env.SPAI_R04_VERIFIER_WORK;
 if(endpoint!=='https://us-central1-spai-6ef68.cloudfunctions.net/r04RestorationVerifier'||!workRoot)throw Error('R04_VERIFIER_CONFIGURATION_REQUIRED');
 const {GoogleAuth}=require('google-auth-library');
 // ADC must impersonate the separately authorized verifier service account.
 // No keys or Firebase users are accepted by this endpoint.
 const client=await new GoogleAuth().getIdTokenClient(endpoint);
 const call=async data=>(await client.request({url:endpoint,method:'POST',data,timeout:300000})).data;
 console.log(JSON.stringify(await runOnce({call,workRoot})));
}
