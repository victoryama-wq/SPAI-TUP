import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,copyFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {withFirestoreLab,root} from './firestore-lab.mjs';
import {input,principal,scenario,row,old} from './fixtures.mjs';
import {preparePlan} from './plan.mjs';
import {experimentalRetirement} from './retire.mjs';
import {interpret} from './wire.mjs';

export const fixtureBase=resolve(root,'.local/rat04-01');
export const custody=join(fixtureBase,'custody');

export async function buildArchiveFixture() {
  await mkdir(custody,{recursive:true});
  const folder=await mkdtemp(join(fixtureBase,'archive-'));
  const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
  return withFirestoreLab(folder,async lab=>{
    const name='c05-retire-rat04-fixture';
    const origin=lab.retirementSource(name),destination=lab.target(name).destination;
    const pages=Array.from({length:20},(_,i)=>row('grupos/rat04-pagina-'+i,{
      cycleCode:old,fullGroup:old+' ADM 88 '+String(i+1).padStart(2,'0'),programAbbreviation:'ADM',
    }));
    await origin.fixtures.write([...scenario(origin.read.namespace),...pages]);
    const bundle=await preparePlan({source:origin.read,destination,principal,input,outputRoot:folder,gitSha:sha});
    assert.equal(bundle.manifest.state,'VERIFICADO_ENSAYO_LOCAL',JSON.stringify(bundle.manifest.blockers||bundle.manifest.failure));
    const executor=experimentalRetirement(origin.retirement,bundle);
    const start=await executor.start(principal);
    for(let i=0;i<=start.total;i++)await executor.advance(principal,i);
    const job=await executor.status(principal);assert.equal(job.status,'COMPLETADO');assert.equal(job.slotReleased,true);
    const paths=['ciclos_retirados/id_'+input.cycleId,'ciclos_retirados/code_'+input.cycleCode,'r04_control/c05-laboratory-job-'+job.jobId];
    const metadata=await Promise.all(paths.map(async path=>({path,data:interpret((await origin.read.get(path)).fields)})));
    const location=join(custody,job.planSha);
    await mkdir(location);
    for(const f of ['manifiesto.json','copia.json'])await copyFile(join(bundle.folder,f),join(location,f),constants.COPYFILE_EXCL);
    return {metadata,job,location,cycle:bundle.manifest.cycle};
  });
}

export async function rat04ReviewRows(rows){
  const {metadata}=await buildArchiveFixture();
  rows=rows.filter(({path,data})=>{
    if(path.startsWith('ciclos/'))return ['27-1','26-2'].includes(data.code);
    if(/^(grupos|asignaciones)\//.test(path))return ['27-1','26-2'].includes(data.cycleCode||data.cycle);
    return true;
  });
  const profile=rows.find(x=>x.path==='usuarios/demo-auxiliar');
  const delegation=rows.find(x=>x.path==='delegaciones/'+profile.data.delegationId);
  const id='rat04-01-auxiliar';
  profile.data.delegationId=id;
  rows.push({path:'delegaciones/'+id,data:{
    id,userId:'demo-auxiliar',status:'ACTIVE',permissions:{dashboard:'VIEW',bitacora:'VIEW'},
    scope:{programs:['ADM','DER'],cycles:[old],teachers:[],fields:[]},capabilities:['VIEW_RETIRED_CYCLES'],
  }});
  // Only metadata is mirrored into the review app; the archived cycle and its
  // academic data remain exclusively in the immutable laboratory artifact.
  return [...rows.filter(x=>x!==delegation),...metadata];
}
