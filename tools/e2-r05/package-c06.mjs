import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {dirname,resolve,join} from 'node:path';

// Incremental package ONLY: preimage is v2 plus the two unchanged R04 files.
// The test application is a new temporary directory, never the R04 candidate.
const root=resolve(import.meta.dirname,'../..');
const baseline=resolve(root,'.local/r05-patch-v2-3677297ef7c94789a0cb3370e6670240');
const r04=resolve(root,'../SPAI-TUP-R04-COPY-COORDINATION');
const original={
 'src/app/app.routes.ts':'676ba8b502ef98d717658470960cfd2d2873951c3cd9d825c3c21094f2e71443',
 'src/app/core/auth/module-route-access.ts':'7a585390bf20f3f56bb9aa318601081b1c08370d8ddeac35990c1a84e1456c40',
 'src/app/core/utils/csv.ts':'10e9c6ec862c6ccc688140c783fa16b0e75b53b51a0e5ed80f063ffddce821f2',
 'functions/r03/service.js':'ac96ab1987067ce2d94e71ee47cb01871054d63c1a0ccebc89dfc6085bdb5889',
 'src/app/features/assignments/data/assignments.repository.ts':'de10b708185dd88d6379409726ced7f2143bc4a9ba15dafb33ea894d668dc370',
 'src/app/features/groups/pages/groups-page.component.ts':'25d9f1bb6ae58e18109a89842885512446113c15a6168dd5af3a011e51cfd302',
 'src/app/features/groups/pages/groups-page.component.html':'2f3fa39cdbed52d5b5fbb56f7121eb8decc4c33b779d0845f4f96af4da3e20aa',
 'src/app/features/subjects/pages/subjects-page.component.ts':'71ae99433c1cf8a286526d2830620bdc7a39bc74a82de1d363290eb80b8f826f',
 'src/app/features/subjects/pages/subjects-page.component.html':'8e638fe97c332c1323f944be2a08cb1357d2210f76b0fc1898b77fcb45e81679',
 'src/app/features/teachers/pages/teachers-page.component.ts':'157128fbf9dfc6f13ac8acf3c9a75a9320e4331b4ee5f05c69a92826b68dd75e',
 'src/app/features/teachers/pages/teachers-page.component.html':'dfcc068d83e9ef64d70b6e8e6603c5a9ec4364df20aff175e0331e7e2ff2c3a6',
 'src/app/features/nomenclatures/pages/nomenclatures-page.component.ts':'8b691d1bdc152afb045340b9bbe8087bebe3e8daa51380677173841af756c260',
 'src/app/features/nomenclatures/pages/nomenclatures-page.component.html':'8b4bd3b72cb08b84b469ff0aed10c0ebfe205971eb03a0677b7a267309c6aaab',
 'src/app/features/moodle/data/moodle-categories.repository.ts':'b1d6670efe2da54e1cfb1dbd8f9615960491881fff1a799acae00bab9281ca6b',
 'firestore.indexes.json':'8897a59b29ff39d22e083b80c816ef460fc0f6fb2a2de7719e93df1eb52ee08b',
 'src/app/features/audit/pages/audit-workspace-page.component.ts':'756da96d79d80db12416d049dd7b49beaa295d8bea5dd44fa050a2f283b203e4',
};
const fromV2=['firestore.rules','functions/index.js','functions/cycles/catalog-operations.js','functions/r05/template-catalog.js','src/app/features/moodle/pages/moodle-page.component.ts','src/app/features/moodle/pages/moodle-page.component.html','tools/e2-r05/frontend.spec.mjs'];
const added=['functions/r05/template-export.js','functions/r05/template-declaration.js','functions/r05/template-operations.js','src/app/core/data/r05-template-operations.service.ts','tools/e2-r05/template-operations-emulator.spec.mjs',
 'functions/r05/subject-batch.js','functions/r05/group-batch.js','functions/r05/teacher-batch.js','functions/r05/group-page.js','functions/r05/subject-page.js','functions/r05/catalog-page.js','functions/r05/teacher-page.js',
 'src/app/core/data/r05-batch-journal.ts','src/app/core/data/r05-subject-batch.service.ts','src/app/core/data/r05-group-batch.service.ts','src/app/core/data/r05-teacher-batch.service.ts',
 'src/app/features/groups/pages/group-paged.component.ts','src/app/features/groups/pages/group-paged.component.html',
 'src/app/features/subjects/pages/subject-paged.component.ts','src/app/features/subjects/pages/subject-paged.component.html',
 'src/app/features/teachers/pages/teacher-paged.component.ts','src/app/features/teachers/pages/teacher-paged.component.html',
 'src/app/shared/catalog-paged.component.ts','src/app/shared/catalog-paged.component.html','src/app/shared/catalog-paged.component.css',
 'tools/e2-r05/subject-batch-emulator.spec.mjs','tools/e2-r05/group-batch-emulator.spec.mjs','tools/e2-r05/teacher-batch-emulator.spec.mjs','tools/e2-r05/group-page-emulator.spec.mjs','tools/e2-r05/subject-page-emulator.spec.mjs','tools/e2-r05/catalog-page-emulator.spec.mjs','tools/e2-r05/teacher-page-emulator.spec.mjs','tools/e2-r05/batch-journal.spec.mjs','tools/e2-r05/batch-rules-emulator.spec.mjs','tools/e2-r05/paged-routes.spec.mjs','tools/e2-r05/code-fingerprint.mjs',
 'functions/r05/category-operations.js','src/app/core/data/r05-category-operations.service.ts','tools/e2-r05/category-operations-emulator.spec.mjs',
 'functions/r05/program-operations.js','functions/r05/audit-page.js','src/app/core/data/r05-program-operations.service.ts',
 'functions/r05/nomenclature-batch.js','src/app/core/data/r05-nomenclature-batch.service.ts',
 'functions/r05/category-batch.js','src/app/core/data/r05-category-batch.service.ts','tools/e2-r05/category-batch-emulator.spec.mjs',
 'src/app/features/audit/pages/audit-paged-page.component.ts','src/app/features/audit/pages/audit-paged-page.component.html',
 'tools/e2-r05/nomenclature-batch-emulator.spec.mjs',
 'tools/e2-r05/csv-legacy-values.spec.mjs',
 'tools/e2-r05/program-operations-emulator.spec.mjs','tools/e2-r05/audit-page-emulator.spec.mjs',
 'src/app/features/moodle/pages/moodle-load-declaration.component.ts','src/app/features/moodle/pages/moodle-load-declaration.component.html',
 'src/app/features/moodle/pages/moodle-load-declaration.component.css','tools/e2-r05/categories-import-directed.spec.mjs',
 'tools/e2-r05/meet-browser-directed.spec.mjs','tools/e2-r05/template-export-emulator.spec.mjs',
 'tools/e2-r05/template-export-frontend.spec.mjs','tools/e2-r05/template-export-rules.spec.mjs',
 'tools/e2-r05/template-declaration-integrated.spec.mjs','tools/e2-r05/full-app-c06.spec.mjs',
 'tools/e2-r05/catalog-export-references.spec.mjs','tools/e2-r05/csv-importers-directed.spec.mjs','tools/e2-r05/package-c06.mjs'];
