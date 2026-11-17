// Packages completed, directed executions; does not call services or run tests.
import {readFile,writeFile,mkdir,copyFile,readdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root=resolve(fileURLToPath(new URL('../../..',import.meta.url)));
const out=join(root,'docs/evidence/r04-copy-bridge-20261111');
await mkdir(out,{recursive:false});
const digest=v=>createHash('sha256').update(v).digest('hex');
const selected={
  'BRIDGE-01':'run-x2dNtL','BRIDGE-02':'run-j7liDB','BRIDGE-03':'run-j7liDB',
  'BRIDGE-04':'run-x2dNtL','BRIDGE-05':'run-x2dNtL','BRIDGE-06':'run-uvy9KJ',
  'BRIDGE-07':'run-x2dNtL','BRIDGE-08':'run-vVvu5F','BRIDGE-09':'run-PtZVpm',
  'BRIDGE-10':'run-uvy9KJ','BRIDGE-11':'run-x2dNtL','BRIDGE-12':'run-uvy9KJ','BRIDGE-13':'run-uvy9KJ',
};
const executions=[],byRun={};
for(const e of await readdir(join(root,'.local/copy-bridge'),{withFileTypes:true})){
  if(!e.isDirectory())continue;
  const location=join(root,'.local/copy-bridge',e.name),bytes=await readFile(join(location,'results.json'));
  const r=JSON.parse(bytes),target=e.name+'-results.json';byRun[e.name]=r;
  await copyFile(join(location,'results.json'),join(out,target));
  executions.push({id:e.name,file:target,sha256:digest(bytes),fingerprint:r.fingerprint,
    passed:r.passed,failed:r.failed,fatal:r.fatal,caseIds:r.cases.map(c=>c.id)});
}
await copyFile(join(root,'.local/copy-bridge/run-PtZVpm/rules-traces.json'),join(out,'rules-traces.json'));
const browserFolder=join(root,'.local/copy-bridge-browser/run-D5ZsZe');
const browser=JSON.parse(await readFile(join(browserFolder,'results.json'),'utf8'));
for(const e of await readdir(browserFolder))if(e.endsWith('.png')||e==='results.json')
  await copyFile(join(browserFolder,e),join(out,e==='results.json'?'browser-results.json':e));

const files={};
async function scan(dir){for(const e of await readdir(dir,{withFileTypes:true})){
  if(['node_modules','.git','.local'].includes(e.name))continue;
  const p=join(dir,e.name);if(e.isDirectory())await scan(p);
  else if(e.isFile())files[relative(root,p).replaceAll('\\','/')]=digest(await readFile(p));
}}
for(const tree of ['functions','src','tools/e2-r04/copy-coordination','tools/e2-r04/unified',
  'tools/e2-r04/rat04-03-integration','tools/e2-r04/rat04-03-persistence','tools/e2-r04/rat04-03-evaluator',
  'tools/e2-r04/rat04-03-memory','tools/e2-r04/rat04-03-ui','tools/e2-r04/c05-plan'])await scan(join(root,tree));
for(const p of ['firestore.rules','package.json','package-lock.json','angular.json'])files[p]=digest(await readFile(join(root,p)));
const sorted=Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b)));
const evaluatedFiles={...sorted};delete evaluatedFiles['tools/e2-r04/copy-coordination/collect-bridge-evidence.mjs'];
const finalFingerprint=digest(JSON.stringify(evaluatedFiles));
const buildFiles={};for(const e of await readdir(join(root,'.local/copy-bridge-build/browser'),{withFileTypes:true}))
  if(e.isFile())buildFiles[e.name]=digest(await readFile(join(root,'.local/copy-bridge-build/browser',e.name)));
if(buildFiles['main.js']!==browser.buildEntrySha256)throw Error('Browser evidence and compiled entry differ');
const cases=Object.entries(selected).map(([id,run])=>{
  const r=byRun[run],c=r.cases.find(c=>c.id===id);if(c?.status!=='PASS_LOCAL')throw Error('Missing passing case '+id);
  const changedSinceRun=Object.entries(r.files).filter(([p,h])=>sorted[p]&&sorted[p]!==h).map(([p])=>p);
  return{...c,run,resultFile:run+'-results.json',evaluatedFingerprint:r.fingerprint,changedSinceRun};
});
const original=resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION');
const git=args=>execFileSync('git',['-C',original,...args],{encoding:'utf8',windowsHide:true}).trim();
const changed=[];for(const[p,h]of Object.entries(sorted)){
  let before=null;try{before=digest(await readFile(join(original,p)));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(before!==h)changed.push({path:p,candidateHash:h,originalHash:before});
}
const report={recordedAt:new Date().toISOString(),timezone:'America/Cancun',executor:'Codex',humanAcceptance:false,
  reference:{path:original,branch:git(['branch','--show-current']),head:git(['rev-parse','HEAD']),dirty:!!git(['status','--porcelain'])},
  candidate:{path:root,type:'isolated filesystem snapshot, not a Git worktree or new commit',fingerprint:finalFingerprint,
    hashScope:'file hashes in evaluated-files.json; packaging script and docs excluded',changed},
  cases,executions,browser:{file:'browser-results.json',browser:browser.browser,passed:browser.results.filter(c=>c.status==='PASS_LOCAL_SIMULADO').length,
    fatal:browser.fatal,live4225Contacted:browser.live4225Contacted,buildEntrySha256:browser.buildEntrySha256},buildFiles,
  limits:['13 distinct backend checks are assembled from directed executions; not 13 new contractual requirements or one final-SHA suite.',
    'The final checkpoint ancestry restriction is covered by BRIDGE-08. It does not change the non-checkpoint browser path.',
    'Backend bridge cases use fixture authentication; Rules use emulator JWT and browser uses emulator Authentication.',
    'Browser served candidate files through request interception, with no new frontend listener or call to live 4225.',
    'Unrelated browser Functions panels are read-only stand-ins. No production validation or new human acceptance.',
    'No real destruction adapter, demo promotion, reset, seed of accepted data, commit, push, merge or deployment. R04 remains open.']};
await writeFile(join(out,'evaluated-files.json'),JSON.stringify(evaluatedFiles,null,2));
await writeFile(join(out,'index.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({out,fingerprint:finalFingerprint,reference:report.reference,backendCases:cases.length,browser:report.browser,changed:changed.map(x=>x.path)},null,2));
