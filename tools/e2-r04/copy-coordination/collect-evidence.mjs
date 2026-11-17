// Packages existing evidence only. No service requests, test reruns or demo writes.
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(fileURLToPath(new URL('../../..',import.meta.url)));
const original=resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION');
const out=resolve(root,'docs/evidence/r04-copy-coordination-20261111');
await mkdir(resolve(root,'docs/evidence'),{recursive:true});
await mkdir(out,{recursive:false});
const digest=x=>createHash('sha256').update(x).digest('hex');
const runs=[['coordination','.local/copy-coordination/run-I6dcrZ'],['writers','.local/copy-coordination/run-x5L63p']];
const executions=[];
for(const [label,dir] of runs){
  const path=resolve(root,dir),data=JSON.parse(await readFile(join(path,'results.json'),'utf8'));
  await copyFile(join(path,'results.json'),join(out,label+'-results.json'));
  if(label==='coordination')await copyFile(join(path,'rules-traces.json'),join(out,'rules-traces.json'));
  const backend=Object.fromEntries(Object.entries(data.version.files).filter(([p])=>p.startsWith('functions/')||p==='firestore.rules'||p==='tools/e2-r04/c05-plan/inventory.mjs').sort(([a],[b])=>a.localeCompare(b)));
  executions.push({label,sourceFolder:dir,resultFile:label+'-results.json',resultHash:digest(await readFile(join(path,'results.json'))),
    candidateFingerprint:data.version.candidateFingerprint,backendFingerprint:digest(JSON.stringify(backend)),backendFiles:backend,
    passed:data.passed,failed:data.failed,fatal:data.fatal,caseIds:data.cases.map(c=>c.id)});
}
const changed=[];
for(const [path,hash] of Object.entries(executions[1].backendFiles)){
  if(digest(await readFile(resolve(root,path)))!==hash)throw Error('Evidence source changed: '+path);
  let originalHash=null;try{originalHash=digest(await readFile(resolve(original,path)));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(originalHash!==hash)changed.push({path,candidateHash:hash,originalHash});
}
if(executions[0].backendFingerprint!==executions[1].backendFingerprint)throw Error('Executions use different backend sources');
const git=args=>execFileSync('git',['-C',original,...args],{encoding:'utf8',windowsHide:true}).trim();
const report={recordedAt:new Date().toISOString(),executor:'Codex',humanAcceptance:false,
  reference:{path:original,branch:git(['branch','--show-current']),head:git(['rev-parse','HEAD']),dirty:!!git(['status','--porcelain'])},
  candidate:{path:root,type:'isolated filesystem snapshot; no independent Git checkout or commit',backendFingerprint:executions[1].backendFingerprint,changed},
  executions,notes:['22 cases and 2 writer cases are separate directed executions, not 24 closed requirements.',
    'The criteria arrays are related coverage tags, not PASS classifications of entire DCOPY cases; the report provides the precise crosswalk.',
    'No UI build or promotion; 4225 code, SQLite, emulators and accepted data were not accessed by this harness.',
    'No actual deletion adapter or destruction certificate. R04 remains open.']};
await writeFile(join(out,'index.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({out,backendFingerprint:report.candidate.backendFingerprint,changed:changed.map(c=>c.path),executions:executions.map(({backendFiles,...x})=>x)},null,2));
