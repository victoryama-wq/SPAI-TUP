// Private continuity checkpoint of the current unified demo; never restore or seed.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,cp,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../../..');
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
const served=await (await fetch('http://127.0.0.1:4225/version',{redirect:'error',signal:AbortSignal.timeout(5000)})).json();
assert.equal(served.applicationFingerprint,meta.codeIdentity.applicationFingerprint);assert.equal(served.realDestruction,false);
const folder=await mkdtemp(join(meta.folder,'continuity-'));
const path=join(folder,'academic-emulators');
const r=await fetch('http://127.0.0.1:56400/_admin/export',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path,initiatedBy:'SPAI unified continuity',targets:['auth','firestore','storage']}),redirect:'error',signal:AbortSignal.timeout(60000)});
assert(r.ok,'LOCAL_EXPORT_FAILED');
const exportMeta=JSON.parse(await readFile(join(path,'firebase-export-metadata.json'),'utf8'));
for(const service of ['auth','firestore','storage'])assert(exportMeta[service]);
const db=new DatabaseSync(join(root,'.local/rat04-03-persistence',meta.run,meta.scenario,'control-simulado.sqlite'),{readOnly:true});
try{db.prepare('VACUUM INTO ?').run(join(folder,'lab-control.sqlite'));}finally{db.close();}
const check=new DatabaseSync(join(folder,'lab-control.sqlite'),{readOnly:true});
assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check,'ok');check.close();
for(const name of ['custody','operator'])await cp(join(meta.folder,name),join(folder,name),{recursive:true,force:false,errorOnExist:true});
await writeFile(join(folder,'application.json'),JSON.stringify(served,null,2),{flag:'wx'});
async function files(dir,prefix=''){const out={};for(const e of await readdir(dir,{withFileTypes:true})){const name=prefix?prefix+'/'+e.name:e.name;if(e.isDirectory())Object.assign(out,await files(join(dir,e.name),name));else{assert(e.isFile());const b=await readFile(join(dir,e.name));out[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};}}return out;}
const manifest={purpose:'CONTINUITY_ONLY_NOT_INSTITUTIONAL_CUSTODY',at:new Date().toISOString(),application:served,files:await files(folder),sqliteIntegrity:'ok',restoreTested:false,originalCheckpointsModified:false,realDestruction:false};
await writeFile(join(folder,'checkpoint.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
await writeFile(join(meta.folder,'latest-export.json'),JSON.stringify({path,at:manifest.at,checkpoint:folder}));
console.log(JSON.stringify({folder,files:Object.keys(manifest.files).length,sqliteIntegrity:'ok',restoreTested:false,originalCheckpointsModified:false}));
