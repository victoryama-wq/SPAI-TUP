import assert from 'node:assert/strict';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
const runtime='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const stage=resolve(import.meta.dirname,'../../..'),backup=resolve(stage,'../r04-4225-before-custody-fix');
const files={'tools/e2-r04/c05-operator/service.mjs':'0410b26d5a2b8d8067d964f5c9830dc6fef95177e546a64ef60d58fa8d217c30',
  'tools/e2-r04/unified/operator.mjs':'23031da23505f4929d9f81a057977c14fd2f7dee02f0adf54054b651e4b9d890',
  'functions/index.js':'51203c42e4a05502ace47e1fff10885abe9d5edd0f74c2c9e1883875db0aa641'};
const sha=async f=>createHash('sha256').update(await readFile(f)).digest('hex');
for(const [path,hash] of Object.entries(files))assert.equal(await sha(join(runtime,path)),hash,'SOURCE_CHANGED '+path);
await mkdir(backup);for(const path of Object.keys(files)){await mkdir(dirname(join(backup,path)),{recursive:true});await copyFile(join(runtime,path),join(backup,path));}
await writeFile(join(backup,'manifest.json'),JSON.stringify({files,at:new Date().toISOString()},null,2),{flag:'wx'});
for(const path of ['tools/e2-r04/c05-operator/service.mjs','tools/e2-r04/unified/operator.mjs','tools/e2-r04/unified/publish-retired-archive.mjs','functions/index.js'])await copyFile(join(stage,path),join(runtime,path));
console.log(JSON.stringify({backup,updated:'Publicación local de copia verificada antes de iniciar retiro'}));
