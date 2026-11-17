import {execFileSync} from 'node:child_process';
import {writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../..'),sources=['src','functions','firestore.rules','angular.json','tools/e2-r04','tools/local/config.mjs'];
if(execFileSync('git',['status','--porcelain','--',...sources],{cwd:root,encoding:'utf8'}).trim())throw Error('Identifica la candidata en un commit antes de compilar.');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const slot=process.env.SPAI_LOCAL_TEST_SLOT,uiReview=slot==='r04-ui-review',c05=slot==='c05-operations';
const rat=slot==='rat04-01',audit=slot==='c05-audit',reconciliation=slot==='r04-conciliation'||uiReview,configuration=rat?'rat04-01':audit?'c05-audit':c05?'c05-operations':reconciliation?'r04-conciliation':'r04';
const output='dist/spai-'+(uiReview?'r04-ui-review':configuration);
execFileSync(process.execPath,['node_modules/@angular/cli/bin/ng.js','build','--configuration',configuration,'--output-path',output],{cwd:root,stdio:'inherit',windowsHide:true});
const base=resolve(root,output,'browser'),h=createHash('sha256');
function walk(d){return readdirSync(d,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(resolve(d,x.name)):[resolve(d,x.name)]);}
for(const f of walk(base).filter(f=>!f.endsWith('demo-version.json')).sort())h.update(relative(base,f)).update(readFileSync(f));
const v={sha,compilation:(rat?'rat04-01-local-':audit?'c05-audit-':c05?'c05-operations-':uiReview?'r04-ui-review-':reconciliation?'r04-14-local-':'r04-retiro-moodle-local-')+sha.slice(0,12),artifactSha256:h.digest('hex'),production:false,scenario:rat?'rat04-01':audit?'c05-audit':c05?'c05-operations':uiReview?'r04-ui-review':reconciliation?'r04-conciliation':'r04-revision',builtAt:new Date().toISOString(),humanAcceptance:'PENDIENTE'};
writeFileSync(resolve(base,'demo-version.json'),JSON.stringify(v,null,2));console.log(JSON.stringify(v));
