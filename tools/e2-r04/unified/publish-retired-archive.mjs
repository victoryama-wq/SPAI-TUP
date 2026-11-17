// Local fixture custody only. Never accepts a caller-supplied cycle path.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {fingerprint} from '../c05-plan/wire.mjs';
import {readVerifiedArtifact,SCHEMA} from '../c05-plan/plan.mjs';

export async function publishRetiredArchive(bundle,custodyRoot){
  const m=bundle.manifest, planSha=fingerprint(m);
  if(!/^[a-f0-9]{64}$/.test(planSha)||m.schema!==SCHEMA||m.state!=='VERIFICADO_ENSAYO_LOCAL'||
    m.custody!=='SIMULADA_LOCAL'||!m.scanComplete||m.blockers?.length||
    m.verification?.sourceSha256!==m.verification?.restoredSha256||m.artifact?.file!=='copia.json')
    throw Error('No se puede publicar una copia sin verificación completa.');
  const srcManifest=await readFile(join(bundle.folder,'manifiesto.json'));
  if(fingerprint(JSON.parse(srcManifest.toString('utf8')))!==planSha)throw Error('El manifiesto original cambió.');
  await readVerifiedArtifact(join(bundle.folder,'copia.json'),m);
  const copy=await readFile(join(bundle.folder,'copia.json'));
  if(createHash('sha256').update(copy).digest('hex')!==m.artifact.sha256)throw Error('La copia original cambió.');
  const root=resolve(custodyRoot),target=resolve(root,planSha);
  if(!target.startsWith(root+sep))throw Error('Ruta de custodia inválida.');
  await mkdir(target,{recursive:true});
  for(const [name,bytes] of [['manifiesto.json',srcManifest],['copia.json',copy]]){
    const path=join(target,name);
    try{await writeFile(path,bytes,{flag:'wx',mode:0o600});}
    catch(e){if(e.code!=='EEXIST'||!(await readFile(path)).equals(bytes))throw e;}
  }
  await readVerifiedArtifact(join(target,'copia.json'),m);
  if(fingerprint(JSON.parse(await readFile(join(target,'manifiesto.json'),'utf8')))!==planSha)throw Error('La copia en custodia no coincide.');
  return {planSha,copySha:m.artifact.sha256};
}
