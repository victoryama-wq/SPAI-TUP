// Reclassify only the operation initiated in this run, after checking the
// original request hash and proof that the old preflight ran before effects.
import assert from 'node:assert/strict';
import {copyFile,readFile,readdir,writeFile,rename} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fingerprint} from '../c05-plan/wire.mjs';
const root='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const base=resolve(root,'.local/unified-working/working-copy/operator'),op='cf33885e-402f-400b-b51f-0f5254a9aa5a';
const record=join(base,'operator-records/a105cdab50af1cb938741c3f1ec2756f2eb447a65e3766626cdb4cdec0c19831.json');
const original=await readFile(record),data=JSON.parse(original);
assert.equal(data.state,'UNKNOWN');assert.equal(data.action,'prepare');assert.equal(data.operationId,op);
assert.equal(data.actor?.uid,'demo-sistemas');assert.equal(data.planId,undefined);
assert.equal(data.intent,fingerprint({action:'prepare',operationId:op,cycleId:'demo-26-2',cycleCode:'26-2',expectedRevision:null}));
const plan=await readFile(join(root,'tools/e2-r04/c05-plan/plan.mjs'),'utf8');
assert(plan.indexOf('Number.isSafeInteger(input.expectedRevision)')>0&&plan.indexOf('Number.isSafeInteger(input.expectedRevision)')<plan.indexOf("await mkdtemp(join(outputRoot, 'plan-'))"));
for(const name of await readdir(join(base,'operator-artifacts'))){
  try{const raw=await readFile(join(base,'operator-artifacts',name,'operator-reservation.json'),'utf8');assert(!raw.includes(op),'RESERVA_EXISTENTE');}
  catch(e){if(e.code!=='ENOENT')throw e;}
}
const backup=resolve(import.meta.dirname,'../../../../r04-unknown-invalid-revision-original.json');
await copyFile(record,backup,1);const next={...data,state:'REJECTED',phase:'PREFLIGHT',noEffects:true,
  message:'La revisión se envió vacía; la preparación fue rechazada antes de crear una copia o retirar datos.',
  reconciliation:{method:'HASH_SOLICITUD_Y_PREFLIGHT',originalSha256:createHash('sha256').update(original).digest('hex'),at:new Date().toISOString()}};
const temp=record+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(next,null,2),{flag:'wx'});await rename(temp,record);
console.log(JSON.stringify({operationId:op,state:'REJECTED',noEffects:true,originalSaved:backup}));
