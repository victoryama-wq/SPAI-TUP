import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const base='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const name=process.argv[2];assert.match(name,/^continuity-[a-zA-Z0-9]+$/);
const backup=join(base,'saves',name),manifest=JSON.parse(await readFile(join(backup,'checkpoint.json'),'utf8'));
const hash=b=>createHash('sha256').update(b).digest('hex');
async function files(dir,prefix=''){let out=[];for(const entry of await readdir(dir,{withFileTypes:true})){
  const rel=prefix?prefix+'/'+entry.name:entry.name;
  if(entry.isDirectory())out.push(...await files(join(dir,entry.name),rel));
  else if(entry.isFile()&&rel!=='checkpoint.json')out.push(rel);else if(!entry.isFile())throw Error('TIPO_INVALIDO');
}return out;}
assert.deepEqual((await files(backup)).sort(),Object.keys(manifest.files).sort());
for(const [file,expected] of Object.entries(manifest.files)){
  const b=await readFile(join(backup,file));assert.equal(b.length,expected.bytes);assert.equal(hash(b),expected.sha256);
  if(file.startsWith('custody/')||file.startsWith('operator/'))assert.equal(hash(await readFile(join(base,'.local/unified-working/working-copy',file))),expected.sha256);
}
const paths=['C:/Users/Lizett Mendez/Documents/Codex/spai-4225-control-b126fe/control-simulado.sqlite',join(backup,'lab-control.sqlite')];
const states=paths.map(p=>{const db=new DatabaseSync(p,{readOnly:true});try{assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 return Object.fromEntries(['control','objects','provider_receipts'].map(t=>[t,db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()]));}finally{db.close();}});
assert.deepEqual(states[0],states[1]);const meta=JSON.parse(await readFile(join(backup,'academic/firebase-export-metadata.json'),'utf8'));
for(const service of ['auth','firestore','storage'])assert(meta[service]);
console.log(JSON.stringify({status:'PASS',backup,manifestFiles:Object.keys(manifest.files).length,sqliteIntegrity:'ok',custodyMatchesLive:true}));
