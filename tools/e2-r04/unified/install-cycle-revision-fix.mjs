// Installs the three scoped local code files after backing them up; no data edits.
import assert from 'node:assert/strict';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
const root='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const stage=resolve(import.meta.dirname,'../../..'),backup=resolve(stage,'../r04-4225-before-revision-fix');
const files={
  'tools/e2-r04/c05-operator/service.mjs':'4968aff3f0540bf9004fc6dd39b08e5ffca63329b083780a372a68a2417db5e9',
  'tools/e2-r04/c05-plan/inventory.mjs':'c90a1c3ee1491a5085f9c7541aec6d2e7ed8d00a2f153ecb82a7991a5de7c487',
  'functions/index.js':'465f7ca4f9885087fd034a832f9027199950a2fb38c1bd0e381ce69a5c2eb69f'};
const sha=async f=>createHash('sha256').update(await readFile(f)).digest('hex');
for(const [path,hash] of Object.entries(files))assert.equal(await sha(join(root,path)),hash,'SOURCE_CHANGED '+path);
await mkdir(backup);for(const path of Object.keys(files)){await mkdir(dirname(join(backup,path)),{recursive:true});await copyFile(join(root,path),join(backup,path));}
await writeFile(join(backup,'manifest.json'),JSON.stringify({files,at:new Date().toISOString()},null,2),{flag:'wx'});
for(const path of Object.keys(files))await copyFile(join(stage,path),join(root,path));
console.log(JSON.stringify({backup,updated:Object.keys(files)}));
