import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

// Records reviewed changes and exact destinations. No patch application,
// configuration changes, Firebase calls, builds, listeners or processes left open.
const root=resolve(import.meta.dirname,'../..');
const evidence=resolve(root,'verification/r05-rebase-20261117');
const releasePath=resolve(process.argv[2]||'');
assert(process.argv[2],'Pass the preserved teacher-csv/release.json');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=path=>readFile(resolve(root,path));
const original=JSON.parse(await readFile(resolve(evidence,'comparison.json'),'utf8'));
const release=JSON.parse(await readFile(releasePath,'utf8'));
assert.equal(release.version,original.closure.publication.frontend);
const preserved=[];
for(const file of release.files){
 const actual=hash(await bytes(file.path));
 assert.equal(actual,file.sha256,'R04 published CSV source changed: '+file.path);
 preserved.push({path:file.path,sha256:actual,source:releasePath});
}
const changes=[];let diff='';
for(const name of ['audit-page.js','catalog-page.js','group-page.js','subject-page.js','teacher-page.js']){
 const path='functions/r05/'+name;
 const before=resolve(evidence,'before',path),after=resolve(root,path);
 const beforeHash=hash(await readFile(before));
 assert.equal(beforeHash,original.rows.find(row=>row.path===path).currentSha256,'Preimage does not match initial comparison');
 const checked=spawnSync(process.execPath,['--check',after],{encoding:'utf8',windowsHide:true});
 assert.equal(checked.status,0,checked.stderr);
 changes.push({path,beforeSha256:beforeHash,sha256:hash(await readFile(after)),syntax:'PASS',reason:'Use current guardedRead for release retirement lock as well as authority checks'});
 const delta=spawnSync('git',['-c','core.autocrlf=false','diff','--no-index','--',before,after],{encoding:'utf8',windowsHide:true});
 assert.equal(delta.status,1,delta.stderr);diff+=delta.stdout;
}
const digest=hash(changes.map(file=>file.path+'\t'+file.sha256).join('\n'));
const after=JSON.parse(await readFile(resolve(evidence,'fence-after.json'),'utf8'));
assert.equal(after.failed,0);assert.equal(after.passed,35);
const bindings=[
 {module:'Grupos',route:'grupos',page:'src/app/features/groups/pages/groups-page.component.r04.ts',query:'functions/r05/group-page.js',keep:'No cycle-level Eliminar button; existing management, forms and permissions',pending:'Integrate page/count/filter results and selectors; server reference checks for manual status changes'},
 {module:'Asignaturas',route:'asignaturas',page:'src/app/features/subjects/pages/subjects-page.component.r04.ts',query:'functions/r05/subject-page.js',keep:'Existing identifiers and status permissions',pending:'Classify automatic template references; index search/legacy fields without inventing dates; in-place pagination'},
 {module:'Docentes',route:'docentes',page:'src/app/features/teachers/pages/teachers-page.component.r04.ts',query:'functions/r05/teacher-page.js',keep:'responsable_docente, assignedIntakeIds, true creator, additive links, protected fields and existing Mis docentes',pending:'Adapt durable importer to teacher.importCsv semantics; mine/global server filters, metrics, report/selector consumers; authoritative inactivation dependencies'},
 {module:'Nomenclaturas',route:'nomenclaturas',page:'src/app/features/nomenclatures/pages/nomenclatures-page.component.r04.ts',query:'functions/r05/catalog-page.js',keep:'Existing form and program scope',pending:'Integrate verified operations and pagination; distinguish harmless updates from destructive reference changes'},
 {module:'Moodle',route:'moodle',page:'src/app/features/moodle/pages/moodle-page.component.r04.ts',query:'functions/r05/catalog-page.js',keep:'Exact generated CSV membership, 20-second confirmations, batch modal, removal of deleted/loaded rows from pending tracking',pending:'Integrate category/template page sources and reference classifier in existing tables; separate export/selection from visible page'},
 {module:'Bitácora',route:'bitacora',page:'src/app/features/audit/pages/audit-log-page.component.ts',query:'functions/r05/audit-page.js',keep:'Stored reasons, minimal events, 10-month retention, private recovery and no reconciliation view',pending:'Existing filter/search/summary semantics and related receipts on server; no full collection subscription or second tab'},
 {module:'Asignaciones',route:'asignaciones',page:'src/app/features/assignments/pages/assignments-page.component.ts',query:null,keep:'Dynamic operative/history window for Systems too; investigation global program query; accepted recovery, preparation modal and BFCache cleanup',pending:'Separate view, permission, persistence and export consumers; preserve R03 shared-group atomicity'},
 {module:'Solicitudes',route:'solicitudes',page:'src/app/features/requests/pages/requests-page.component.ts',query:null,keep:'Pending-request resolution, SPAI-only deletion choice, confirmation and previous state recovery',pending:'Separate responsibilities in original panel; invalidate outstanding reads on authorization change'},
];
for(const item of bindings){assert((await bytes(item.page)).length);if(item.query)assert((await bytes(item.query)).length);}
const report={schemaVersion:1,version:'r05-preparacion-'+digest.slice(0,12),codeSha256:digest,
 versionScope:'Sorted path TAB SHA256 of the five changed R05 query source files, LF joined; not a Git commit or complete release',
 recordedAt:new Date().toISOString(),candidate:root,closure:original.closure,
 archivedPatches:original.patches.map(p=>({...p,apply:false})),comparison:original.totals,
 sourceChanges:changes,preservedPublishedSources:preserved,bindings,
 order:[
  'Retain current R04 build replacements/routes and writers; use their exact sources as integration targets',
  'C07: reconcile shared reference classifier and manual/import writers; retain current authority, cycle fence, minimal audit and receipts',
  'C12: replace list providers inside original panels; separate selectors, metrics, export and editing from page data',
  'Coordinate schemas, TypeScript, selected services, production Rules and indexes; check new batch formats against existing R04 inventory',
  'Validate only changed paths with fictitious data and current production Angular build; no new screens or R04 acceptance reruns',
  'Prepare a separate explicit deployment selection only after pending criteria pass; this artifact never authorizes deployment'
 ],
 constraints:{noNewRoutes:true,noNewScreens:true,noNewAccesses:true,applyLegacyPatch:false,modifyR04Closure:false,repeatAcceptedR04Tests:false,deploy:false,enableWorkers:false,realDataWrites:false,touchPort4225:false},
 validation:{syntaxFiles:5,queryFenceCases:35,result:'PASS',evidence:'fence-after.json',boundary:'Actual R05 factories and R04 guard with in-memory transaction double; no Firestore concurrency, index or production performance claim',angularBuild:'NOT_RUN: no Angular source/configuration changed'},
 status:'PREPARATION_ONLY_C07_C12_REMAIN_OPEN',humanAcceptance:null};
await writeFile(resolve(evidence,'review.diff'),diff);
await writeFile(resolve(evidence,'integration.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({version:report.version,preservedPublishedSources:preserved.length,sourceChanges:changes.length,bindings:bindings.length,validation:report.validation},null,2));
