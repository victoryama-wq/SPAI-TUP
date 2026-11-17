// Documentation packaging only: no services, application commands or test suites.
import assert from 'node:assert/strict';
import {readFile, stat, mkdir, copyFile, writeFile, access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve, join, dirname, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root=resolve(fileURLToPath(new URL('../..',import.meta.url)));
const docsRoot=join(root,'docs');
const evidence=join(docsRoot,'evidence/r04-closure-20261111');
const recordPath=join(docsRoot,'evidence/r04-closure-20261111-documentation.json');
const referenceDocs=resolve(root,'../SPAI-TUP-R04-RAT04-03-INTEGRACION/docs');
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const exists=async p=>{try{await access(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
const docs=['E2-R04-MATRIZ-VALIDACION.md','E2-R04-L05-CIERRE-DIRIGIDO-2026-11-11.md','E2-R04-RAT04-03-COBERTURA-VIGENTE.md','E2-R04-BALANCE-CIERRE-PENDIENTE-2026-11-10.md','E2-R04-L05-COMPATIBILIDAD-Y-PENDIENTES-2026-11-11.md'];
const index=await json(join(evidence,'index.json'));
const manifest=await json(join(evidence,'evaluated-files.json'));
assert.equal(index.caseCount,17);
assert.equal(new Set(index.cases.map(x=>x.id)).size,17);
for(const c of index.cases){assert.match(c.status,/^PASS/);assert.ok(await exists(join(evidence,c.evidence)));}
for(const [file,meta]of Object.entries(index.artifacts)){
 const bytes=await readFile(join(evidence,file));
 assert.equal(sha(bytes),meta.sha256,file);assert.equal(bytes.length,meta.bytes,file);
 assert.equal(sha(await readFile(meta.source)),meta.sha256,'original changed: '+file);
}
for(const [file,hash]of Object.entries(manifest))assert.equal(sha(await readFile(join(root,file))),hash,file);
assert.equal(sha(JSON.stringify(manifest)),index.candidate.fingerprint);
for(const [file,hash]of Object.entries(index.tools))assert.equal(sha(await readFile(join(root,'tools/e2-r04/closure',file))),hash,file);
assert.equal(sha(await readFile(join(index.build.directory,'main.js'))),index.build.mainSha256);
for(const [file,hash]of Object.entries(index.protectedPointers.hashes)){
 const p=join(index.protectedPointers.referencePath,file);
 assert.equal(await exists(p)?sha(await readFile(p)):null,hash,'protected pointer: '+file);
}

// Preserve relative historical links by copying their existing original, never rerunning a test.
const copied=[],documentHashes={};let links=0;
for(const file of docs){
 const bytes=await readFile(join(docsRoot,file));documentHashes[file]=sha(bytes);
 for(const m of bytes.toString('utf8').matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)){
  const url=m[1].replace(/^<|>$/g,'').split('#')[0];
  if(!url||/^[a-z]+:\/\//i.test(url))continue;
  links++;
  const decoded=decodeURIComponent(url),dest=resolve(docsRoot,decoded);
  if(await exists(dest))continue;
  assert.ok(decoded.startsWith('evidence/'),'only historical evidence may be copied: '+url);
  assert.ok(dest.startsWith(docsRoot+sep),'target outside candidate docs');
  const src=resolve(referenceDocs,decoded);
  assert.ok(src.startsWith(referenceDocs+sep),'source outside reference docs');
  const original=await readFile(src),hash=sha(original);
  assert.ok((await stat(src)).isFile());
  await mkdir(dirname(dest),{recursive:true});
  await copyFile(src,dest,constants.COPYFILE_EXCL);
  assert.equal(sha(await readFile(dest)),hash);
  assert.equal(sha(await readFile(src)),hash);
  copied.push({path:decoded,source:src,sha256:hash,bytes:original.length});
 }
}
const matrix=(await readFile(join(docsRoot,docs[0]),'utf8')).split('### Registro de evidencia y versiones')[0];
const ids=[...matrix.matchAll(/^\| (R04-\d{2}) \|/gm)].map(m=>m[1]);
assert.equal(ids.length,53);assert.equal(new Set(ids).size,53);
const coverage=await readFile(join(docsRoot,docs[2]),'utf8');
const rows=[...coverage.matchAll(/^\| (DCOPY-\d{2}) \| ([^|]+) \|/gm)];
assert.equal(rows.length,50);assert.equal(new Set(rows.map(m=>m[1])).size,50);
const counts={};for(const m of rows){const k=m[2].trim();counts[k]=(counts[k]??0)+1;}
assert.deepEqual(counts,{COMPLETA_EN_SIMULACION:38,DEPENDIENTE_DE_INFRAESTRUCTURA:5,PARCIAL:3,COMPLETA_EN_SIMULACION_LOCAL_PERSISTENTE:4});
const result={at:new Date().toISOString(),kind:'DOCUMENT_AND_ARTIFACT_INTEGRITY_ONLY',executor:'Codex',applicationTestsExecuted:false,servicesStarted:false,
 cases:17,artifacts:Object.keys(index.artifacts).length,unchangedEvaluatedFiles:Object.keys(manifest).length,
 originalTools:Object.keys(index.tools).length,linksChecked:links,requirements:ids.length,dcopy:counts,
 protectedPointers:'unchanged',fingerprint:index.candidate.fingerprint,mainSha256:index.build.mainSha256,
 documentHashes,copiedHistoricalEvidence:copied,sourceFilesModified:false,
 limitations:['File hashes and link existence only; not reexecution of historical tests or a new acceptance.','No change to original evidence index or 4225.','The first snapshot-wide link check failed because 50 existing historical artifacts were not included in this isolated snapshot; originals were found intact in the reference.']};
await writeFile(recordPath,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({kind:result.kind,cases:17,artifacts:result.artifacts,unchangedEvaluatedFiles:result.unchangedEvaluatedFiles,linksChecked:links,copiedHistoricalEvidence:copied.length,requirements:ids.length,dcopy:counts,protectedPointers:'unchanged',record:recordPath},null,2));
