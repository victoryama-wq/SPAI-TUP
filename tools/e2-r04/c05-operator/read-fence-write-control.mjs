// Complements the read regression with an authorized write control on the
// same isolated target fixture DB. Never touches the review/source DB.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fields} from '../c05-plan/fixtures.mjs';
import {classify} from '../../e2-r02/rules-diagnostic/classifier.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const project='demo-spai-r04-c05-plan-target',host='http://127.0.0.1:26080';
const base=host+'/v1/projects/'+project+'/databases/(default)/documents/';
const out=resolve('.local/l03-read-rules/write-control-'+Date.now());await mkdir(out,{recursive:true});
const req=async(url,method,body,token='owner')=>{const r=await fetch(url,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,body:await r.json()};};
assert.equal((await req(base+'r04_control/c05-laboratory-fence','GET')).body.fields.state.stringValue,'FINISHED');
assert.equal((await req(base+'docentes/ficticio','GET')).body.fields.fullName.stringValue,'Docente ficticio');
const login=await req('http://127.0.0.1:25099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-only','POST',{email:'sistemas.l03@example.invalid',password:'Demo-only-2026!',returnSecureToken:true});
assert.equal(login.status,200);const token=login.body.idToken;
const load=async content=>assert.equal((await req(host+'/emulator/v1/projects/'+project+':securityRules','PUT',{rules:{files:[{name:'firestore.rules',content}]}})).status,200);
const rules=await readFile('firestore.rules','utf8'),restore=await readFile('tools/e2-r04/c05-plan/deny-client.rules','utf8'),results=[];
try{
 await load(rules);
 const subject='READ-CONTROL-'+Date.now();
 const response=await req(base+'asignaturas/'+subject,'PATCH',{fields:fields({subjectId:subject,name:'Control autorizado ficticio',status:'Activo'})},token);
 const coverage=(await req(host+'/emulator/v1/projects/'+project+':ruleCoverage','GET')).body;
 const positive=classify({expected:'allow',operation:'create',response,coverage});
 results.push({id:'AUTHORIZED-CATALOG-WRITE',response,coverage,classification:positive});assert.equal(positive.status,'PASS');
 await load(rules);
 const denied=await req(base+'r04_control/c05-laboratory-fence','PATCH',{fields:fields({state:'OPEN'})},token);
 const trace=(await req(host+'/emulator/v1/projects/'+project+':ruleCoverage','GET')).body;
 const negative=classify({expected:'deny',operation:'update',response:denied,coverage:trace,positive});
 results.push({id:'CONTROL-WRITE-DENIED',response:denied,coverage:trace,classification:negative});assert.equal(negative.status,'PASS');
 assert.equal((await req(base+'r04_control/c05-laboratory-fence','GET')).body.fields.state.stringValue,'FINISHED');
}finally{
 await load(restore);await writeFile(resolve(out,'results.json'),JSON.stringify({version:sourceVersion(process.cwd()),results},null,2));
 console.log(JSON.stringify({out,results:results.map(({id,classification})=>({id,...classification}))}));
}
