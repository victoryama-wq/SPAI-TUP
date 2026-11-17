// Archive generated test evidence into a NEW folder, never overwrite old runs.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {root} from '../c05-plan/firestore-lab.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const target=join(root,'docs/evidence/r04-l03-continuacion-20261111');
const lab=join(root,'.local/r04-c05-plan');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const readJson=file=>readFile(file,'utf8').then(JSON.parse);
const final=await readJson(join(lab,'l03-copy-failure-Wf3vZU/results.json'));
const summary=await readJson(join(lab,'l03-summary-FUoceG/results.json'));
assert.equal(final.results.length,2);assert.ok(final.results.every(x=>x.status==='PASS'));
assert.equal(summary.results.length,4);assert.ok(summary.results.every(x=>x.status==='PASS'));
assert.ok(final.preserved&&final.codeUnchanged&&!final.labError);
const version=sourceVersion(root);assert.equal(version.applicationFingerprint,final.version.applicationFingerprint);
for(const file of final.evaluatedTools)assert.equal(hash(await readFile(join(root,file.path))),file.sha256,file.path);
const checkpoint=join(root,'.local/unified/checkpoints/2026-11-10T22-59-27-365Z-NsppwJ');
const checkpointManifest=await readJson(join(checkpoint,'checkpoint.json'));
const checkedCheckpoint=[];
for(const [path,item]of Object.entries(checkpointManifest.files)){
  const bytes=await readFile(join(checkpoint,path));assert.equal(bytes.length,item.bytes,path);assert.equal(hash(bytes),item.sha256,path);
  checkedCheckpoint.push({path,sha256:item.sha256,valid:true});
}
const previous=join(root,'docs/evidence/r04-l03-20261111'),oldManifest=await readJson(join(previous,'manifest.json'));
for(const file of oldManifest.files)assert.equal(hash(await readFile(join(previous,file.path))),file.sha256,file.path);
await mkdir(target); // no recursive: an existing evidence folder is an error
for(const [run,files]of [
  ['l03-copy-failure-Wf3vZU',['results.json','preparation-failure.json','confirmation-failure.json','preservation.json']],
  ['l03-summary-FUoceG',['results.json']],
  ['l03-copy-failure-epHK8M',['results.json','preparation-failure.json']],
  ['l03-copy-failure-biZyM4',['results.json']],
]){
  await mkdir(join(target,run));for(const file of files)await copyFile(join(lab,run,file),join(target,run,file));
}
await writeFile(join(target,'identity.json'),JSON.stringify({createdAt:new Date().toISOString(),version,
  adapterSha256:hash(await readFile(join(root,'tools/e2-r04/c05-operator/service.mjs'))),
  evaluatedToolsFingerprint:final.toolsFingerprint,build:'l03-local-a00ab7a1115d (unchanged frontend; not served/rebuilt)',
  newEvidenceExecutor:'Codex; not human acceptance',sourceDirty:true,tests:{combined:2,summaryProjection:4},
  checkpoint:{files:checkedCheckpoint.length,verified:checkedCheckpoint},previousEvidenceFiles:oldManifest.files.length,
  limitations:['No new browser traversal','No new Rules suite','Trusted fixture principal for server test','No demo or production service started','No operational retirement authorization']},null,2));
// The manifest records only evidence produced by this packaging run.
const {readdir}=await import('node:fs/promises');const files=[];
async function visit(relative=''){
  for(const entry of await readdir(join(target,relative),{withFileTypes:true})){
    const path=relative?relative+'/'+entry.name:entry.name;
    if(entry.isDirectory())await visit(path);else files.push({path,sha256:hash(await readFile(join(target,path)))});
  }
}
await visit();await writeFile(join(target,'manifest.json'),JSON.stringify({createdAt:new Date().toISOString(),files:files.sort((a,b)=>a.path.localeCompare(b.path))},null,2));
console.log(JSON.stringify({target,evidenceFiles:files.length,checkpointFiles:checkedCheckpoint.length,oldEvidenceVerified:oldManifest.files.length,adapterSha256:hash(await readFile(join(root,'tools/e2-r04/c05-operator/service.mjs'))),toolsFingerprint:final.toolsFingerprint}));
