import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { planError, root, withFirestoreLab, C05_FENCE } from './firestore-lab.mjs';
import { preparePlan } from './plan.mjs';
import { experimentalRetirement } from './retire.mjs';
import { input, principal, profile, row, scenario } from './fixtures.mjs';
import { fingerprint } from './wire.mjs';

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const parent = join(root, '.local', 'r04-c05-plan');
await mkdir(parent, { recursive: true });
const outputRoot = await mkdtemp(join(parent, 'retirement-'));
const cases = [];
let labError = null;
const run = async (id, test) => {
  try { cases.push({ id, result: 'PASS', observation: await test() }); }
  catch (e) { cases.push({ id, result: 'FAIL', code: e.code ?? null, observation: e.message, stack: e.stack }); }
  console.log(JSON.stringify(cases.at(-1)));
};
try {
  await withFirestoreLab(outputRoot, async lab => {
    async function seed(suffix) {
      const name = 'c05-retire-' + suffix;
      const origin = lab.retirementSource(name), target = lab.target(name).destination;
      await origin.fixtures.write(scenario(origin.read.namespace));
      const plan = (selector = input) => preparePlan({ source: origin.read, destination: target, principal,
        input: selector, outputRoot, gitSha: sha });
      const bundle = await plan();
      assert.equal(bundle.manifest.state, 'VERIFICADO_ENSAYO_LOCAL', JSON.stringify(bundle.manifest.blockers ?? bundle.manifest.failureDetail));
      return { origin, bundle, plan, executor: () => experimentalRetirement(origin.retirement, bundle) };
    }
    const absent = async (db, path) => assert.equal(await db.get(path), undefined, path);
    const receipts = async db => (await db.scan()).rows.filter(r => r.path.startsWith('r04_control/c05-laboratory-receipt-'));
    let baseline;
    await run('C05-RET-01', async () => {
      baseline = await seed('main');
      const { origin, executor } = baseline;
      await assert.rejects(executor().start({ uid: 'auxiliar-ficticio' }), { code: 'PERMISO_PLAN' });
      await assert.rejects(executor().start({ uid: 'coord-ficticio' }), { code: 'PERMISO_PLAN' });
      assert.equal((await origin.read.get(C05_FENCE)).fields.state.stringValue, 'OPEN');
      const [a, b] = await Promise.all([executor().start(principal), executor().start(principal)]);
      assert.equal(a.jobId, b.jobId);
      assert.equal(a.planSha, fingerprint(baseline.bundle.manifest));
      assert.equal(a.copySha, baseline.bundle.manifest.artifact.sha256);
      assert.equal(a.cursor, 0);
      return 'Dos inicios usan el mismo trabajo y las huellas originales; no concedió acceso por PURGE delegado.';
    });
    await run('C05-RET-02', async () => {
      const { origin, executor, plan } = baseline;
      const r = await executor().advance(principal, 0);
      for (const path of r.paths) await absent(origin.read, path);
      assert.equal((await executor().status(principal)).slotReleased, false);
      assert.ok(await origin.read.get('ciclos/z-anterior'));
      assert.ok(await origin.read.get('ciclos/a-ultimo'));
      await assert.rejects(origin.fixtures.write([row('grupos/tardio', { cycleCode: '26-3' })]), { code: 'ORIGEN_CERCADO' });
      await assert.rejects(origin.fixtures.write([row('ciclos/tercero', { code: '27-2' })]), { code: 'ORIGEN_CERCADO' });
      const replacement = await plan();
      assert.equal(replacement.manifest.failure, 'ORIGEN_CERCADO');
      assert.equal(replacement.manifest.artifact, undefined);
      assert.equal((await executor().status(principal)).cursor, 1);
      return 'Interrupción tras el primer lote: un ejecutor nuevo recuperó el cursor; sin nuevo respaldo ni plaza.';
    });
    await run('C05-RET-03', async () => {
      const { origin, executor } = baseline;
      await assert.rejects(executor().advance(principal, 1, { afterCommit: () => {
        throw planError('RESPUESTA_PERDIDA', 'Respuesta simulada perdida después del commit.');
      } }), { code: 'RESPUESTA_PERDIDA' });
      const before = await receipts(origin.read);
      const replay = await executor().advance(principal, 1);
      assert.equal(replay.replay, true);
      assert.equal(replay.cursor, 2);
      assert.deepEqual(await receipts(origin.read), before);
      await assert.rejects(executor().advance(principal, 100), { code: 'CURSOR_INVALIDO' });
      return 'Reintento recuperó el mismo recibo; no volvió a retirar ni a generar efectos.';
    });
    await run('C05-RET-04', async () => {
      const { origin, executor } = baseline;
      const cursor = (await executor().status(principal)).cursor;
      const before = (await receipts(origin.read)).length;
      const a = await Promise.all([executor().advance(principal, cursor), executor().advance(principal, cursor)]);
      assert.equal(a.filter(r => !r.replay).length, 1);
      assert.deepEqual(a[0].paths, a[1].paths);
      assert.equal((await receipts(origin.read)).length, before + 1);
      return 'Dos ejecutores compitieron por el mismo cursor: un commit y un recibo reutilizado.';
    });
    await run('C05-RET-05', async () => {
      const { origin, executor, bundle } = baseline;
      const before = await executor().status(principal);
      const saved = await receipts(origin.read);
      await assert.rejects(executor().advance(principal, before.cursor, { beforeCommit: () =>
        origin.fixtures.profiles([row('usuarios/' + principal.uid, { ...profile, status: 'Inactivo' })]),
      }), { code: 'PERMISO_PLAN' });
      await assert.rejects(executor().advance(principal, 0), { code: 'PERMISO_PLAN' });
      assert.deepEqual(await receipts(origin.read), saved);
      assert.equal((await origin.read.get(C05_FENCE)).fields.state.stringValue, 'LOCKED');
      const second = { uid: 'inactivo-ficticio' };
      await origin.fixtures.profiles([row('usuarios/' + second.uid, { ...profile, authUid: second.uid, name: 'Segundo Sistemas ficticio' })]);
      const recovered = await executor().status(second);
      assert.equal(recovered.cursor, before.cursor);
      assert.equal(recovered.jobId, before.jobId);
      assert.equal(recovered.actor.uid, principal.uid);
      assert.equal(recovered.copySha, bundle.manifest.artifact.sha256);
      return 'Revocación antes del commit abortó el lote y la lectura del recibo; otro Sistemas conserva el iniciador y el cursor.';
    });
    await run('C05-RET-06', async () => {
      const { origin, executor, bundle } = baseline;
      const second = { uid: 'inactivo-ficticio' };
      const before = await executor().status(second);
      const path = join(bundle.folder, 'copia.json'), original = await readFile(path);
      try {
        await writeFile(path, Buffer.concat([original, Buffer.from('\n')]));
        await assert.rejects(executor().advance(second, before.cursor), { code: 'COPIA_INVALIDA' });
      } finally { await writeFile(path, original); }
      const manifestPath = join(bundle.folder, 'manifiesto.json'), manifest = await readFile(manifestPath);
      try {
        const changed = JSON.parse(manifest); changed.planId = 'distinto';
        await writeFile(manifestPath, JSON.stringify(changed));
        await assert.rejects(executor().advance(second, before.cursor), { code: 'MANIFIESTO_INVALIDO' });
      } finally { await writeFile(manifestPath, manifest); }
      assert.equal((await executor().status(second)).cursor, before.cursor);
      assert.ok(await origin.read.get('ciclos/z-anterior'));
      return 'Copia alterada o manifiesto sustituido no permiten reanudar ni liberar el ciclo.';
    });
    await run('C05-RET-07', async () => {
      const { origin, executor, bundle } = baseline;
      const second = { uid: 'inactivo-ficticio' };
      let before = await executor().status(second);
      while (before.cursor < before.total) {
        await executor().advance(second, before.cursor);
        before = await executor().status(second);
      }
      assert.equal(before.slotReleased, false);
      assert.ok(await origin.read.get('ciclos/z-anterior'));
      const final = await executor().advance(second, before.cursor);
      assert.deepEqual(final.paths, ['ciclos/z-anterior']);
      const after = await executor().status(second);
      assert.equal(after.slotReleased, true);
      assert.equal(after.status, 'COMPLETADO');
      const journal = await receipts(origin.read);
      assert.equal(journal.length, after.total + 1);
      const removed = journal.flatMap(r => r.fields.paths.arrayValue.values.map(v => v.stringValue));
      assert.equal(new Set(removed).size, removed.length);
      assert.equal(after.removed, removed.length);
      for (const path of removed) await absent(origin.read, path);
      for (const e of bundle.manifest.entries.filter(e => e.exists && !removed.includes(e.path) &&
        e.path !== C05_FENCE && !e.path.startsWith('usuarios/'))) {
        assert.equal(fingerprint((await origin.read.get(e.path)).fields), e.fieldsSha256, e.path);
      }
      assert.ok(await origin.read.get('ciclos_retirados/code_26-3'));
      assert.ok(await origin.read.get('ciclos_retirados/id_z-anterior'));
      assert.equal((await executor().advance(second, before.cursor)).replay, true);
      assert.deepEqual(await receipts(origin.read), journal);
      return { removed: removed.length, receipts: journal.length, slotReleased: true, lastHistorical: '27-1',
        individualRecoveryPreserved: true, immutablePlan: after.planSha };
    });
    await run('C05-RET-08', async () => {
      const { origin, executor } = await seed('writer-race');
      await assert.rejects(executor().start(principal, { beforeCommit: () => origin.fixtures.write([
        row('ligas_meet/tardia', { assignmentId: 'base', cycle: '26-3' }),
      ]) }), { code: 'ORIGEN_CAMBIO' });
      assert.equal((await origin.read.get(C05_FENCE)).fields.state.stringValue, 'OPEN');
      assert.ok(await origin.read.get('ciclos/z-anterior'));
      assert.ok(await origin.read.get('ligas_meet/tardia'));
      assert.equal((await receipts(origin.read)).length, 0);
      return 'El escritor que ganó entre validación y commit cambió la cerca; se rechazó el plan obsoleto sin retiro.';
    });
  });
} catch (e) { labError = e.message; console.error(e); }
const passed = cases.filter(c => c.result === 'PASS').length;
const report = { sha, node: process.version, command: 'node tools/e2-r04/c05-plan/retirement-tests.mjs',
  scenario: 'SOLO_FIXTURES_C05', custody: 'SIMULADA_LOCAL', productionEnabled: false, demoWritten: false,
  passed, failed: cases.length - passed, labError, cases };
const output = join(outputRoot, 'retirement-results.json');
await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ sha, passed, failed: report.failed, output }));
process.exitCode = passed === 8 && !labError ? 0 : 1;
