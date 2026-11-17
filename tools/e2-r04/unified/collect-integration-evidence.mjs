// Publish a credential-free summary; private emulator exports stay under .local.
import assert from 'node:assert/strict';
import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {sourceVersion} from '../../release-review/source-version.mjs';
const root=resolve(import.meta.dirname,'../../..');
const meta=JSON.parse(await readFile(join(root,'.local/unified-working/current.json'),'utf8'));
const identity=sourceVersion(root);assert.equal(identity.applicationFingerprint,meta.codeIdentity.applicationFingerprint);
const read=async p=>JSON.parse(await readFile(join(meta.folder,p),'utf8'));
const api=await read('verification-api-private.json'),browser=await read('browser-check/results.json'),preservation=await read('verification-preservation.json'),merge=await read('recovery-checkpoint-inspection/merge-result.json');
const files=[];async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())await walk(p);else if(e.isFile()&&/\.(mjs|js|json|rules|html|css)$/.test(e.name)){files.push({path:relative(root,p).replaceAll('\\','/'),sha256:createHash('sha256').update(await readFile(p)).digest('hex')});}}}
await walk(join(root,'tools/e2-r04'));files.sort((a,b)=>a.path.localeCompare(b.path));
const toolFingerprint=createHash('sha256').update(JSON.stringify(files)).digest('hex');
const report={at:new Date().toISOString(),origin:'http://127.0.0.1:4225',branch:execFileSync('git',['branch','--show-current'],{cwd:root,encoding:'utf8'}).trim(),head:identity.head,worktreeModified:true,applicationFingerprint:identity.applicationFingerprint,compilation:meta.compilation,toolFingerprint,toolFiles:files,
 api:{at:api.at,results:api.results.map(({id,status})=>({id,status}))},browser,preservation,
 recovered:{source:merge.source,added:merge.added,existingBefore:merge.before,existingUnchangedAtTransfer:merge.existingUnchanged,counts:merge.counts,preservedConflicts:merge.preservedConflicts,authorityAndControlImported:false,backgroundReplay:false},
 scope:{readChecksOnly:true,approvedAccountConversion:'demo-auxiliar -> ADMIN_GENERAL, UID retained',academicOperationsReplayed:false,simulatedJobReexecuted:false,realDestruction:false,production:false,newHumanAcceptance:false},
 limitations:['No new validation of retirement execution or destruction authority','L04 operational inventory/readers/restoration coordination remains incomplete','Original persisted r04-demo-juntas fixture not located: not recreated','H01 and two BFCache subcases retain previous status','Institutional custody and production infrastructure not verified']};
const folder=join(root,'docs/evidence/r04-unified-4225-20261111');await mkdir(folder,{recursive:true});
await writeFile(join(folder,'integration.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({compilation:meta.compilation,applicationFingerprint:identity.applicationFingerprint,toolFingerprint,api:api.results.length,browser:browser.results.length,preservation:preservation.results.length,failures:[...api.results,...browser.results,...preservation.results].filter(r=>r.status!=='PASS').length}));
