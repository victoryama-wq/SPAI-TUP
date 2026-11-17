import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root,withFirestoreLab,C05_FENCE} from '../c05-plan/firestore-lab.mjs';
import {scenario,input,principal,profile,row} from '../c05-plan/fixtures.mjs';
import {fingerprint,interpret} from '../c05-plan/wire.mjs';
import {createRetirementOperator} from './service.mjs';
import {operatorChild} from './process-restart-tests.mjs';
import {sourceVersion} from '../../release-review/source-version.mjs';
await mkdir(join(root,'.local/r04-c05-plan'),{recursive:true});
const output=await mkdtemp(join(root,'.local/r04-c05-plan/l03-preparation-recovery-'));
const version=sourceVersion(root),results=[],events=[],gatewayCalls=[],children=[];
const paths=['plan','inventory','security-artifacts','preparation-owner','retire'].map(n=>'tools/e2-r04/c05-plan/'+n+'.mjs').concat(['service','preparation-recovery-tests','process-restart-tests'].map(n=>'tools/e2-r04/c05-operator/'+n+'.mjs'));
const hashes=()=>Promise.all(paths.map(async path=>({path,sha256:createHash('sha256').update(await readFile(join(root,path))).digest('hex')})));
const evaluatedTools=await hashes();let labError;
async function check(id,fn){if(process.env.L03_PREP_FILTER&&!id.includes(process.env.L03_PREP_FILTER))return;try{results.push({id,status:'PASS',evidence:await fn()});}catch(e){results.push({id,status:'FAIL',error:e.stack});}console.log(JSON.stringify(results.at(-1)));}
try{await withFirestoreLab(output,async lab=>{
  let n=0;
  async function stopped(stage){
    const source=lab.retirementSource('c05-retire-preparation-'+(++n)),folder=join(output,'operator-'+n);await mkdir(folder);
    await source.fixtures.write(scenario(source.read.namespace));
    const before=fingerprint((await source.read.scan()).rows);
    const first=operatorChild({source,lab,folder,version,events,gatewayCalls,pauseStage:stage});children.push(first);await first.initialize();
    const op=randomUUID(),pending=first.execute({action:'prepare',operationId:op,...input}).catch(e=>({processLost:e.message}));
    let timer;const pause=await Promise.race([first.paused,new Promise((_,no)=>{timer=setTimeout(()=>no(Error('No preparation pause')),45000);})]).finally(()=>clearTimeout(timer));
    const planId=(await readdir(join(folder,'operator-artifacts')))[0];
    const service=await createRetirementOperator({source,destination:name=>lab.target(name).destination,folder,version});
    await assert.rejects(service.execute(principal,{action:'recoverPreparation',planId,operationId:randomUUID(),confirmed:true,reason:'No tomar trabajo de proceso vivo'}),{code:'PREPARACION_EN_CURSO'});
    await first.terminate();await pending;
    assert.throws(()=>process.kill(first.pid,0),{code:'ESRCH'});
    const second=operatorChild({source,lab,folder,version,events,gatewayCalls});children.push(second);await second.initialize();assert.notEqual(first.pid,second.pid);
    const list=await second.execute({action:'list'});assert.equal(list.plans[0].state,'PREPARANDO');
    assert.equal(fingerprint((await source.read.scan()).rows),before);
    return{source,folder,before,first,second,planId,op,pause,service};
  }
  for(const stage of ['beforeRestore','afterRestore'])await check('L03-PREP-'+stage.toUpperCase(),async()=>{
    const x=await stopped(stage),artifact=join(x.folder,'operator-artifacts',x.planId,'copia.json'),copy=await readFile(artifact);
    const request={action:'recoverPreparation',planId:x.planId,operationId:randomUUID(),confirmed:true,reason:'Recuperar la copia sellada tras interrupción real'};
    const out=await x.second.execute(request);assert.equal(out.plan.state,'VERIFICADO_ENSAYO_LOCAL');assert.equal(out.plan.planId,x.planId);
    assert.deepEqual(await readFile(artifact),copy);assert.deepEqual(await readdir(join(x.folder,'operator-artifacts')),[x.planId]);
    assert.equal(fingerprint((await x.source.read.scan()).rows),x.before);
    const original=await x.second.execute({action:'receipt',operationId:x.op});assert.equal(original.state,'CONFIRMED');assert.equal(original.result.plan.planId,x.planId);
    const repeat=await x.second.execute(request);assert.equal(repeat.state,'CONFIRMED');
    assert.equal(interpret((await x.source.read.get(C05_FENCE)).fields).state,'OPEN');
    const evidence={oldPid:x.first.pid,newPid:x.second.pid,planId:x.planId,artifactUnchanged:true,originUnchanged:true,sameOriginalReceipt:true,state:out.plan.state,slotReleased:false};await x.second.terminate();return evidence;
  });
  await check('L03-PREP-NO-SEALED-COPY',async()=>{
    const x=await stopped('afterReserved');const out=await x.second.execute({action:'recoverPreparation',planId:x.planId,operationId:randomUUID(),confirmed:true,reason:'Resolver preparación sin copia sellada'});
    assert.equal(out.plan.state,'INVALIDADO');assert.ok(out.plan.blockers.some(b=>b.code==='PREPARACION_SIN_COPIA_SELLADA'));
    assert.equal(fingerprint((await x.source.read.scan()).rows),x.before);await x.second.terminate();return{state:out.plan.state,sourceUnchanged:true,newCopyCreated:false};
  });
  await check('L03-PREP-CONCURRENT-RECOVERY',async()=>{
    const x=await stopped('beforeRestore'),a={action:'recoverPreparation',planId:x.planId,operationId:randomUUID(),confirmed:true,reason:'Recuperación concurrente del mismo corte'};
    const out=await Promise.allSettled([x.service.execute(principal,a),x.service.execute(principal,{...a,operationId:randomUUID()})]);
    assert.equal(out.filter(r=>r.status==='fulfilled').length,1);assert.equal(out.find(r=>r.status==='rejected').reason.code,'PREPARACION_EN_CURSO');
    const files=await readdir(join(x.folder,'operator-artifacts',x.planId));assert.equal(files.filter(p=>p.startsWith('preparation-recovery-')).length,1);
    assert.equal(fingerprint((await x.source.read.scan()).rows),x.before);await x.second.terminate();return{applied:1,conflict:1,sourceUnchanged:true};
  });
  await check('L03-PREP-GUARD-REVOCATION',async()=>{
    const x=await stopped('beforeRestore');
    await x.source.fixtures.profiles([row('usuarios/'+principal.uid,{...profile,status:'Inactivo'})]);
    const before=fingerprint((await x.source.read.scan()).rows);
    await assert.rejects(x.second.execute({action:'recoverPreparation',planId:x.planId,operationId:randomUUID(),confirmed:true,reason:'No ejecutar con autoridad revocada'}));
    assert.ok(!(await readdir(join(x.folder,'operator-artifacts',x.planId))).includes('manifiesto.json'));
    assert.equal(fingerprint((await x.source.read.scan()).rows),before);await x.second.terminate();return{revoked:true,finalManifestCreated:false,sourceUnchanged:true};
  });
  await check('L03-PREP-GUARD-SOURCE-CHANGE',async()=>{
    const x=await stopped('beforeRestore'),artifact=join(x.folder,'operator-artifacts',x.planId,'copia.json'),copy=await readFile(artifact);
    await x.source.fixtures.write([row('ciclos/z-anterior',{id:input.cycleId,code:input.cycleCode,status:'Cerrado',revision:8})]);
    const before=fingerprint((await x.source.read.scan()).rows);
    const out=await x.second.execute({action:'recoverPreparation',planId:x.planId,operationId:randomUUID(),confirmed:true,reason:'Detectar cambio posterior al corte original'});
    assert.equal(out.plan.state,'INVALIDADO');assert.ok(out.plan.blockers.some(b=>b.code==='ORIGEN_CAMBIO'));
    assert.deepEqual(await readFile(artifact),copy);assert.equal(fingerprint((await x.source.read.scan()).rows),before);
    await x.second.terminate();return{state:out.plan.state,originalCopyPreserved:true,sourceUnchanged:true};
  });
});}catch(e){labError=e.stack;}finally{for(const child of children)await child.terminate().catch(()=>{});}
const endTools=await hashes(),changed=JSON.stringify(endTools)!==JSON.stringify(evaluatedTools)||sourceVersion(root).applicationFingerprint!==version.applicationFingerprint;
await writeFile(join(output,'results.json'),JSON.stringify({version,evaluatedTools,endTools,changed,results,labError:labError??null,events,gatewayCalls,scope:'Actual Node termination; exclusive fixture emulators; no accepted demo or production. Partial restore destinations invalidate instead of overwriting.'},null,2));
console.log(JSON.stringify({output,passed:results.filter(r=>r.status==='PASS').length,failed:results.filter(r=>r.status==='FAIL').length,labError,changed}));
if(labError||changed||results.some(r=>r.status!=='PASS'))process.exitCode=1;
