import assert from 'node:assert/strict';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
const root='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const stage=resolve(import.meta.dirname,'../../..'),backup=resolve(stage,'../r04-4225-before-inventory-fix');
const files={'tools/e2-r04/c05-plan/inventory.mjs':'1a7fd1b6b9e2854d030c0b831245d624ae53e7d1338ed94ce116e7836680b64c',
  'functions/index.js':'181498699d1087d996bc04ee3239aaf22b676624ef272438a4ee2cbef3a4baf2'};
const sha=async f=>createHash('sha256').update(await readFile(f)).digest('hex');
for(const [path,hash] of Object.entries(files))assert.equal(await sha(join(root,path)),hash,'SOURCE_CHANGED '+path);
await mkdir(backup);for(const path of Object.keys(files)){await mkdir(dirname(join(backup,path)),{recursive:true});await copyFile(join(root,path),join(backup,path));}
await writeFile(join(backup,'manifest.json'),JSON.stringify({files,at:new Date().toISOString()},null,2),{flag:'wx'});
for(const path of Object.keys(files))await copyFile(join(stage,path),join(root,path));
console.log(JSON.stringify({backup,updated:Object.keys(files)}));
