// Private continuity checkpoint. No restore, seed, delete, stop or remote API.
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,mkdtemp,readFile,writeFile,readdir,cp,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {root,config} from '../../local/config.mjs';
import {connect} from '../rat04-03-integration/connection.mjs';

assert.equal(process.env.SPAI_LOCAL_TEST_SLOT,'rat04-01');
assert.equal(process.env.SPAI_LOCAL_TEST_ISOLATED,'true');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC,'true');
assert.equal(config.projectId,'demo-spai-tup');assert.equal(config.hub,56400);
// The existing academic services belong to the accepted consultation checkout.
// Validate its original session instead of creating/replacing a local session.
const {verifyHub}=await import(pathToFileURL(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/tools/local/config.mjs')));
await verifyHub();
const runtime=JSON.parse(await readFile(resolve(root,'.local/unified/running.json'),'utf8'));
const version=JSON.parse(await readFile(resolve(root,'dist/spai-unified/browser/demo-version.json'),'utf8'));
assert.equal(runtime.origin,'http://127.0.0.1:4225');assert.equal(runtime.realDestruction,false);
const response=await fetch(runtime.origin+'/version',{signal:AbortSignal.timeout(5000),redirect:'error'});
assert.equal(response.status,200);const served=await response.json();
assert.equal(served.sha,version.sha);assert.equal(served.artifactSha256,version.artifactSha256);
assert.equal(served.realDestruction,false);
const parent=resolve(root,'.local/unified/checkpoints');await mkdir(parent,{recursive:true});
const folder=await mkdtemp(join(parent,new Date().toISOString().replace(/[:.]/g,'-')+'-'));
const exportPath=join(folder,'academic-emulators');
const exported=await fetch('http://127.0.0.1:56400/_admin/export',{
  method:'POST',headers:{'content-type':'application/json'},redirect:'error',
  body:JSON.stringify({path:exportPath,initiatedBy:'SPAI 4225 private continuity checkpoint',targets:['auth','firestore','storage']}),
  signal:AbortSignal.timeout(60000),
});
assert.equal(exported.status,200,'Export incomplete; do not stop services.');
const metadata=JSON.parse(await readFile(join(exportPath,'firebase-export-metadata.json'),'utf8'));
for(const service of ['auth','firestore','storage'])assert(metadata[service],`Missing ${service}`);

async function fingerprints(dir,prefix=''){
  const result={};
  for(const e of await readdir(dir,{withFileTypes:true})){
    const name=prefix?prefix+'/'+e.name:e.name,absolute=join(dir,e.name);
    if(e.isDirectory())Object.assign(result,await fingerprints(absolute,name));
    else {assert(e.isFile(),'Special links are not accepted');const bytes=await readFile(absolute);result[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};}
  }return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));
}
const custody=resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/.local/rat04-01/custody');
const sourceCustody=await fingerprints(custody);assert(Object.keys(sourceCustody).length>0);
await cp(custody,join(folder,'custody'),{recursive:true,force:false,errorOnExist:true});
assert.deepEqual(await fingerprints(join(folder,'custody')),sourceCustody);
assert.deepEqual(await fingerprints(custody),sourceCustody);
await cp(resolve(root,'dist/spai-unified'),join(folder,'build'),{recursive:true,force:false,errorOnExist:true});
await copyFile(resolve(root,'.local/unified/running.json'),join(folder,'runtime.json'));
await copyFile(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/.local-emulators.isolated.json'),join(folder,'academic-emulator-config.json'));

assert.match(runtime.persistentRun,/^fixture-[a-z0-9-]+$/);assert.equal(runtime.scenario,'fixture-review');
const control=resolve(root,'.local/rat04-03-persistence',runtime.persistentRun,runtime.scenario,'control-simulado.sqlite');
const database=new DatabaseSync(control,{readOnly:true});
await backup(database,join(folder,'lab-control.sqlite'));database.close();
const checkpoint=new DatabaseSync(join(folder,'lab-control.sqlite'),{readOnly:true});
assert.equal(checkpoint.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
const state=JSON.parse(checkpoint.prepare('SELECT state FROM control WHERE id=1').get().state);checkpoint.close();
const jobs=Object.values(state.jobs).map(j=>({id:j.id,state:j.state}));

// Preserve fictional Auth accounts and raw typed profile documents without login.
const env=connect({...runtime.laboratoryServices,project:'demo-spai-dcopy-ui'});
try {
  const users=[];let next;
  do {const page=await env.auth.listUsers(1000,next);users.push(...page.users.map(u=>u.toJSON()));next=page.pageToken;}while(next);
  await writeFile(join(folder,'lab-auth-private.json'),JSON.stringify(users,null,2),{flag:'wx'});
}finally{await env.close();}
const base=`http://127.0.0.1:${runtime.laboratoryServices.fsPort}/v1/projects/demo-spai-dcopy-ui/databases/(default)/documents`;
async function read(url,body){const r=await fetch(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000),redirect:'error'});assert.equal(r.status,200);return r.json();}
const records=[];
async function scan(path=''){
  let next;do{const cols=await read(base+(path?'/'+path:'')+':listCollectionIds',{pageSize:100,...(next?{pageToken:next}:{})});
    for(const c of cols.collectionIds||[]){const p=[path,c].filter(Boolean).join('/');let page;
      do{const q=new URLSearchParams({pageSize:'300',showMissing:'true',...(page?{pageToken:page}:{})});const batch=await read(base+'/'+p+'?'+q);
        for(const d of batch.documents||[]){records.push(d);await scan(d.name.split('/documents/')[1]);}page=batch.nextPageToken;
      }while(page);
    }next=cols.nextPageToken;
  }while(next);
}
await scan();await writeFile(join(folder,'lab-firestore-private.json'),JSON.stringify(records,null,2),{flag:'wx'});
const manifest={purpose:'CHECKPOINT_LOCAL_PRIVADO_NO_CUSTODIA_INSTITUCIONAL',createdAt:new Date().toISOString(),
  gitHead:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),application:version,
  runtime,jobs,files:await fingerprints(folder),checks:{academicExportComplete:true,custodyUnchanged:true,sqliteIntegrity:'ok'},
  restoreTested:false,servicesStopped:false,realDestruction:false,
  warning:'No reset/seed/replay. Prefer existing services. Academic export uses native emulator format; lab Auth/profile JSON requires a reviewed private recovery procedure. Preserve grants and expiry; no automatic renewal.'};
await writeFile(join(folder,'checkpoint.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
console.log(JSON.stringify({folder,files:Object.keys(manifest.files).length,jobs,application:version.compilation,checks:manifest.checks,restoreTested:false,servicesStopped:false},null,2));
