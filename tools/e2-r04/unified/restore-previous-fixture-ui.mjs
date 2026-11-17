// Restores only the previously copied browser and two code files; never data.
import {cp,copyFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
const root='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const backup=resolve(import.meta.dirname,'../../../../r04-4225-before-fixture-cycle/files');
const sha=async p=>createHash('sha256').update(await readFile(p)).digest('hex');
if(await sha(join(backup,'serve-l05-local.mjs'))!=='a9501d458dd68f06c4a6c972ec8307ce9164e0842e837509741bcad298063209')throw Error('BACKUP_CODE_INVALID');
await cp(join(backup,'browser'),join(root,'browser'),{recursive:true,force:true});
await copyFile(join(backup,'server.mjs'),join(root,'tools/e2-r04/rat04-03-ui/server.mjs'));
await copyFile(join(backup,'serve-l05-local.mjs'),join(root,'serve-l05-local.mjs'));
console.log(JSON.stringify({launcher:await sha(join(root,'serve-l05-local.mjs')),restored:true}));
