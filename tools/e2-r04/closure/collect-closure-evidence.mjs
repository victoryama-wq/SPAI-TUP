// Package completed local checks only. Never starts services or executes application commands.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile,readdir} from 'node:fs/promises';
import {resolve,join,relative,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root=resolve(fileURLToPath(new URL('../../..',import.meta.url)));
const out=join(root,'docs/evidence/r04-closure-20261111');
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const prior=await json(join(root,'docs/evidence/r04-visible-copy-20261111/evaluated-files.json'));
const evaluated={};for(const p of Object.keys(prior))evaluated[p]=sha(await readFile(join(root,p)));
const changed=Object.keys(prior).filter(p=>prior[p]!==evaluated[p]);
assert.deepEqual(changed.sort(),[
 'src/app/core/data/copy-control.service.ts',
 'src/app/features/audit/pages/copy-control.component.html',
 'src/app/features/audit/pages/copy-control.component.ts',
 'src/app/features/audit/pages/retired-cycle-query.component.ts'
].sort());
const referencePath=resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION');
const git=args=>execFileSync('git',['-C',referencePath,...args],{encoding:'utf8',windowsHide:true}).trim();
const reference={path:referencePath,branch:git(['branch','--show-current']),sha:git(['rev-parse','HEAD']),dirty:!!git(['status','--porcelain'])};
assert.equal(reference.sha,'347097660b6d31d71a7c18807930e679a23751ad');
const audit=await json(join(root,'docs/evidence/r04-l05-20261111/2026-11-12T03-20-00-799Z/audit.json'));
const pointerPaths=['.local/unified-working/current.json','.local/unified-working/running.json'];
const pointers={};for(const p of pointerPaths){try{pointers[p]=sha(await readFile(join(referencePath,p)));}catch(e){if(e.code!=='ENOENT')throw e;pointers[p]=null;}}
const priorPointers=audit.checks.find(c=>c.id==='L05-NO-PROMOTION').detail.demoPointersUnchanged;
for(const p of pointerPaths)assert.equal(pointers[p]??'NOT_PRESENT',priorPointers[p]);
const runs=[
 ['server','copy-closure','run-8hV7iP','environment startup failure'],
 ['server','copy-closure','run-fAAreB','final'],
 ['copy-ui','copy-closure-browser','run-HJ9xTY','fixture wrapper harness failure'],
 ['copy-ui','copy-closure-browser','run-Yveki7','reproduced missing preservation detail'],
 ['copy-ui','copy-closure-browser','run-T3zzZa','final'],
 ['cycle-query','retired-page-browser','run-2BMTDB','initial pass with raw blocking text'],
 ['cycle-query','retired-page-browser','run-IdtJDa','final'],
 ['guards','inventory-guards','run-NX4miL','six passes; one fixture API harness failure'],
 ['guards','inventory-guards','run-wrr8Kp','only corrected graph harness rerun'],
 ['cycle-ui','cycle-closure-browser','run-hisdVV','modal wait harness failure'],
 ['cycle-ui','cycle-closure-browser','run-Immdee','final'],
 ['window','census-window','run-it4Qsl','final']
];
const loaded=[];for(const [group,folder,run,role]of runs){
 let data;try{data=await json(join(root,'.local',folder,run,'results.json'));}catch(e){
  if(e.code!=='ENOENT'||run!=='run-HJ9xTY')throw e;
  data={results:[],fatal:'Harness exited before emitting results.json; no case result attributed.',missingResultFile:true};
 }
 loaded.push({group,folder,run,role,data});
}
const get=run=>loaded.find(r=>r.run===run).data;
const cases=[];
for(const run of ['run-fAAreB','run-T3zzZa','run-IdtJDa','run-wrr8Kp','run-it4Qsl']){
 const r=get(run);assert.equal(r.fatal,null);
 for(const c of r.cases??r.results){assert.match(c.status,/^PASS/);cases.push({...c,evidence:runs.find(x=>x[2]===run)[0]+'/'+run+'/results.json'});}
}
for(const c of get('run-NX4miL').results.filter(c=>c.id!=='CLOSE-02-GRAPH')){
 assert.match(c.status,/^PASS/);cases.push({...c,evidence:'guards/run-NX4miL/results.json'});
}
const consumers=get('run-Immdee');assert.equal(consumers.status,'PASS_PRESENTATION_LOCAL');assert.equal(consumers.fatal,null);
cases.push({id:consumers.id,status:consumers.status,observed:consumers.results,evidence:'cycle-ui/run-Immdee/results.json'});
assert.equal(cases.length,17);assert.equal(new Set(cases.map(c=>c.id)).size,17);
const currentBuild=join(root,'.local/copy-closure-build/browser'),buildFiles={};
for(const e of await readdir(currentBuild,{withFileTypes:true}))if(e.isFile())buildFiles[e.name]=sha(await readFile(join(currentBuild,e.name)));
assert.equal(buildFiles['main.js'],'4be1a0b4215c18f9bed2444217dda62c49cbd4a42971ba62c3c2da65f321f7b8');
assert.equal(get('run-IdtJDa').mainSha256,buildFiles['main.js']);assert.equal(consumers.mainSha256,buildFiles['main.js']);
const tools={};for(const e of await readdir(join(root,'tools/e2-r04/closure'),{withFileTypes:true}))if(e.isFile())tools[e.name]=sha(await readFile(join(root,'tools/e2-r04/closure',e.name)));
await mkdir(out,{recursive:false});
const artifacts={};
async function copy(src,dest){const bytes=await readFile(src);await mkdir(dirname(join(out,dest)),{recursive:true});await copyFile(src,join(out,dest));artifacts[dest]={sha256:sha(bytes),bytes:bytes.length,source:src};}
for(const r of loaded){const from=join(root,'.local',r.folder,r.run);for(const e of await readdir(from,{withFileTypes:true})){
 if(e.isFile()&&/\.(json|png|zip|log)$/.test(e.name))await copy(join(from,e.name),r.group+'/'+r.run+'/'+e.name);
}}
const custody=get('run-fAAreB').fixtureIdentity.simulatedCustody;
await copy(join(custody,'manifiesto.json'),'verified-fixture/manifiesto.json');
await copy(join(custody,'copia.json'),'verified-fixture/copia.json');
const fingerprint=sha(JSON.stringify(evaluated));
const report={recordedAt:new Date().toISOString(),timezone:'America/Cancun',executor:'Codex',humanAcceptance:false,
 reference,candidate:{path:root,kind:'filesystem snapshot, not Git worktree; no new commit',fingerprint,
  hashScope:'same 272 paths as prior VIS manifest; documentation excluded; new closure tools hashed separately',
  changedSinceVIS:changed.map(path=>({path,priorSha256:prior[path],sha256:evaluated[path]}))},
 build:{directory:currentBuild,configuration:'unified',files:buildFiles,mainSha256:buildFiles['main.js'],
  previousCopyUiMainSha256:get('run-T3zzZa').mainSha256,previousUiNote:'Copy UI passed before unrelated retired-cycle blocking-text change; not repeated.'},
 tools,cases,caseCount:17,contractIdsExpanded:['DCOPY-02','DCOPY-03','DCOPY-09','DCOPY-14','DCOPY-35','DCOPY-44','DCOPY-47'],
 executions:loaded.map(({data,...r})=>({...r,at:data.at,browser:data.browser,mainSha256:data.mainSha256,
  results:data.id?[{id:data.id,status:data.status}]:(data.cases??data.results)?.map(c=>({id:c.id,status:c.status})),fatal:data.fatal})),
 previousStaticAudit:{path:'../r04-l05-20261111/2026-11-12T03-20-00-799Z/audit.json',checks:audit.checks.length,
  note:'Separate static audit; not added to 17 functional cases.'},
 protectedPointers:{referencePath,hashes:pointers,note:'Read-only pointer check; not a claim of independent integrity verification of the live database.'},
 live4225Contacted:false,newPermanentDemo:false,realDestruction:false,
 browser:'Microsoft Edge 157.0.4341.46, headless, disposable profile; all 4225 browser URLs intercepted from disk; own emulators only',
 artifacts,limits:[
  '17 directed checks, not 17 new requirements or human acceptance.',
  'Copy and cycle presentation use captured real backend responses; backend mutation and command checks are recorded separately.',
  'Retired-cycle browser page uses actual query/coordinator handlers and owned emulators; no deployed Functions certification.',
  '10,000-document budget is a unit control with the production scanner, not provider capacity validation.',
  'Typed inventory and simulated derived copies; unknown subcollections block; no provider physical replica census.',
  'Reservation visible invalidation observed at 4242 ms (4 s heartbeat), not instantaneous push.',
  'All baseline application/harness/environment failures preserved. Only affected assertions repeated.',
  'New final build not promoted to 4225. No commit, push, merge, deployment, real provider connection or deletion.',
  'DCOPY-07/45/48 remain partial; 05/32/33/34/36 depend on infrastructure. H01 remains pending. R04 open.',
  'Local traces contain disposable fixture identities. Evidence not published externally.'
 ]};
await writeFile(join(out,'evaluated-files.json'),JSON.stringify(evaluated,null,2));
await writeFile(join(out,'index.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({out,fingerprint,baseSha:reference.sha,cases:cases.length,changed,main:buildFiles['main.js'],artifacts:Object.keys(artifacts).length,pointers},null,2));
