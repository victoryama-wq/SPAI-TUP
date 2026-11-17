import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import assert from 'node:assert/strict';

// Read-only source comparison. Never invokes git apply, the old packager,
// Firebase, a browser, or a server. Only the explicitly named report is written.
const [legacyArg, closureArg, outputArg] = process.argv.slice(2);
assert(legacyArg && closureArg && outputArg, 'Usage: node compare-r04-closure.mjs LEGACY_R05 CLOSURE_JSON REPORT_JSON');
const current = resolve(import.meta.dirname, '../..');
const legacy = resolve(legacyArg);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = async file => { try { return await readFile(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const normalized = bytes => bytes === null ? null : sha(bytes.toString('utf8').replace(/\r\n/g, '\n'));
const closureBytes = await readFile(resolve(closureArg));
const closure = JSON.parse(closureBytes);
assert.equal(closure.closureAssessment.state, 'CLOSED_CURRENT_CONTRACTUAL_SCOPE');
assert.equal(closure.recordedAtLocal, '2026-11-17T15:38:19-05:00');
const patchNames = ['R05-integracion-v2.patch', 'R05-delta-v2-r05-importadores-consulta.patch'];
const patches = [];
const paths = new Set();
for (const name of patchNames) {
  const bytes = await readFile(resolve(legacy, 'docs/evidence/r05-20261112', name));
  const files = [...bytes.toString('utf8').matchAll(/^\+\+\+ b\/(.+)\r?$/gm)].map(match => match[1].trim());
  assert(files.length, `No paths extracted: ${name}`);
  for (const file of files) { assert(!file.includes('..') && !file.includes('\\') && !file.startsWith('/')); paths.add(file); }
  patches.push({ name, sha256: sha(bytes), pathCount: files.length });
}
assert.equal(patches[1].sha256, 'a6aa8c2d1b451c41bd4f6dcd94a16a916044936688c1e6b68f226f5a43755373', 'Legacy cumulative patch differs from its documented cut');
const angular = JSON.parse(await readFile(resolve(current, 'angular.json'), 'utf8'));
const replacementEntries = Object.values(angular.projects).flatMap(project => (project.architect ?? project.targets)?.build?.configurations?.production?.fileReplacements ?? []);
const replacements = new Map(replacementEntries.map(entry => [entry.replace, entry.with]));
const rows = [];
for (const path of [...paths].sort()) {
  const [oldBytes, currentBytes] = await Promise.all([read(resolve(legacy, path)), read(resolve(current, path))]);
  const effectivePath = replacements.get(path) ?? path;
  const effectiveBytes = effectivePath === path ? currentBytes : await read(resolve(current, effectivePath));
  rows.push({ path, legacySha256: oldBytes && sha(oldBytes), currentSha256: currentBytes && sha(currentBytes),
    relation: oldBytes === null ? 'MISSING_LEGACY' : currentBytes === null ? 'MISSING_CURRENT' : normalized(oldBytes) === normalized(currentBytes) ? 'SAME_CONTENT' : 'DIVERGED',
    productionPath: effectivePath, productionSha256: effectiveBytes && sha(effectiveBytes),
    productionMatchesLegacy: oldBytes !== null && effectiveBytes !== null && normalized(oldBytes) === normalized(effectiveBytes) });
}
const report = { schemaVersion: 1, generatedAt: new Date().toISOString(), current, legacy,
  closure: { path: resolve(closureArg), sha256: sha(closureBytes), recordedAt: closure.recordedAt, publication: closure.publication },
  method: 'Compare only paths in the two archived patches against their final legacy source and current integrated source; normalize CRLF only for content equality. This is not patch application, a whole-tree fingerprint, or live deployment verification.',
  patches, totals: { paths: rows.length, sameContent: rows.filter(row => row.relation === 'SAME_CONTENT').length,
    diverged: rows.filter(row => row.relation === 'DIVERGED').length, missing: rows.filter(row => row.relation.startsWith('MISSING')).length,
    productionReplacements: rows.filter(row => row.productionPath !== row.path).length },
  rows, effects: { sourceWrites: 0, testsRepeated: 0, firebaseAccess: false, deployment: false, port4225Accessed: false } };
const output = resolve(outputArg);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ output, patches, totals: report.totals,
  diverged: rows.filter(row => row.relation !== 'SAME_CONTENT').map(row => row.path),
  replacements: rows.filter(row => row.productionPath !== row.path).map(row => ({ path: row.path, productionPath: row.productionPath })) }, null, 2));
