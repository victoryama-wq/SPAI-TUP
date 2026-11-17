// Package already completed directed runs. No browser, services, or test execution.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root=resolve(fileURLToPath(new URL('../../..',import.meta.url)));
const out=join(root,'docs/evidence/r04-visible-copy-20261111');
const hash=b=>createHash('sha256').update(b).digest('hex');
const runsDir=join(root,'.local/visible-copy-browser');
const finalRun='run-7PmzfZ',observerRun='run-RR06zv',baselineRun='run-CHlYIF';
const final=JSON.parse(await readFile(join(runsDir,finalRun,'results.json'),'utf8'));
const observer=JSON.parse(await readFile(join(runsDir,observerRun,'results.json'),'utf8'));
assert.equal(final.fatal,null);assert.equal(final.results.length,6);
assert.ok(final.results.every(c=>c.status==='PASS_LOCAL'));
assert.equal(observer.fatal,null);assert.equal(observer.results.length,1);
assert.equal(observer.results[0].id,'L04-VIS-05');assert.equal(observer.results[0].status,'PASS_LOCAL');
assert.equal(observer.sourceFingerprint,final.sourceFingerprint);
for(const[p,h]of Object.entries(final.sourceHashes))assert.equal(hash(await readFile(join(root,p))),h,p+' changed since test');
await mkdir(out,{recursive:false});
const artifacts={},executions=[];
async function copy(from,name){const bytes=await readFile(from);await copyFile(from,join(out,name));artifacts[name]={sha256:hash(bytes),bytes:bytes.length};}
for(const e of await readdir(runsDir,{withFileTypes:true})){
  if(!e.isDirectory())continue;
  let r;try{r=JSON.parse(await readFile(join(runsDir,e.name,'results.json'),'utf8'));}catch(err){if(err.code==='ENOENT')continue;throw err;}
  await copy(join(runsDir,e.name,'results.json'),e.name+'-results.json');
  executions.push({id:e.name,at:r.at,baseline:r.baseline,sourceFingerprint:r.sourceFingerprint,
    buildEntrySha256:r.buildEntrySha256,results:r.results.map(({id,status})=>({id,status})),fatal:r.fatal});
}
for(const [run,prefix]of [[finalRun,''],[observerRun,'observer-'],[baselineRun,'baseline-']]){
  for(const e of await readdir(join(runsDir,run),{withFileTypes:true})){
    if(e.isFile()&&(e.name.endsWith('.png')||['visible-timeline.json','fixture-final.json','browser-trace.zip','emulator.log'].includes(e.name)))
      await copy(join(runsDir,run,e.name),prefix+e.name);
  }
}
const files={};
async function scan(dir){for(const e of await readdir(dir,{withFileTypes:true})){
  if(['node_modules','.git','.local'].includes(e.name))continue;
  const p=join(dir,e.name);if(e.isDirectory())await scan(p);
  else if(e.isFile()&&!/^collect-.*-evidence\.mjs$/.test(e.name))files[relative(root,p).replaceAll('\\','/')]=hash(await readFile(p));
}}
for(const tree of ['functions','src','tools/e2-r04/copy-coordination','tools/e2-r04/unified',
  'tools/e2-r04/rat04-03-integration','tools/e2-r04/rat04-03-persistence','tools/e2-r04/rat04-03-evaluator',
  'tools/e2-r04/rat04-03-memory','tools/e2-r04/rat04-03-ui','tools/e2-r04/c05-plan'])await scan(join(root,tree));
for(const p of ['firestore.rules','package.json','package-lock.json','angular.json'])files[p]=hash(await readFile(join(root,p)));
const evaluated=Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)));
const prior=JSON.parse(await readFile(join(root,'docs/evidence/r04-copy-bridge-20261111/evaluated-files.json'),'utf8'));
const changed=Object.entries(evaluated).filter(([p,h])=>prior[p]!==h).map(([path,sha256])=>({path,sha256,priorSha256:prior[path]??null}));
const buildFiles={};for(const e of await readdir(final.build,{withFileTypes:true}))
  if(e.isFile())buildFiles[e.name]=hash(await readFile(join(final.build,e.name)));
assert.equal(buildFiles['main.js'],final.buildEntrySha256);assert.equal(observer.buildEntrySha256,final.buildEntrySha256);
const original=resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION');
const git=args=>execFileSync('git',['-C',original,...args],{encoding:'utf8',windowsHide:true}).trim();
const reference={path:original,branch:git(['branch','--show-current']),head:git(['rev-parse','HEAD']),dirty:!!git(['status','--porcelain'])};
assert.equal(reference.head,final.baseSha);
const events=final.sequence.filter(e=>e.event!=='browser-console');
const committed=events.find(e=>e.event==='reservation-committed'),invalidated=events.find(e=>e.event==='modal-invalidated-without-interaction');
const report={recordedAt:new Date().toISOString(),timezone:'America/Cancun',executor:'Codex',humanAcceptance:false,reference,
  candidate:{path:root,type:'filesystem snapshot, not Git worktree; no new commit',fingerprint:hash(JSON.stringify(evaluated)),
    hashScope:'evaluated-files.json: application, selected test tools/configuration; docs and evidence-packaging scripts excluded',changedSinceBridge:changed},
  testedRuntimeFingerprint:final.sourceFingerprint,sourceHashes:final.sourceHashes,
  browser:{name:final.browser,headless:final.headless,viewport:final.viewport,buildEntrySha256:final.buildEntrySha256,buildFiles,
    mainRun:finalRun,observerRegressionRun:observerRun,trace:'browser-trace.zip',transport:final.transport,
    live4225Contacted:false,frontendListener:false},
  cases:final.results,executions,sequence:events,
  reservationToObservedInvalidationMs:Date.parse(invalidated.at)-Date.parse(committed.at),
  artifacts,limits:[
    '6 directed checks, not 6 new contractual requirements. VIS-06 is a server check, VIS-01 through VIS-05 include real browser observations.',
    'VIS-05 was repeated alone after guarding the test observer when the route DOM no longer exists. No application changes after the six-case run.',
    'Baseline failure, intermediate failed corrections and harness setup errors preserved separately; not reclassified as PASS.',
    'Polling every 3 seconds after confirmation, 6-second stalled-response deadline; not instantaneous push invalidation.',
    'Actual Auth emulator tokens and R04 handlers; HTTPS callable envelope intercepted, unrelated panels read-only stand-ins. Not deployed Functions/Rules certification.',
    'Expected denied/offline transport diagnostics and pre-existing image warnings are retained. Earlier observer null-element errors are test instrumentation, corrected in the separate VIS-05 run.',
    'Trace contains only disposable fixture authentication and private fictitious content. Local evidence only, not published externally.',
    'No accepted demo reads/writes, new permanent demo, real deletion adapter, external connection, commit, push, merge or deployment.',
    'H01, BFCache, infrastructure/custody and R04 open; L05 and R05/R06 excluded.'
  ]};
await writeFile(join(out,'evaluated-files.json'),JSON.stringify(evaluated,null,2));
await writeFile(join(out,'index.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({out,fingerprint:report.candidate.fingerprint,testedRuntimeFingerprint:final.sourceFingerprint,
  baseSha:reference.head,cases:report.cases.map(({id,status})=>({id,status})),changed:changed.map(c=>c.path),
  reservationToObservedInvalidationMs:report.reservationToObservedInvalidationMs},null,2));
