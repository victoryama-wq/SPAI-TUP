// Private local checkpoint only: no seed, restore, stop, or remote connection.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,cp,copyFile,readdir,readFile,writeFile,stat} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {root,config,verifyHub} from '../../local/config.mjs';

assert.equal(process.env.SPAI_LOCAL_TEST_SLOT,'rat04-01');
assert.equal(process.env.SPAI_LOCAL_TEST_ISOLATED,'true');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC,'true');
assert.equal(config.projectId,'demo-spai-tup');
assert.equal(config.host,'127.0.0.1');
assert.equal(config.hub,56400);
await verifyHub();
const versionPath=resolve(root,'dist/spai-rat04-01/browser/demo-version.json');
const version=JSON.parse(await readFile(versionPath,'utf8'));
const served=await fetch('http://127.0.0.1:4223/demo-version.json',{signal:AbortSignal.timeout(5000)});
assert.equal(served.status,200);
assert.deepEqual(await served.json(),version,'El servidor no corresponde al compilado de este checkout.');
const base=resolve(root,'.local/rat04-01/checkpoints');
await mkdir(base,{recursive:true});
const folder=await mkdtemp(join(base,new Date().toISOString().replace(/[:.]/g,'-')+'-'));
const exportPath=join(folder,'emulators');
const response=await fetch('http://127.0.0.1:56400/_admin/export',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({path:exportPath,initiatedBy:'SPAI RAT04-01 private checkpoint',targets:['auth','firestore','storage']}),
  signal:AbortSignal.timeout(120000),
});
assert.equal(response.status,200,'Exportación incompleta: no detener servicios.');
const metadata=JSON.parse(await readFile(join(exportPath,'firebase-export-metadata.json'),'utf8'));
for(const service of ['auth','firestore','storage'])assert(metadata[service],`Falta ${service}.`);

async function files(dir,prefix=''){
  const out=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const name=prefix?prefix+'/'+entry.name:entry.name;
    if(entry.isDirectory())out.push(...await files(join(dir,entry.name),name));
    else{assert(entry.isFile(),'No se admiten enlaces especiales en la copia.');out.push(name);}
  }
  return out.sort();
}
async function fingerprints(dir){
  const result={};
  for(const path of await files(dir)){
    const bytes=await readFile(join(dir,path));
    result[path]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  return result;
}
const custody=resolve(root,'.local/rat04-01/custody');
const originalCustody=await fingerprints(custody);
assert(Object.keys(originalCustody).length>0,'Falta el archivo privado.');
await cp(custody,join(folder,'custody'),{recursive:true,force:false,errorOnExist:true});
assert.deepEqual(await fingerprints(join(folder,'custody')),originalCustody);
assert.deepEqual(await fingerprints(custody),originalCustody,'Se alteró la custodia original.');
await cp(resolve(root,'dist/spai-rat04-01'),join(folder,'build'),{recursive:true,force:false,errorOnExist:true});
await copyFile(resolve(root,'.local-emulators.isolated.json'),join(folder,'emulator-config.json'));
const records=await fingerprints(folder);
const manifest={
  purpose:'CHECKPOINT_LOCAL_PRIVADO_NO_CUSTODIA_INSTITUCIONAL',
  createdAt:new Date().toISOString(),projectId:config.projectId,webPort:4223,
  gitHead:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  application:version,files:records,
  checks:{exportMetadataComplete:true,custodyCopiedAndHashed:true,sourceCustodyUnchanged:true},
  restoreTested:false,servicesStopped:false,
  warning:'No ejecutar run.mjs, seed ni reset al continuar. Reutilizar servicios existentes o importar este checkpoint, sin regenerar fixtures. Preservar el vencimiento original.',
};
await writeFile(join(folder,'checkpoint.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
assert((await stat(join(exportPath,'firestore_export'))).isDirectory());
console.log(JSON.stringify({folder,relative:relative(root,folder),fileCount:Object.keys(records).length,application:version.compilation,restoreTested:false,servicesStopped:false},null,2));
