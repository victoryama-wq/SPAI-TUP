// Curates existing results only. No emulator writes, seeds or test execution.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {sourceVersion} from '../../release-review/source-version.mjs';
const root=process.cwd(),out=resolve(root,'docs/evidence/r04-copy-native-20261111');
await mkdir(out,{recursive:false});
const files={
  'directed-results.json':'.local/native-copy-tests/run-Q8tOpU/results.json',
  'live-read-results.json':'.local/native-copy-live-read/results.json',
  'preservation-before.json':'.local/native-copy-preservation/before.json',
  'preservation-after.json':'.local/native-copy-preservation/after.json',
  'frontend-switch.json':'.local/native-copy-preservation/frontend-switch.json',
  '01-native-shell.png':'.local/native-copy-tests/run-Q8tOpU/01-native-shell.png',
  '02-authorized.png':'.local/native-copy-tests/run-Q8tOpU/02-authorized.png',
  '03-pending-verification.png':'.local/native-copy-tests/run-Q8tOpU/03-pending-verification.png',
  '04-completed.png':'.local/native-copy-tests/run-Q8tOpU/04-completed.png',
  '04-detail.png':'.local/native-copy-tests/run-Q8tOpU/04-detail.png',
  '4225-systems-overview.png':'.local/native-copy-live-read/0-native-overview.png',
  '4225-systems-detail.png':'.local/native-copy-live-read/0-native-detail.png',
  '4225-systems2-overview.png':'.local/native-copy-live-read/1-native-overview.png',
  '4225-systems2-detail.png':'.local/native-copy-live-read/1-native-detail.png',
  'earlier-live-read-filter.json':'.local/native-copy-live-read/attempt-read-filter.json',
};
const hash=b=>createHash('sha256').update(b).digest('hex'),artifacts=[];
for(const [name,source] of Object.entries(files)){const bytes=await readFile(join(root,source));await copyFile(join(root,source),join(out,name));artifacts.push({name,source,sha256:hash(bytes),bytes:bytes.length});}
const result=JSON.parse(await readFile(join(out,'directed-results.json'),'utf8'));
const identity=sourceVersion(root);assert.equal(identity.applicationFingerprint,result.source.applicationFingerprint);
const local=JSON.parse(await readFile(join(out,'live-read-results.json'),'utf8'));
assert.equal(local.applicationFingerprint,identity.applicationFingerprint);
assert(result.results.length===5&&result.results.every(x=>x.status==='PASS_LOCAL_SIMULADO'));
assert(local.results.length===2&&local.results.every(x=>x.status==='PASS_READ_ONLY'));
const tools=['tools/e2-r04/unified/native-copy-tests.mjs','tools/e2-r04/unified/native-copy-live-read.mjs','tools/e2-r04/unified/native-copy-preservation.mjs','tools/e2-r04/unified/stage-native-copy.mjs','tools/e2-r04/unified/copy-session.mjs','tools/e2-r04/unified/serve-working.mjs','tools/e2-r04/rat04-03-integration/service.mjs','tools/e2-r04/rat04-03-ui/server.mjs','tools/e2-r04/rat04-03-ui/environment.mjs'];
const toolHashes=[];for(const path of tools)toolHashes.push({path,sha256:hash(await readFile(join(root,path)))});
await writeFile(join(out,'manifest.json'),JSON.stringify({at:new Date().toISOString(),executor:'Codex',base:identity.head,worktreeModified:true,applicationFingerprint:identity.applicationFingerprint,compilation:local.compilation,artifacts,toolHashes,realDestruction:false,humanAcceptance:false},null,2),{flag:'wx'});
console.log(JSON.stringify({folder:out,artifacts:artifacts.length,tools:toolHashes.length,applicationFingerprint:identity.applicationFingerprint}));
