import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {root,config,password,localEnvironment} from '../local/config.mjs';
import {fixtures} from '../local/fixtures.mjs';
import {classify} from '../e2-r02/rules-diagnostic/classifier.mjs';
if(config.firestore!==24080||process.env.SPAI_LOCAL_TEST_SLOT!=='r04-revision'||process.env.SPAI_R04_RULES_ISOLATED!=='true')throw Error('Usar emulators:exec y firebase.recovery-rules.json, nunca el emulador de revisión.');
Object.assign(process.env,localEnvironment());process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:26080';
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),folder=resolve(root,'docs/evidence/r04-recuperacion',sha.slice(0,12)),run=Date.now().toString(36),origin='http://127.0.0.1:26080',base=origin+'/v1/projects/demo-spai-tup/databases/(default)/documents';
const require=createRequire(resolve(root,'functions/package.json')),admin=require('firebase-admin'),app=admin.initializeApp({projectId:'demo-spai-tup'},'r04-rules-only'),db=app.firestore();
assert.equal((await db.listCollections()).length,0,'El emulador exclusivo de Rules debe estar vacío.');
await db.doc('usuarios/demo-sistemas').create(fixtures().find(x=>x.path==='usuarios/demo-sistemas').data);
await db.doc('recuperacion_asignaciones/private-fixture').create({state:'RECOVERABLE',snapshot:{moodleId:'privado-ficticio'}});
const rules=readFileSync(resolve(root,'firestore.rules'),'utf8');
const signIn=await fetch('http://127.0.0.1:25099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-spai-tup-not-a-real-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'demo.sistemas@tecplayacar.edu.mx',password,returnSecureToken:true})}).then(r=>r.json());assert.equal(signIn.localId,'demo-sistemas');const token=signIn.idToken;
async function call(method,path,body){
 // Reload only on exclusive 26080: bind coverage to this request, without changing review Rules.
 const loaded=await fetch(origin+'/emulator/v1/projects/demo-spai-tup:securityRules',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});assert.equal(loaded.status,200);
 const r=await fetch(base+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),response=await r.json();const coverage=await fetch(origin+'/emulator/v1/projects/demo-spai-tup:ruleCoverage').then(r=>r.json());return {request:{method,path,...(body?{body}:{}),uid:'demo-sistemas',authorization:'ephemeral emulator token omitted'},response:{status:r.status,body:response},coverage};}
const id='RULESCONTROL'+run.toUpperCase(),writeControl=await call('POST','/asignaturas?documentId='+id,{fields:{subjectId:{stringValue:id},name:{stringValue:'Control positivo ficticio recuperación'},status:{stringValue:'Activo'}}}),readControl=await call('GET','/asignaturas/'+id);
const positiveWrite=classify({...writeControl,expected:'allow',operation:'create'}),positiveRead=classify({...readControl,expected:'allow',operation:'get'}),cases=[];
for(const [name,operation,evidence,positive] of [
 ['REC-RULES-LECTURA-PRIVADA','get',await call('GET','/recuperacion_asignaciones/private-fixture'),positiveRead],
 ['REC-RULES-ESCRITURA-PRIVADA','create',await call('POST','/recuperacion_asignaciones?documentId=forbidden-'+run,{fields:{state:{stringValue:'RESTORED'}}}),positiveWrite],
])cases.push({id:name,...evidence,classification:classify({...evidence,expected:'deny',operation,positive,requestBound:true})});
mkdirSync(folder,{recursive:true});writeFileSync(resolve(folder,'rules.json'),JSON.stringify({sha,at:new Date().toISOString(),port:26080,reviewEmulatorUntouched:true,rulesSha256:createHash('sha256').update(rules).digest('hex'),classifier:'tools/e2-r02/rules-diagnostic/classifier.mjs (unchanged)',positiveRead:{...readControl,classification:positiveRead},positiveWrite:{...writeControl,classification:positiveWrite},cases},null,2));
await app.delete();assert.equal(positiveWrite.status,'PASS');assert.equal(positiveRead.status,'PASS');
for(const c of cases){console.log(c.id+' '+c.classification.status);assert.equal(c.classification.status,'PASS',JSON.stringify(c.classification));}
