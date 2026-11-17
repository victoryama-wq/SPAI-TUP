// Package existing directed runs; no tests, emulator calls, demo writes or services.
import {readFile,writeFile,mkdir,readdir,copyFile} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {root} from '../c05-plan/firestore-lab.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const run=resolve(root,process.argv[2]||''),edge=resolve(root,process.argv[3]||'');
if(!run.includes('l03-integrated-')||!edge.includes('l03-'))throw Error('Explicit existing L03 run folders required.');
const out=resolve(root,'docs/evidence/r04-l03-20261111');await mkdir(out); // never overwrite evidence
const load=async p=>JSON.parse(await readFile(p,'utf8'));
const final=await load(join(run,'results.json')),version=sourceVersion(root);
if(final.codeChangedDuringRun||final.version.applicationFingerprint!==version.applicationFingerprint)throw Error('Final run does not identify current application.');
if(final.labError||final.results.some(r=>r.status!=='PASS'))throw Error('Final integration run is not conclusive.');
const copy=async(from,to)=>{await mkdir(resolve(out,to,'..'),{recursive:true});await copyFile(from,resolve(out,to));};
for(const name of ['results.json','source-version.json','rules-positive.json','rules-controls.json','rules-locked.json','firestore-origin.log'])await copy(join(run,name),name);
for(const name of await readdir(join(run,'browser')))if(/\.(png|json|txt)$/.test(name))await copy(join(run,'browser',name),'browser/'+name);
await copy(join(edge,'results.json'),'edge-results.json');
for(const [arg,name]of [[4,'preflight-results.json'],[5,'process-restart-results.json']]){
 if(!process.argv[arg])throw Error('Explicit directed regression result required: '+name);
 await copy(resolve(root,process.argv[arg]),name);
}
await copy(resolve(root,process.argv[5],'../process-events.json'),'process-events.json');
const reuse=[];
for(const [folder,name]of [['l03-revocation-sxDqLh','security-revocation'],['l03-engine-journal-PxlMak','engine-journal'],['l03-engine-journal-UhNfXs','engine-revocation-race']]){
 const path=resolve(root,'.local/r04-c05-plan',folder,'results.json'),r=await load(path);
 const compared=await Promise.all(['functions/cycles/retirement-fence.js','functions/security/service.js'].map(async path=>{
   const prior=r.version.files.find(f=>f.path===path)?.sha256,actual=hash(await readFile(resolve(root,path)));
   if(!prior||prior!==actual)throw Error('Reused security regression source changed: '+name+' '+path);
   return {path,prior,actual,unchanged:true};
 }));
 reuse.push({execution:name,originalApplicationFingerprint:r.version.applicationFingerprint,compared,limit:'Original execution retained. This comparison concerns the named security sources, not a claim that all application files are unchanged.'});
 await copy(path,name+'.json');
}
await writeFile(join(out,'reused-source-comparison.json'),JSON.stringify(reuse,null,2));
const attempts=[];
for(const folder of ['l03-integrated-zbgrzC','l03-integrated-NuMw7L','l03-integrated-flaffE','l03-integrated-pzvcwL','l03-integrated-ALhz3H']){
 const r=await load(resolve(root,'.local/r04-c05-plan',folder,'results.json'));
 attempts.push({folder,applicationFingerprint:r.version?.applicationFingerprint,passed:r.results?.filter(x=>x.status==='PASS').length,failures:r.results?.filter(x=>x.status!=='PASS'),labError:r.labError,codeChangedDuringRun:r.codeChangedDuringRun});
 await copy(resolve(root,'.local/r04-c05-plan',folder,'results.json'),'earlier-attempts/'+folder+'.json');
}
await writeFile(join(out,'earlier-attempts.json'),JSON.stringify(attempts,null,2));
await copy(resolve(root,'.local/r04-c05-plan/l03-preflight-EAgIsW/results.json'),'earlier-attempts/preflight-before-correction.json');
const checkpoint=resolve(root,'.local/unified/checkpoints/2026-11-10T22-59-27-365Z-NsppwJ'),manifest=await load(join(checkpoint,'checkpoint.json'));
const preserved=[];
for(const [path,expected]of Object.entries(manifest.files))preserved.push({path,expected:expected.sha256,actual:hash(await readFile(resolve(checkpoint,path)))});
await writeFile(join(out,'demo-preservation.json'),JSON.stringify({checkpoint:relative(root,checkpoint),checkedAt:new Date().toISOString(),files:preserved,unchanged:preserved.every(r=>r.expected===r.actual),servicesStarted:false,acceptedDataWritten:false},null,2));
async function tree(path,prefix=''){const rows=[];for(const e of await readdir(path,{withFileTypes:true})){const p=join(path,e.name),r=prefix+e.name;if(e.isDirectory())rows.push(...await tree(p,r+'/'));else rows.push({path:r,sha256:hash(await readFile(p))});}return rows.sort((a,b)=>a.path.localeCompare(b.path));}
const buildPath=resolve(root,'.local/l03-ui-build-20261111'),buildFiles=await tree(buildPath);
await writeFile(join(out,'identity.json'),JSON.stringify({head:version.head,worktreeModified:true,applicationFingerprint:version.applicationFingerprint,toolFingerprint:final.evaluatedToolsFingerprint,toolFiles:final.evaluatedTools,compilation:'l03-local-'+version.applicationFingerprint.slice(0,12),buildPath:relative(root,buildPath),buildFingerprint:hash(JSON.stringify(buildFiles)),buildFiles,originRun:relative(root,run),edgeRun:relative(root,edge),scope:'local fixture-only; neither base SHA alone nor production deployment'},null,2));
await writeFile(join(out,'manifest.json'),JSON.stringify({createdAt:new Date().toISOString(),files:await tree(out),warning:'Technical evidence executed by Codex. Not human acceptance or production verification.'},null,2));
console.log(JSON.stringify({out,applicationFingerprint:version.applicationFingerprint,preserved:preserved.length,unchanged:preserved.every(r=>r.expected===r.actual)}));
