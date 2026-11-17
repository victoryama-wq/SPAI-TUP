// Only the changed plan-summary projection; controlled reads, no network or demo.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {root} from '../c05-plan/firestore-lab.mjs';
import {principal,profile,fields} from '../c05-plan/fixtures.mjs';
import {createRetirementOperator} from './service.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const output=await mkdtemp(join(root,'.local/r04-c05-plan/l03-summary-'));
const version=sourceVersion(root),results=[];
const source={read:{namespace:'projects/demo-spai-r04-c05-plan-source/databases/c05-retire-summary',
  get:async path=>{assert.equal(path,'usuarios/'+principal.uid);return{exists:true,fields:fields(profile)};}}};
const service=await createRetirementOperator({source,destination:()=>{throw Error('No destination allowed');},folder:output,version});
const cases=[
  ['L03-SUMMARY-PREPARANDO',{state:'PREPARANDO'},[{code:'PREPARACION_INCOMPLETA',reason:'La preparación no terminó. No se autoriza ejecutar ni generar otra copia automáticamente.'}]],
  ['L03-SUMMARY-EXISTING-BLOCKER',{state:'BLOQUEADO',blockers:[{code:'ESQUEMA_NO_SOPORTADO',path:'desconocido/uno'}]},[{code:'ESQUEMA_NO_SOPORTADO',path:'desconocido/uno'}]],
  ['L03-SUMMARY-FAILURE-AND-BLOCKER',{state:'INVALIDADO',failure:'COPIA_INVALIDA',failureDetail:'Huella distinta',blockers:[{code:'ORIGEN_CAMBIO',reason:'Corte obsoleto'}]},[{code:'ORIGEN_CAMBIO',reason:'Corte obsoleto'},{code:'COPIA_INVALIDA',reason:'Huella distinta'}]],
  ['L03-SUMMARY-NO-DUPLICATE',{state:'INVALIDADO',failure:'COPIA_INVALIDA',failureDetail:'Huella distinta',blockers:[{code:'COPIA_INVALIDA',reason:'Huella distinta'}]},[{code:'COPIA_INVALIDA',reason:'Huella distinta'}]],
];
for(const [id,manifest,expected]of cases){
  const folder=join(output,'operator-artifacts',id);await mkdir(folder);
  await writeFile(join(folder,manifest.state==='PREPARANDO'?'operator-reservation.json':'manifiesto.json'),JSON.stringify({planId:id,requestedCycle:{cycleId:'z-anterior',cycleCode:'26-3'},...manifest}),{flag:'wx'});
  try{const result=await service.execute(principal,{action:'status',planId:id});assert.deepEqual(result.plan?.blockers??result.blockers,expected);results.push({id,status:'PASS',observed:result});}
  catch(e){results.push({id,status:'FAIL',error:e.stack});}
}
const evaluatedFiles=await Promise.all(['tools/e2-r04/c05-operator/service.mjs','tools/e2-r04/c05-operator/summary-tests.mjs'].map(async path=>({path,sha256:createHash('sha256').update(await readFile(join(root,path))).digest('hex')})));
await writeFile(join(output,'results.json'),JSON.stringify({version,evaluatedFiles,results,scope:'Controlled service projection only; no HTTP/Auth/Firestore/browser coverage'},null,2));
console.log(JSON.stringify({output,results}));process.exitCode=results.some(r=>r.status!=='PASS')?1:0;
