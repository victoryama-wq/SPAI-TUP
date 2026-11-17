// Existing HTTP port and existing emulators ONLY. No seed/start/delete/adapter.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {connect} from '../rat04-03-integration/connection.mjs';
import {createService} from '../rat04-03-integration/service.mjs';
import {serve} from '../rat04-03-ui/server.mjs';
const root=resolve(import.meta.dirname,'../../..');
const record=process.argv[2];
if(!record||!/^fixture-[a-z0-9-]+$/.test(record))throw Error('EXISTING_RUN_REQUIRED');
const info=JSON.parse(readFileSync(resolve(root,'.local/rat04-03-integration',record,'running.json'),'utf8'));
if(info.run!==record||info.scenario!=='fixture-review'||new URL(info.origin).port!=='4225')throw Error('EXISTING_REVIEW_CONTROL_REQUIRED');
const folder=resolve(root,'dist/spai-unified/browser');
const version=JSON.parse(readFileSync(resolve(folder,'demo-version.json'),'utf8'));
if(version.scenario!=='unified-4225'||version.production!==false)throw Error('LOCAL_BUILD_REQUIRED');
// Fail closed if the already-owned services are absent. Do not allocate ports.
for(const port of [info.ports.fsPort,info.ports.authPort,61099,60080,57001]){
  await fetch('http://127.0.0.1:'+port+'/',{signal:AbortSignal.timeout(5000),redirect:'error'});
}
const env=connect({...info.ports,project:'demo-spai-dcopy-ui'});
const svc=await createService(env,{run:record,scenario:info.scenario});
const web=await serve(env,svc,4225,{root:folder,version});
const status={origin:web.origin,build:version.compilation,sha:version.sha,pid:process.pid,
  persistentRun:record,scenario:info.scenario,academicServices:{auth:61099,firestore:60080,functions:57001,storage:61199},
  laboratoryServices:info.ports,realDestruction:false,retirementOperational:false};
mkdirSync(resolve(root,'.local/unified'),{recursive:true});
writeFileSync(resolve(root,'.local/unified/running.json'),JSON.stringify(status,null,2));
console.log(JSON.stringify(status));
async function stop(){await web.stop();svc.close();await env.close();}
process.once('SIGINT',stop);process.once('SIGTERM',stop);
