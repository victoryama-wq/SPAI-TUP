// Read-only compatibility/evidence audit. Does not import SPAI, start services,
// contact emulators, execute a functional suite, or modify the review demo.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const reference = resolve(root, '../SPAI-TUP-R04-RAT04-03-INTEGRACION');
const require = createRequire(join(root, 'package.json'));
const ts = require('typescript');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => readFile(path, 'utf8');
const json = async path => JSON.parse(await read(path));
const hashFile = async path => digest(await readFile(path));
const git = args => execFileSync('git', ['-C', reference, ...args], { encoding: 'utf8', windowsHide: true }).trim();
const base = git(['rev-parse', 'HEAD']);
const checks = [], provenance = [], comparisons = {};
async function check(id, action) {
  try { checks.push({ id, status: 'PASS_AUDIT', detail: await action() }); }
  catch (error) { checks.push({ id, status: 'FAIL_AUDIT', error: error.message }); }
}
async function evidence(parent, path) {
  const absolute = resolve(parent, path), bytes = await readFile(absolute);
  provenance.push({ path: absolute, sha256: digest(bytes), bytes: bytes.length, reused: true });
  return JSON.parse(bytes.toString('utf8'));
}
async function compareFiles(files) {
  const result = { unchanged: [], changed: [], missing: [] };
  for (const [path, expected] of Object.entries(files)) {
    try { const actual = await hashFile(join(root, path));
      (actual === expected ? result.unchanged : result.changed).push({ path, expected, actual });
    } catch (e) { if (e.code !== 'ENOENT') throw e; result.missing.push(path); }
  }
  return result;
}
function ast(text, filename) {
  const tree = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
  assert.equal(tree.parseDiagnostics.length, 0, `${filename}: parse diagnostics`);
  return tree;
}
function exportedCalls(tree) {
  const result = {};
  function walk(node) {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) && node.left.expression.getText(tree) === 'exports') {
      const name = node.left.name.text;
      assert.ok(!result[name], `Duplicate export ${name}`);
      result[name] = node.right.getText(tree);
    }
    ts.forEachChild(node, walk);
  }
  walk(tree); return result;
}
function declaredInitializer(tree, name) {
  let value;
  function walk(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name) value = node.initializer?.getText(tree);
    ts.forEachChild(node, walk);
  }
  walk(tree); assert.ok(value, `Missing declaration: ${name}`); return value;
}
async function watch() {
  const result = {};
  for (const path of ['.local/unified-working/current.json', '.local/unified-working/running.json']) {
    try { result[path] = await hashFile(join(reference, path)); }
    catch (e) { if (e.code !== 'ENOENT') throw e; result[path] = 'NOT_PRESENT'; }
  }
  return result;
}
const protectedBefore = await watch();
const statusBefore = digest(git(['status', '--porcelain']));
const visibleDir = 'docs/evidence/r04-visible-copy-20261111';
const bridgeDir = 'docs/evidence/r04-copy-bridge-20261111';
const visible = await evidence(root, `${visibleDir}/index.json`);
const evaluated = await evidence(root, `${visibleDir}/evaluated-files.json`);
const bridge = await evidence(root, `${bridgeDir}/index.json`);
const native = await evidence(reference, 'docs/evidence/r04-copy-native-20261111/directed-results.json');
const l03 = await evidence(reference, 'docs/evidence/r04-l03-20261111/results.json');
const l03ui = await evidence(reference, 'docs/evidence/r04-l03-ui-pendientes-20261111/recuperacion-final.json');
const nativeManifest = await evidence(reference, 'docs/evidence/r04-copy-native-20261111/manifest.json');

