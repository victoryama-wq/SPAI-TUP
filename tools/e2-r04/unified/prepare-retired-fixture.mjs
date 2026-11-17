// Creates a NEW fictional verified artifact in an isolated emulator; it does
// not access the 4225 data or copy it. The resulting files need separate
// explicit installation into the local demonstration.
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {withFirestoreLab} from '../c05-plan/firestore-lab.mjs';
import {scenario,principal} from '../c05-plan/fixtures.mjs';
import {preparePlan} from '../c05-plan/plan.mjs';
import {fingerprint} from '../c05-plan/wire.mjs';
const root=resolve(process.argv[2]||'');
if(!root.includes('r04-new-fixture-'))throw Error('FIXTURE_OUTPUT_REQUIRED');
await mkdir(root,{recursive:true});
const id='fixture-r04-cycle-'+randomUUID(),code=process.argv[3]||'90-1';
if(!['90-1','90-2','90-4','90-5'].includes(code))throw Error('FIXTURE_CODE_REQUIRED');
await withFirestoreLab(root,async lab=>{
  const source=lab.retirementSource('c05-retire-new-fixture'),destination=lab.target('c05-new-fixture-target').destination;
  const keep=new Set(['ciclos/z-anterior','ciclos/a-ultimo','ciclo_control/operativo','grupos/base','grupos/compartido',
    'asignaciones/base','programas/ADM','programas/DER','asignaturas/DEMO101','docentes/docente-ficticio','usuarios/sistemas-ficticio']);
  const rows=scenario(source.read.namespace).filter(r=>keep.has(r.path)).map(r=>{
    const path=r.path==='ciclos/z-anterior'?'ciclos/'+id:r.path;
    const fields=JSON.parse(JSON.stringify(r.fields).replaceAll('26-3',code).replaceAll('27-1','90-9').replaceAll('z-anterior',id));
    return {path,fields};
  });
  await source.fixtures.write(rows);
  const bundle=await preparePlan({source:source.read,destination,principal,
    input:{cycleId:id,cycleCode:code,expectedRevision:7},outputRoot:root,gitSha:'347097660b6d31d71a7c18807930e679a23751ad'});
  if(bundle.manifest.state!=='VERIFICADO_ENSAYO_LOCAL')throw Error('FIXTURE_PLAN_NOT_VERIFIED:'+JSON.stringify(bundle.manifest.blockers));
  const m=bundle.manifest,planSha=fingerprint(m),at=new Date().toISOString(),jobId='fixture-r04-job-'+randomUUID();
  const marker={id,code,jobId,planSha,copySha:m.artifact.sha256,retiredAt:at,fixtureOwner:'R04_4225_NEW_FIXTURE'};
  const job={jobId,status:'COMPLETADO',cycle:m.cycle,planId:m.planId,planSha,copySha:m.artifact.sha256,total:2,cursor:3,finishedAt:at};
  const result={marker,job,folder:bundle.folder,manifestVerified:m.state,restoredVerified:m.verification};
  await writeFile(join(root,'fixture-result.json'),JSON.stringify(result,null,2),{flag:'wx'});
  console.log(JSON.stringify(result));
});
