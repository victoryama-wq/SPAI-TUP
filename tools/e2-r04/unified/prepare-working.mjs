// Recover copies, never overwrite an accepted checkpoint or replay its operations.
import assert from 'node:assert/strict';
import {readFile,mkdir,mkdtemp,cp,copyFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {sourceVersion} from '../../release-review/source-version.mjs';
const root=resolve(import.meta.dirname,'../../..');
const sourceCheckpoint='.local/unified/checkpoints/2026-11-10T22-59-27-365Z-NsppwJ';
const checkpoint=resolve(root,sourceCheckpoint);
const saved=JSON.parse(await readFile(join(checkpoint,'checkpoint.json'),'utf8'));
for(const [path,info] of Object.entries(saved.files)){
  const bytes=await readFile(join(checkpoint,path));
  assert.equal(bytes.length,info.bytes,path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),info.sha256,path);
}
await mkdir(resolve(root,'.local/unified-working'),{recursive:true});
const folder=await mkdtemp(resolve(root,'.local/unified-working/working-'));
await cp(join(checkpoint,'academic-emulators'),join(folder,'academic-import'),{recursive:true,errorOnExist:true,force:false});
await cp(join(checkpoint,'custody'),join(folder,'custody'),{recursive:true,errorOnExist:true,force:false});
const run='fixture-unified-'+randomUUID(),scenario='fixture-review';
const lab=resolve(root,'.local/rat04-03-persistence',run,scenario);await mkdir(lab,{recursive:true});
await copyFile(join(checkpoint,'lab-control.sqlite'),join(lab,'control-simulado.sqlite'));
const codeIdentity=sourceVersion(root),build=join(folder,'build/browser');
const compilation='spai-unified-working-'+codeIdentity.applicationFingerprint.slice(0,12);
const candidate={sourceCheckpoint,folder,run,scenario,build,codeIdentity,compilation,realDestruction:false,
  previousApplication:saved.application,previousJobs:saved.jobs,recoveredAt:new Date().toISOString(),
  note:'Working copies only. No accepted source, history, fixture operation or original SQLite is changed.'};
await writeFile(join(folder,'candidate.json'),JSON.stringify(candidate,null,2),{flag:'wx'});
// Preserve the current L03 working state separately, without merging conflicting cycles.
const l03=JSON.parse(await readFile(resolve(root,'.local/l03-review/running.json'),'utf8'));
await cp(l03.folder,join(folder,'preserved-l03'),{recursive:true,errorOnExist:true,force:false});
const cfg=JSON.parse(await readFile(join(checkpoint,'academic-emulator-config.json'),'utf8'));
await writeFile(resolve(root,'.local-emulators.unified.json'),JSON.stringify(cfg,null,2));
await writeFile(resolve(root,'.local/unified-working/current.json'),JSON.stringify(candidate,null,2));
console.log(JSON.stringify({folder,run,compilation,checkpointFilesVerified:Object.keys(saved.files).length,jobs:saved.jobs}));
execFileSync(process.execPath,['node_modules/@angular/cli/bin/ng.js','build','--configuration','unified','--output-path',join(folder,'build')],{cwd:root,stdio:'inherit',windowsHide:true});
const files=async p=>(await Promise.all((await readdir(p,{withFileTypes:true})).map(e=>e.isDirectory()?files(join(p,e.name)):[join(p,e.name)]))).flat();
const digest=createHash('sha256');for(const f of (await files(build)).sort())digest.update(relative(build,f)).update(await readFile(f));
const version={sha:codeIdentity.head,worktreeModified:true,applicationFingerprint:codeIdentity.applicationFingerprint,compilation,
  scenario:'unified-4225',production:false,realDestruction:false,artifactSha256:digest.digest('hex'),builtAt:new Date().toISOString(),
  humanAcceptance:'PENDIENTE_DE_INTEGRACION',sourceCheckpoint,acceptedDataModified:false};
await writeFile(join(build,'demo-version.json'),JSON.stringify(version,null,2));
console.log(JSON.stringify(version));
