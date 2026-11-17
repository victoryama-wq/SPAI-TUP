// R04-26 only: new owned fixtures, no accepted demo, no browser or deployed service.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root,withFirestoreLab,C05_FENCE} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal} from '../c05-plan/fixtures.mjs';
import {fingerprint,interpret} from '../c05-plan/wire.mjs';
import {createRetirementOperator} from './service.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';

const fr=createRequire(resolve(root,'functions/package.json'));
const installed=createRequire(resolve(root,'../SPAI-TUP-R04-C05-CONSULTA/functions/package.json'));
const admin=installed('firebase-admin'),{getFirestore}=installed('firebase-admin/firestore');
const {createCycleService}=fr('./cycles/service');
const parent=join(root,'.local/r04-c05-plan');await mkdir(parent,{recursive:true});
const output=await mkdtemp(join(parent,'l03-copy-failure-'));
const version=sourceVersion(root),results=[];
const paths=['tools/e2-r04/c05-operator/copy-failure-tests.mjs','tools/e2-r04/c05-operator/service.mjs',
  ...['plan','inventory','retire','firestore-lab','wire','fixtures'].map(n=>'tools/e2-r04/c05-plan/'+n+'.mjs')];
const hashes=()=>Promise.all(paths.map(async path=>({path,sha256:createHash('sha256').update(await readFile(resolve(root,path))).digest('hex')})));
const evaluatedTools=await hashes();
const checkpoint=join(root,'.local/unified/checkpoints/2026-11-10T22-59-27-365Z-NsppwJ');
const acceptedEvidence=join(root,'docs/evidence/r04-l03-20261111');
async function treeHashes(folder){
  const rows=[];
  async function visit(relative=''){
    for(const entry of await readdir(join(folder,relative),{withFileTypes:true})){
      const path=relative?relative+'/'+entry.name:entry.name;
      if(entry.isDirectory())await visit(path);
      else if(entry.isFile())rows.push({path,sha256:createHash('sha256').update(await readFile(join(folder,path))).digest('hex')});
      else throw Error('Unexpected non-file entry: '+path);
    }
  }
  await visit();return rows.sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
const preservedBefore={checkpoint:await treeHashes(checkpoint),previousEvidence:await treeHashes(acceptedEvidence)};
let app,labError,ports;
const data=r=>r?.exists?interpret(r.fields):null;
const op=()=>randomUUID();
const check=async(id,fn)=>{try{results.push({id,status:'PASS',evidence:await fn()});}catch(e){results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));};
try{
  await withFirestoreLab(output,async lab=>{
    ports=lab.ports;process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:'+ports.origin;process.env.SPAI_LOCAL_MODE='true';
    app=admin.initializeApp({projectId:'demo-spai-r04-c05-plan-source'},'l03-copy-failure-'+randomUUID());
    let counter=0;
    async function fresh(failRestore=false){
      const name='c05-retire-copy-'+(++counter),source=lab.retirementSource(name),folder=join(output,name);
      await mkdir(folder);await source.fixtures.write(scenario(source.read.namespace));
      const destination=n=>{
        const target=lab.target(n).destination;
        return failRestore?{...target,create:async()=>{throw Object.assign(Error('Fallo ficticio de restauración aislada'),{code:'RESTAURACION_NO_COINCIDE'});}}:target;
      };
      const service=await createRetirementOperator({source,destination,folder,version});
      return{source,folder,service,cycles:createCycleService(getFirestore(app,name))};
    }
    async function unchangedAndNoThird(x,before){
      let rejected;
      await assert.rejects(x.cycles.execute(principal,{action:'create',operationId:op(),payload:{code:'27-2',label:'No debe crearse'}}),e=>{
        rejected={code:e.code,message:e.message};return e.code==='failed-precondition'&&e.message.includes('LIMITE_CICLOS');
      });
      const after=(await x.source.read.scan()).rows;
      assert.equal(fingerprint(after),fingerprint(before),'All origin rows, contents and update times must remain unchanged');
      assert.equal(data(await x.source.read.get(C05_FENCE)).state,'OPEN');
      const cycles=after.filter(r=>r.exists&&/^ciclos\/[^/]+$/.test(r.path)).map(r=>({path:r.path,...interpret(r.fields)}));
      assert.deepEqual(cycles.map(c=>[c.code,c.status]).sort(),[['26-3','Cerrado'],['27-1','Cerrado']]);
      assert.ok(!after.some(r=>r.exists&&r.path.startsWith('r04_control/c05-laboratory-job-')));
      assert.ok(!after.some(r=>r.exists&&r.path.startsWith('ciclos_retirados/')));
      return{createRejected:rejected,originDigest:fingerprint(after),rows:after.length,cycles,barrier:'OPEN',jobCreated:false,slotReleased:false};
    }
    await check('R04-26-A-RESTORE-FAILS-DURING-PREPARATION',async()=>{
      // Inject a failure only in this new test's isolated destination adapter.
      const x=await fresh(true);
      const before=(await x.source.read.scan()).rows,id=op();
      const prepared=await x.service.execute(principal,{action:'prepare',operationId:id,...input});
      assert.equal(prepared.plan.state,'INVALIDADO');
      const diagnosticVisible=prepared.plan.blockers.some(b=>b.code==='RESTAURACION_NO_COINCIDE');
      const folders=await readdir(join(x.folder,'operator-artifacts'));
      const repeat=await x.service.execute(principal,{action:'prepare',operationId:id,...input});
      assert.equal(repeat.result.plan.planId,prepared.plan.planId);
      assert.deepEqual(await readdir(join(x.folder,'operator-artifacts')),folders);
      await assert.rejects(x.service.execute(principal,{action:'confirm',operationId:op(),planId:prepared.plan.planId,confirmed:true,reason:'No ejecutar copia inválida'}),{code:'MANIFIESTO_INVALIDO'});
      const conservation=await unchangedAndNoThird(x,before);
      const evidence={prepared,repeat,conservation,diagnosticVisible};await writeFile(join(output,'preparation-failure.json'),JSON.stringify(evidence,null,2));
      assert.ok(diagnosticVisible,'The operator must expose the recorded restoration failure, not an empty blockers list');
      return{planId:prepared.plan.planId,diagnostic:prepared.plan.blockers,samePreparationOnRetry:true,...conservation};
    });
    await check('R04-26-B-VERIFIED-COPY-CORRUPTED-BEFORE-CONFIRM',async()=>{
      const x=await fresh(),before=(await x.source.read.scan()).rows;
      const prepared=await x.service.execute(principal,{action:'prepare',operationId:op(),...input});
      assert.equal(prepared.plan.state,'VERIFICADO_ENSAYO_LOCAL');
      const folder=join(x.folder,'operator-artifacts',prepared.plan.planId),manifestBefore=await readFile(join(folder,'manifiesto.json'));
      const file=join(folder,'copia.json'),original=await readFile(file);
      await writeFile(file,Buffer.concat([original,Buffer.from('\nsynthetic corruption') ]));
      const id=op(),request={action:'confirm',operationId:id,planId:prepared.plan.planId,confirmed:true,reason:'Comprobar integridad antes del retiro'};
      await assert.rejects(x.service.execute(principal,request),{code:'COPIA_INVALIDA'});
      const receipt=await x.service.receipt(principal,id);assert.equal(receipt.state,'REJECTED');
      const repeat=await x.service.execute(principal,request);assert.equal(repeat.state,'REJECTED');
      assert.equal((await readFile(join(folder,'manifiesto.json'))).equals(manifestBefore),true);
      const conservation=await unchangedAndNoThird(x,before);
      const evidence={prepared,receipt,repeat,conservation};await writeFile(join(output,'confirmation-failure.json'),JSON.stringify(evidence,null,2));
      return{planId:prepared.plan.planId,validPreparationControl:true,confirmationRejected:'COPIA_INVALIDA',receipt:receipt.state,manifestUnchanged:true,...conservation};
    });
  });
}catch(e){labError=e.stack;console.error(e);}
finally{
  if(app)await app.delete();
  const endVersion=sourceVersion(root),endTools=await hashes();
  const preservationAfter={checkpoint:await treeHashes(checkpoint),previousEvidence:await treeHashes(acceptedEvidence)};
  const preserved=JSON.stringify(preservedBefore)===JSON.stringify(preservationAfter);
  const codeUnchanged=version.applicationFingerprint===endVersion.applicationFingerprint&&JSON.stringify(evaluatedTools)===JSON.stringify(endTools);
  const report={version,endVersion,evaluatedTools,toolsFingerprint:fingerprint(evaluatedTools),codeUnchanged,ports,results,labError,preserved,
    scope:'New R04-26 combined server scenario only. Trusted synthetic principal, real local Firestore and cycle command. No new browser/Rules coverage claimed. No accepted demo started or imported.'};
  await writeFile(join(output,'preservation.json'),JSON.stringify({before:preservedBefore,after:preservationAfter,preserved},null,2));
  await writeFile(join(output,'results.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({output,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length,labError,preserved,codeUnchanged}));
  process.exitCode=labError||!preserved||!codeUnchanged||results.length!==2||results.some(r=>r.status!=='PASS')?1:0;
}