await check('L05-IDENTITY', async () => {
  assert.equal(base, visible.reference.head);
  assert.equal(digest(JSON.stringify(evaluated)), visible.candidate.fingerprint);
  comparisons.evaluated = await compareFiles(evaluated);
  assert.equal(comparisons.evaluated.missing.length, 0);
  assert.equal(comparisons.evaluated.changed.length, 0, 'Candidate changed after directed evidence');
  return { base, candidateFingerprint: visible.candidate.fingerprint, unchangedFiles: Object.keys(evaluated).length,
    notAGitWorktree: true, codeAttributedToBaseAlone: false };
});
await check('L05-EVIDENCE-INTEGRITY', async () => {
  let artifacts = 0;
  for (const [path, record] of Object.entries(visible.artifacts)) {
    assert.equal(await hashFile(join(root, visibleDir, path)), record.sha256, path); artifacts++;
  }
  for (const execution of bridge.executions) {
    assert.equal(await hashFile(join(root, bridgeDir, execution.file)), execution.sha256, execution.file); artifacts++;
  }
  assert.equal(visible.cases.length, 6);
  assert.ok(visible.cases.every(c => c.status === 'PASS_LOCAL'));
  for (const name of ['preflight-results.json', 'edge-results.json', 'process-restart-results.json'])
    await evidence(reference, `docs/evidence/r04-l03-20261111/${name}`);
  return { hashedArtifacts: artifacts, reusedCases: visible.cases.map(c => ({ id: c.id, status: c.status })),
    testsRerun: false, historicalFailedAttemptsRetained: true };
});
await check('L05-EXISTING-BUILD', async () => {
  const run = await evidence(root, `${visibleDir}/${visible.browser.mainRun}-results.json`);
  for (const [path, hash] of Object.entries(visible.browser.buildFiles))
    assert.equal(await hashFile(join(run.build, path)), hash, `Build changed: ${path}`);
  return { build: run.build, mainSha256: visible.browser.buildEntrySha256,
    files: Object.keys(visible.browser.buildFiles).length, rebuilt: false, servedTo4225: false };
});
await check('L05-CHANGE-BOUNDARY', async () => {
  comparisons.native = await compareFiles(Object.fromEntries(native.source.files.map(f => [f.path, f.sha256])));
  comparisons.l03 = await compareFiles(Object.fromEntries(l03.version.files.map(f => [f.path, f.sha256])));
  assert.equal(comparisons.native.missing.length, 0);
  const permitted = new Set([
    'firestore.rules', 'functions/cycles/catalog-operations.js', 'functions/index.js',
    'functions/r04/retired-cycle-artifact.js', 'functions/r04/retired-cycle-query.js', 'functions/r04/service.js',
    'src/app/app.component.ts', 'src/app/core/data/copy-control.service.ts', 'src/app/core/data/r04-recovery.service.ts',
    'src/app/features/audit/pages/assignment-recovery-page.component.css',
    'src/app/features/audit/pages/assignment-recovery-page.component.html',
    'src/app/features/audit/pages/assignment-recovery-page.component.ts',
    'src/app/features/audit/pages/copy-control.component.html', 'src/app/features/audit/pages/copy-control.component.ts',
  ]);
  for (const item of comparisons.native.changed) assert.ok(permitted.has(item.path), `Unmapped change: ${item.path}`);
  const core = native.source.files.filter(f => /^(functions\/(r03|security|user-deletion)\/|functions\/cycles\/(service|retirement-fence|dependencies)\.js|src\/app\/features\/(requests|assignments|teachers|users|cycles)\/)/.test(f.path));
  assert.ok(core.length > 15, 'Missing core scope');
  for (const file of core) assert.equal(await hashFile(join(root, file.path)), file.sha256, file.path);
  return { nativeSource: native.source.applicationFingerprint, unchanged: comparisons.native.unchanged.length,
    mappedChanged: comparisons.native.changed.map(f => f.path), coreFilesUnchanged: core.length,
    interpretation: 'Static reuse boundary, not a new functional PASS or production regression suite' };
});
await check('L05-CALLABLE-CONTRACT', async () => {
  const current = ast(await read(join(root, 'functions/index.js')), 'index.js');
  const prior = ast(await read(join(reference, 'functions/index.js')), 'prior-index.js');
  // The reference file itself must still be the source evaluated by the native suite.
  const originalIndex = native.source.files.find(f => f.path === 'functions/index.js');
  assert.equal(await hashFile(join(reference, originalIndex.path)), originalIndex.sha256);
  const currentCalls = exportedCalls(current), priorCalls = exportedCalls(prior);
  for (const [name, value] of Object.entries(priorCalls)) assert.equal(currentCalls[name], value, `Changed callable ${name}`);
  assert.deepEqual(Object.keys(currentCalls).filter(k => !priorCalls[k]), ['r04RecoveryAccess']);
  assert.equal(currentCalls.r04RecoveryAccess, 'securedCall(request => r04Service.recoveryAccess(request.auth, request.data))');
  assert.equal(declaredInitializer(current, 'securedCall'), declaredInitializer(prior, 'securedCall'));
  return { existingExportsUnchanged: Object.keys(priorCalls).length, added: 'r04RecoveryAccess',
    authenticatedWrapperUnchanged: true, coverage: 'L04-VIS-06 positive and negative server checks; static wiring inspected here' };
});
await check('L05-OPERATOR-REUSE', async () => {
  const items = Object.entries(evaluated).filter(([p]) => p.startsWith('tools/e2-r04/c05-plan/'));
  assert.ok(items.length > 5);
  const unchanged = [], changed = [];
  for (const [path, hash] of items) {
    let old; try { old = await hashFile(join(reference, path)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    (old === hash ? unchanged : changed).push(path);
  }
  const allowed = ['tools/e2-r04/c05-plan/inventory.mjs'];
  for (const path of changed) assert.ok(allowed.includes(path), `Unmapped C05 change: ${path}`);
  // authorize() lives in service.mjs and calls actorFrom() in c05-plan/plan.mjs;
  // there is no separate c05-operator/security.mjs in this application.
  for (const path of ['tools/e2-r04/c05-operator/service.mjs', 'tools/e2-r04/c05-operator/http.mjs', 'tools/e2-r04/c05-plan/plan.mjs'])
    assert.equal(await hashFile(join(root, path)), await hashFile(join(reference, path)), path);
  return { unchangedPlanFiles: unchanged.length, changed, coveredBy: ['COPY-20', 'COPY-21', 'COPY-22'],
    operatorServiceUnchanged: true, limitation: 'Reuse requires same local configuration and blocked unknown schemas; deployed writers not tested' };
});
await check('L05-TEACHER-EXCLUSIONS', async () => {
  const text = await read(join(root, 'functions/cycles/catalog-operations.js'));
  ast(text, 'catalog-operations.js');
  const logicalBranch = "if(kind==='docentes')tx.update(snaps[0].ref,{deletedAt:at,deletedBy:actorId,updatedAt:at,updatedBy:actorId});";
  assert.ok(text.includes(logicalBranch), 'Expected logical-delete branch absent; inspect explicitly');
  assert.ok(text.includes('createdByPrograms'), 'Origin preservation contract missing');
  const prior = await read(join(reference, 'functions/cycles/catalog-operations.js'));
  const lines = value => value.split(/\r?\n/).filter(line => /deletedAt|createdByPrograms|assignCoordinators/.test(line));
  assert.deepEqual(lines(text), lines(prior), 'Teacher contract changed');
  return { selectedProtectedPath: 'c05CatalogOperation', preserved: ['logical teacher deletion', 'createdByPrograms origin'],
    priorRegression: 'AUD/DOC, 8994a48ac9f6e801e6acfd46ca79371785a62c87', type: 'static preservation, not full R06 validation' };
});
await check('L05-NO-PROMOTION', async () => {
  const current = await read(join(root, 'src/environments/environment.unified.ts'));
  const prod = await read(join(root, 'src/environments/environment.prod.ts'));
  assert.ok(current.includes("window.location.port !== '4225'"));
  assert.ok(current.includes("projectId:'demo-spai-tup'"));
  assert.ok(!prod.includes('retirementOperatorLocal: true'));
  const bridgeText = await read(join(root, 'tools/e2-r04/copy-coordination/persistent-bridge.mjs'));
  assert.ok(bridgeText.includes('coordinator'), 'Missing coordinated bridge');
  assert.deepEqual(await watch(), protectedBefore);
  assert.equal(digest(git(['status', '--porcelain'])), statusBefore);
  return { demoPointersUnchanged: protectedBefore, gitStatusUnchanged: true,
    noApplicationImport: true, noNetwork: true, noServicesStarted: true, noRealDeletion: true,
    realProviderSafetyNotInferredFromStaticCheck: true };
});

const record = { recordedAt: new Date().toISOString(), timezone: 'America/Cancun', executor: 'Codex',
  kind: 'STATIC_COMPATIBILITY_AND_REUSED_EVIDENCE_AUDIT', humanAcceptance: false,
  reference: { path: reference, branch: git(['branch', '--show-current']), base, dirty: true },
  candidate: { path: root, fingerprint: visible.candidate.fingerprint, versionScope: `${visibleDir}/evaluated-files.json`,
    newCommit: false, applicationModifiedByAudit: false, auditToolSha256: await hashFile(fileURLToPath(import.meta.url)) },
  checks, comparisons, provenance, reusedSummaries: {
    l03: l03.results.map(c => ({ id: c.id ?? c.name, status: c.status })),
    l03Ui: (l03ui.results ?? []).map(c => ({ id: c.id, status: c.status })),
    nativeCompilation: nativeManifest.compilation, bridgeCases: bridge.cases, visibleCases: visible.cases,
  }, limits: ['Not a new end-to-end or functional test run', 'No approval or publication of R04',
    'Historical evidence keeps its original SHA, executor and scope', '4225 not contacted or replaced',
    'H01, two BFCache subcases, operational deletion, custody and infrastructure remain separate'] };
const stamp = record.recordedAt.replace(/[:.]/g, '-');
const out = resolve(root, 'docs/evidence/r04-l05-20261111', stamp);
await mkdir(out, { recursive: true });
await writeFile(join(out, 'audit.json'), JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output: relative(root, out), candidate: record.candidate.fingerprint,
  checks: checks.map(c => ({ id: c.id, status: c.status, error: c.error })),
  noFunctionalTestsRerun: true, no4225Contact: true }, null, 2));
process.exitCode = checks.some(c => c.status !== 'PASS_AUDIT') ? 1 : 0;
