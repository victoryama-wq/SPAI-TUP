// Switch only the compiled frontend pointer; never imports data or creates jobs.
import assert from 'node:assert/strict';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {sourceVersion} from '../../release-review/source-version.mjs';
const root=process.cwd(),file=resolve(root,'.local/unified-working/current.json');
const original=await readFile(file),meta=JSON.parse(original),identity=sourceVersion(root);
const test=JSON.parse(await readFile(resolve(root,'.local/native-copy-tests/run-Q8tOpU/results.json'),'utf8'));
assert.equal(test.results.length,5);assert(test.results.every(x=>x.status==='PASS_LOCAL_SIMULADO'));
assert.equal(identity.applicationFingerprint,test.source.applicationFingerprint);assert.equal(identity.head,test.source.head);
const build=resolve(root,'.local/native-copy-build-20261111/browser');assert.equal(build,test.build);await readFile(join(build,'index.html'));
const checkpoint=JSON.parse(await readFile(join(meta.folder,'latest-export.json'),'utf8'));
assert(checkpoint.checkpoint.startsWith(meta.folder));
const proof=JSON.parse(await readFile(join(checkpoint.checkpoint,'checkpoint.json'),'utf8'));assert.equal(proof.sqliteIntegrity,'ok');
for(const [path,info] of Object.entries(proof.files)){const bytes=await readFile(join(checkpoint.checkpoint,path));assert.equal(createHash('sha256').update(bytes).digest('hex'),info.sha256);}
const walk=async dir=>(await Promise.all((await readdir(dir,{withFileTypes:true})).map(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]))).flat();
const hash=createHash('sha256');for(const p of (await walk(build)).filter(p=>!p.endsWith('demo-version.json')).sort())hash.update(relative(build,p)).update(await readFile(p));
const folder=resolve(root,'.local/native-copy-preservation');await writeFile(join(folder,'previous-pointer.json'),original,{flag:'wx'});
const next={...meta,build,codeIdentity:identity,compilation:'spai-copias-native-'+identity.applicationFingerprint.slice(0,12),realDestruction:false};
await writeFile(file,JSON.stringify(next,null,2));
const result={at:new Date().toISOString(),base:identity.head,applicationFingerprint:identity.applicationFingerprint,compilation:next.compilation,artifactSha256:hash.digest('hex'),checkpoint:checkpoint.checkpoint,filesVerified:Object.keys(proof.files).length,unchanged:{run:meta.run,scenario:meta.scenario,folder:meta.folder},noSeed:true,noAcademicWrites:true};
await writeFile(join(folder,'frontend-switch.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));
