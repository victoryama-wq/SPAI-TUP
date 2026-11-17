// Local-only process ownership. No timeout can steal a live preparation.
// Append-only exclusive claims avoid deleting another contender's lock.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {planError} from './firestore-lab.mjs';
export async function claimPreparation(folder) {
  for(let n=0;n<10000;n++) {
    const file=join(folder,'preparation-owner-'+n+'.json');
    const owner={pid:process.pid,token:randomUUID()};
    try {
      await writeFile(file,JSON.stringify(owner),{flag:'wx',mode:0o600});
      return {release:()=>writeFile(file+'.released',owner.token,{flag:'wx',mode:0o600})};
    } catch(e) {if(e.code!=='EEXIST')throw e;}
    const previous=JSON.parse(await readFile(file,'utf8'));
    if(!Number.isSafeInteger(previous.pid)||previous.pid<1||typeof previous.token!=='string')throw planError('PREPARACION_PROPIETARIO_INVALIDO','No puede determinarse el proceso propietario.');
    try {if(await readFile(file+'.released','utf8')===previous.token)continue;}catch(e){if(e.code!=='ENOENT')throw e;}
    try {process.kill(previous.pid,0);}catch(e){if(e.code==='ESRCH')continue;throw e;}
    throw planError('PREPARACION_EN_CURSO','El proceso original continúa activo; no se inicia otro preparador.');
  }
  throw planError('PREPARACION_PROPIETARIO_INVALIDO','Demasiadas reclamaciones; requiere diagnóstico.');
}
