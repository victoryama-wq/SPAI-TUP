import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../../..');
const source=['src','public','functions','firestore.rules','angular.json','tools/e2-r04'];
if(execFileSync('git',['status','--porcelain','--',...source],{cwd:root,encoding:'utf8'}).trim())throw Error('COMMIT_SOURCE_FIRST');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
execFileSync(process.execPath,['node_modules/@angular/cli/bin/ng.js','build','--configuration','unified'],{cwd:root,stdio:'inherit',windowsHide:true});
const dir=resolve(root,'dist/spai-unified/browser');
const h=createHash('sha256');
function walk(p){return readdirSync(p,{withFileTypes:true}).flatMap(f=>f.isDirectory()?walk(resolve(p,f.name)):[resolve(p,f.name)]);}
for(const file of walk(dir).filter(f=>!f.endsWith('demo-version.json')).sort())h.update(relative(dir,file)).update(readFileSync(file));
const version={sha,compilation:'spai-unified-local-'+sha.slice(0,12),scenario:'unified-4225',production:false,realDestruction:false,
  artifactSha256:h.digest('hex'),builtAt:new Date().toISOString(),humanAcceptance:'PENDIENTE_DE_CONSOLIDACION',
  preservedLabAcceptance:'dcopy-integrated-local-4a62f4b07f0f',academicData:'Existing local demo services; no import/reset/seed'};
writeFileSync(resolve(dir,'demo-version.json'),JSON.stringify(version,null,2));console.log(JSON.stringify(version));
