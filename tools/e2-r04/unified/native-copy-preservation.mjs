// Read-only comparison around the frontend replacement. No export/import/seed.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const root=process.cwd(),mode=process.argv[2];assert(['before','after'].includes(mode));
const folder=resolve(root,'.local/native-copy-preservation');await mkdir(folder,{recursive:true});
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
Object.assign(process.env,{FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:61099',FIRESTORE_EMULATOR_HOST:'127.0.0.1:60080'});
const require=createRequire(resolve(root,'functions/package.json'));
const {initializeApp}=require('firebase-admin/app'),{getFirestore}=require('firebase-admin/firestore');
const app=initializeApp({projectId:'demo-spai-tup'},'native-copy-preservation'),db=getFirestore(app);
function canonical(v){if(v===null||typeof v!=='object')return v;if(Buffer.isBuffer(v))return {bytes:v.toString('base64')};if(typeof v.toMillis==='function')return {seconds:v.seconds,nanoseconds:v.nanoseconds};if(typeof v.path==='string'&&v.firestore)return {reference:v.path};if(Array.isArray(v))return v.map(canonical);return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));}
const hash=v=>createHash('sha256').update(typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(canonical(v))).digest('hex');
const documents={},counts={};
async function scan(parent){for(const col of await parent.listCollections()){const refs=await col.listDocuments();for(const ref of refs){const doc=await ref.get();if(doc.exists){documents[ref.path]=hash(doc.data());counts[col.id]=(counts[col.id]??0)+1;}await scan(ref);}}}
let records;
try{await scan(db);const sqlite=new DatabaseSync(join(root,'.local/rat04-03-persistence',meta.run,meta.scenario,'control-simulado.sqlite'),{readOnly:true});
try{const tables=sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();records={tables};
// Business records only: session authorization/clock checks are administrative reads.
const stateRow=sqlite.prepare('SELECT * FROM control').get();
records.control=stateRow;
records.objects=sqlite.prepare('SELECT * FROM objects ORDER BY object_key').all();
records.providerReceipts=sqlite.prepare('SELECT * FROM provider_receipts ORDER BY attempt_id').all();
}finally{sqlite.close();}}finally{await app.delete();}
const stateValue=Object.values(records.control).find(v=>typeof v==='string'&&v.startsWith('{'));const state=JSON.parse(stateValue);
const business={jobs:state.jobs,requests:state.integration.requests,plans:state.integration.plans,trace:state.integration.trace,objects:records.objects,providerReceipts:records.providerReceipts};
const files={};async function archive(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())await archive(p);else if(e.isFile())files[relative(meta.folder,p)]=hash(await readFile(p));}}
for(const name of ['custody','operator'])await archive(join(meta.folder,name));
const report={at:new Date().toISOString(),mode,run:meta.run,scenario:meta.scenario,documents,counts,businessHash:hash(business),jobs:Object.values(state.jobs).map(j=>({id:j.id,state:j.state})),custodyAndOperator:files};
if(mode==='after'){const previous=JSON.parse(await readFile(join(folder,'before.json'),'utf8'));assert.equal(report.run,previous.run);assert.deepEqual(report.documents,previous.documents);assert.equal(report.businessHash,previous.businessHash);assert.deepEqual(report.custodyAndOperator,previous.custodyAndOperator);report.conservation='PASS_UNCHANGED';}
await writeFile(join(folder,mode+'.json'),JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({mode,documents:Object.keys(documents).length,counts,businessHash:report.businessHash,jobs:report.jobs,files:Object.keys(files).length,conservation:report.conservation}));