const modified=[...fromV2,...Object.keys(original)],all=[...modified,...added];
const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
for(const [file,expected] of Object.entries(original))assert.equal(await digest(resolve(r04,file)),expected,`La preimagen R04 cambió: ${file}`);
const folder=resolve(root,'.local/r05-packaging');await mkdir(folder,{recursive:true});const scratch=await mkdtemp(join(folder,'run-'));
async function copy(source,destination){await mkdir(dirname(destination),{recursive:true});await copyFile(source,destination);}
for(const file of modified){
 const source=resolve(fromV2.includes(file)?baseline:r04,file);
 await copy(source,resolve(scratch,'a',file));await copy(source,resolve(scratch,'check',file));
}
for(const file of all)await copy(resolve(root,file),resolve(scratch,'b',file));
const git=(args)=>spawnSync('git',args,{cwd:scratch,encoding:'utf8',maxBuffer:16*1024*1024});
const diff=git(['-c','core.autocrlf=false','diff','--no-index','--binary','--','a','b']);
assert.equal(diff.status,1,'No se pudo generar un diff con cambios: '+diff.stderr);
const patch=diff.stdout.split('\n').map(line=>/^(diff --git |--- |\+\+\+ )/.test(line)
 ?line.replaceAll('a/a/','a/').replaceAll('a/b/','a/').replaceAll('b/b/','b/') : line).join('\n');
assert(!/^error:/mi.test(patch),'El parche contiene errores.');
const patchFile=resolve(scratch,'incremental.patch');await writeFile(patchFile,patch,'utf8');
const applied=git(['-c','core.autocrlf=false','apply','--ignore-space-change','--directory=check',patchFile]);
assert.equal(applied.status,0,'No se pudo aplicar al ensayo: '+applied.stderr);
const normalize=async path=>(await readFile(path,'utf8')).replace(/\r\n/g,'\n');
for(const file of all)assert.equal(await normalize(resolve(scratch,'check',file)),await normalize(resolve(root,file)),`Contenido diferente: ${file}`);
const output=resolve(root,'docs/evidence/r05-20261112/R05-delta-v2-r05-importadores-consulta.patch');
await writeFile(output,patch,'utf8');
console.log(`PASS: ${all.length} archivos; SHA-256 ${await digest(output)}; ensayo aislado ${scratch}`);
const manifest=(await Promise.all([...all].sort().map(async file=>`${file}\t${await digest(resolve(root,file))}`))).join('\n');
console.log(`Manifiesto del alcance de ${all.length} archivos: ${createHash('sha256').update(manifest,'utf8').digest('hex')}`);
