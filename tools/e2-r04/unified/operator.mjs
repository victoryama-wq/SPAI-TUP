// Local-only bridge to the existing L03 engine; no alternate authorization policy.
import {readFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {root,attachConsolidatedOperator} from '../c05-plan/firestore-lab.mjs';
import {createRetirementOperator} from '../c05-operator/service.mjs';
import {publishRetiredArchive} from './publish-retired-archive.mjs';
export async function operator(){
  const folder=resolve(process.env.SPAI_CONSOLIDATED_WORKING||'');
  if(!folder.startsWith(resolve(root,'.local/unified-working')+sep))throw Error('OWNED_WORKING_COPY_REQUIRED');
  const meta=JSON.parse(await readFile(resolve(folder,'candidate.json'),'utf8'));
  if(meta.sourceCheckpoint!=='.local/unified/checkpoints/2026-11-10T22-59-27-365Z-NsppwJ'||meta.realDestruction!==false)throw Error('LOCAL_COPY_REQUIRED');
  const {source,destination}=attachConsolidatedOperator();
  const custody=resolve(folder,'custody');
  return createRetirementOperator({source,destination,folder:resolve(folder,'operator'),version:meta.codeIdentity,
    hooks:{publishVerified:b=>publishRetiredArchive(b,custody)}});
}
