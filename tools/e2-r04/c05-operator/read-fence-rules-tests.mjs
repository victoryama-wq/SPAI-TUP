// Directed OPEN/LOCKED read regression; uses only the unused fixture target DB.
// Does not write the review/source DB or start another listener.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fields,profile} from '../c05-plan/fixtures.mjs';
import {classify} from '../../e2-r02/rules-diagnostic/classifier.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const root=process.cwd(),project='demo-spai-r04-c05-plan-target',host='http://127.0.0.1:26080';
const base=host+'/v1/projects/'+project+'/databases/(default)/documents';
const rules=await readFile(resolve(root,'firestore.rules'),'utf8');
const restoreRules=await readFile(resolve(root,'tools/e2-r04/c05-plan/deny-client.rules'),'utf8');
const out=resolve(root,'.local/l03-read-rules/'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const results=[],controls={},tokens={};
const req=async(url,method='GET',body,token='owner')=>{
 const r=await fetch(url,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
 return{status:r.status,body:await r.json()};
};
const load=async content=>assert.equal((await req(host+'/emulator/v1/projects/'+project+':securityRules','PUT',{rules:{files:[{name:'firestore.rules',content}]}})).status,200);
const put=async(path,data)=>assert.equal((await req(base+'/'+path,'PATCH',{fields:fields(data)})).status,200);
const collections=await req(base+':listCollectionIds','POST',{});
assert.equal(collections.status,200);
assert.equal((collections.body.collectionIds??[]).length,0,'Only a previously empty target DB is allowed. No reset is performed.');
for(const [uid,email] of [['sistemas-ficticio','sistemas.l03@example.invalid'],['auxiliar-ficticio','auxiliar.l03@example.invalid']]){
 const login=await req('http://127.0.0.1:25099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-only','POST',{email,password:'Demo-only-2026!',returnSecureToken:true},null);
 assert.equal(login.status,200);tokens[uid]=login.body.idToken;
 await put('usuarios/'+uid,{...profile,authUid:uid});
}
for(const [path,data] of Object.entries({
 'ciclos/ficticio':{code:'26-3',status:'Cerrado'},
 'bitacora/ficticio':{description:'Control ficticio de lectura',createdAt:'2026-11-11T00:00:00Z'},
 'docentes/ficticio':{fullName:'Docente ficticio'},
 'recuperacion_asignaciones/ficticio':{state:'RECOVERABLE'},
}))await put(path,data);
const check=async(id,path,{uid='sistemas-ficticio',expected='allow',write=false,positive}={})=>{
 await load(rules); // fresh request-bound trace, isolated from the source UI
 const response=await req(base+'/'+path,write?'PATCH':'GET',write?{fields:fields({state:'FINISHED'})}:undefined,uid?tokens[uid]:null);
 const coverage=(await req(host+'/emulator/v1/projects/'+project+':ruleCoverage')).body;
 const classification=classify({expected,operation:write?'update':'get',response,coverage,positive});
 results.push({id,path,expected,classification,response,coverage});
 assert.equal(classification.status,'PASS',JSON.stringify({id,classification,response}));
 return classification;
};
try{
 await put('r04_control/c05-laboratory-fence',{state:'OPEN'});
 for(const uid of Object.keys(tokens))for(const collection of ['ciclos','bitacora','docentes']){
  controls[collection]=await check('OPEN-'+uid+'-'+collection,collection+'/ficticio',{uid});
 }
 await check('NO-AUTH-AUDIT','bitacora/ficticio',{uid:null,expected:'deny',positive:controls.bitacora});
 await put('usuarios/auxiliar-ficticio',{...profile,authUid:'auxiliar-ficticio',status:'Inactivo'});
 await check('REVOKED-AUDIT','bitacora/ficticio',{uid:'auxiliar-ficticio',expected:'deny',positive:controls.bitacora});
 await check('PRIVATE-ARCHIVE-STAYS-DENIED','recuperacion_asignaciones/ficticio',{expected:'deny',positive:controls.bitacora});
 await check('CLIENT-FENCE-WRITE-STAYS-DENIED','r04_control/c05-laboratory-fence',{write:true,expected:'deny',positive:controls.ciclos});
 for(const state of ['LOCKED','UNKNOWN']){
  await put('r04_control/c05-laboratory-fence',{state});
  for(const collection of ['ciclos','bitacora'])await check(state+'-'+collection,collection+'/ficticio',{expected:'deny',positive:controls[collection]});
 }
 await put('r04_control/c05-laboratory-fence',{state:'FINISHED'});
 for(const collection of ['ciclos','bitacora'])await check('FINISHED-'+collection,collection+'/ficticio');
}finally{
 await load(restoreRules); // restore the target's original deny-client policy
 await writeFile(resolve(out,'results.json'),JSON.stringify({version:sourceVersion(root),scope:'Target default DB only; fictional rows, no source/review writes',results},null,2));
 console.log(JSON.stringify({out,results:results.map(({id,classification})=>({id,...classification}))}));
}
