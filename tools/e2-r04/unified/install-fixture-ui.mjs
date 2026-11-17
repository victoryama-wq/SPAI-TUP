// Code-only update to the explicitly identified local 4225 runtime.
// No emulator data, SQLite or custody files are touched by this script.
import assert from 'node:assert/strict';
import {cp,copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const root='C:/Users/Lizett Mendez/Documents/Codex/2026-09-11/yaml-continuemos-el-proyecto-spai-tup/verificacion-4225-b126feeea24e41588497ae9904666c8f/runtime';
const stage=resolve(import.meta.dirname,'../../..'),workspace=resolve(stage,'..');
const build=resolve(workspace,'r04-build-cycle-general-20261112/browser');
const backup=resolve(workspace,'r04-4225-before-cycle-general');
const hash=async f=>createHash('sha256').update(await readFile(f)).digest('hex');
assert.equal(await hash(join(root,'serve-l05-local.mjs')),'b0af2a5d8e39381078cb82d625deb5923acc6db6eb9bf1da32063e4b7304afd2');
assert.equal(await hash(join(root,'tools/e2-r04/rat04-03-ui/server.mjs')),'e9df2c01ef1f18f3f6c56ca20c45794a14e3a12609abe50a5d751e2011587264');
assert.equal(await hash(join(build,'index.html')),'8e72d528134189a1b62bc38930d0018044b150be8c9ac8b1b616231245d65be3');
assert.equal(await hash(join(build,'main.js')),'56f21a7ea5cb27923376ecfde25cc6852bff6681c443a95540114a1942104bae');
await mkdir(backup);await mkdir(join(backup,'files'));
await cp(join(root,'browser'),join(backup,'files/browser'),{recursive:true,errorOnExist:true,force:false});
await copyFile(join(root,'serve-l05-local.mjs'),join(backup,'files/serve-l05-local.mjs'));
await copyFile(join(root,'tools/e2-r04/rat04-03-ui/server.mjs'),join(backup,'files/server.mjs'));
await writeFile(join(backup,'backup.json'),JSON.stringify({runtime:root,launcher:await hash(join(root,'serve-l05-local.mjs')),
  server:await hash(join(root,'tools/e2-r04/rat04-03-ui/server.mjs')),at:new Date().toISOString()},null,2),{flag:'wx'});
await cp(build,join(root,'browser'),{recursive:true,force:true});
await copyFile(join(stage,'tools/e2-r04/unified/retired-fixture-delete.mjs'),join(root,'tools/e2-r04/unified/retired-fixture-delete.mjs'));
await copyFile(join(stage,'tools/e2-r04/rat04-03-ui/server.mjs'),join(root,'tools/e2-r04/rat04-03-ui/server.mjs'));
await copyFile(join(stage,'serve-l05-local.mjs'),join(root,'serve-l05-local.mjs'));
console.log(JSON.stringify({backup,installedIndex:await hash(join(root,'browser/index.html')),fixtureOnly:true}));
