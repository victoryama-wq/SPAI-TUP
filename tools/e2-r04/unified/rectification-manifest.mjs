// Identity of this evaluated snapshot, not a Git commit or a deployment.
import {readdir,readFile,writeFile,mkdir,lstat} from 'node:fs/promises';
import {join,relative,resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../../..'),out=join(root,'verification/rectificacion-20261113');
const limits=process.argv.includes('--limits');
const sha=b=>createHash('sha256').update(b).digest('hex');
const skip=new Set(['node_modules','.git','dist','lib','runtime','outputs','evidence','verification','.angular']);
const sourceExt=new Set(['.js','.mjs','.cjs','.ts','.html','.css','.scss','.json','.rules','.ps1']);
async function collect(folder,all=false){const rows=[];for(const d of await readdir(folder,{withFileTypes:true})){
 if(skip.has(d.name)||d.name.endsWith('.log')||d.isSymbolicLink())continue;const p=join(folder,d.name);
 if(d.isDirectory())rows.push(...await collect(p,all));else if(d.isFile()&&(all||sourceExt.has(extname(p))))rows.push({path:relative(root,p).replaceAll('\\','/'),sha256:sha(await readFile(p)),bytes:(await lstat(p)).size});
 }return rows;}
const files=[];for(const dir of ['src','functions','tools'])files.push(...await collect(join(root,dir)));
files.push(...await collect(join(root,'public'),true));
for(const f of ['angular.json','package.json','package-lock.json','firebase.json','firestore.rules','firestore.indexes.json','tsconfig.json','tsconfig.app.json']){
 try{const bytes=await readFile(join(root,f));files.push({path:f,sha256:sha(bytes),bytes:bytes.length});}catch(e){if(e.code!=='ENOENT')throw e;}
}
files.sort((a,b)=>a.path.localeCompare(b.path));const codeSha256=sha(JSON.stringify(files)),build=await collect(join(out,limits?'build-limits-rectified/browser':'build-final-rectified/browser'),true);build.sort((a,b)=>a.path.localeCompare(b.path));
const evidencePaths=limits
 ?['effect-ledger-0F6R08/results.json','cycle-copy-WVb67A/results.json','individual-OkHr12/results.json','browser-grWKgk/results.json','browser-grWKgk/limits-01-derived-block.png','browser-grWKgk/limits-02-no-effect-proof.png','browser-grWKgk/limits-03-completed-same-work.png','browser-grWKgk/derived-fixture-preserved.json']
 :['directed-leLoe4/directed-results.json','individual-sUIYiu/results.json','cycle-copy-fUiUUT/results.json','browser-qeFBPT/results.json','rules-3ky27K/results.json'];
const evidence=[];for(const f of evidencePaths){const data=await readFile(join(out,f));evidence.push({path:'verification/rectificacion-20261113/'+f,sha256:sha(data)});}
const browser=JSON.parse(await readFile(join(out,limits?'browser-grWKgk/results.json':'browser-qeFBPT/results.json'),'utf8'));
if(browser.versionCode.applicationFingerprint!==build.find(x=>x.path.endsWith('/main.js')).sha256)throw Error('Evaluated browser artifact differs from build');
const manifest={generatedAt:new Date().toISOString(),referenceShaOnly:'347097660b6d31d71a7c18807930e679a23751ad',gitState:'Snapshot without .git; includes later uncommitted work. Reference is not the evaluated code.',
 compilation:(limits?'r04-rectificacion-limites-':'r04-rectificacion-local-')+codeSha256.slice(0,12),codeSha256,buildSha256:sha(JSON.stringify(build)),files,build,evidence,
 scope:'Native SPAI UI, local-only deletion of owned fixtures. No demo 4225 connection, restart, replacement or user-data mutation.',humanAcceptance:false,r04Closed:false};
// Never replace the already referenced evidence identity.
await mkdir(out,{recursive:true});await writeFile(join(out,limits?'manifest-limits.json':'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
console.log(JSON.stringify({compilation:manifest.compilation,codeSha256,buildSha256:manifest.buildSha256,fileCount:files.length,evidence},null,2));
