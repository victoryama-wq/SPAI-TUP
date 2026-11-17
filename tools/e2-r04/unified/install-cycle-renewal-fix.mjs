import assert from 'node:assert/strict';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
const runtime='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const stage=resolve(import.meta.dirname,'../../..'),backup=resolve(stage,'../r04-4225-before-renewal-fix');
const files={'tools/e2-r04/c05-plan/retire.mjs':'866fffba74a894f26966af8ea8a7d865f9de235074983f0149c5a5f05b4b6653',
  'functions/index.js':'6b1934b6526e532c68a983bec6b78b84f102f062c3579b2a865531b3de118fe9'};
const sha=async f=>createHash('sha256').update(await readFile(f)).digest('hex');
for(const [path,hash] of Object.entries(files))assert.equal(await sha(join(runtime,path)),hash,'SOURCE_CHANGED '+path);
await mkdir(backup);for(const path of Object.keys(files)){await mkdir(dirname(join(backup,path)),{recursive:true});await copyFile(join(runtime,path),join(backup,path));}
await writeFile(join(backup,'manifest.json'),JSON.stringify({files,at:new Date().toISOString()},null,2),{flag:'wx'});
for(const path of Object.keys(files))await copyFile(join(stage,path),join(runtime,path));
console.log('Actualizada la renovación posterior; respaldo previo conservado.');
