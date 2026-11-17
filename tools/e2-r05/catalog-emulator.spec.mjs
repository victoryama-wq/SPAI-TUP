import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { withFirestoreLab } from '../e2-r04/c05-plan/firestore-lab.mjs';
import { classify } from '../e2-r02/rules-diagnostic/classifier.mjs';

const root = resolve(import.meta.dirname, '../..');
const deps = createRequire(resolve(root, '../SPAI-TUP-R04-RAT04-03-INTEGRACION/package.json'));
const admin = createRequire(resolve(root, '../SPAI-TUP-R04-RAT04-03-INTEGRACION/functions/package.json'))('firebase-admin');
const { AuthEmulator } = deps('firebase-tools/lib/emulator/auth');
const { createTemplateCatalogService } = createRequire(import.meta.url)('../../functions/r05/template-catalog.js');
const { createCatalogOperations } = createRequire(import.meta.url)('../../functions/cycles/catalog-operations.js');
const base = resolve(root, '.local/r05-emulator');
await mkdir(base, { recursive: true });
const folder = await mkdtemp(join(base, 'run-'));
const results = [];
const check = async (id, fn) => {
  try { await fn(); results.push({ id, status: 'PASS' }); }
  catch (error) { results.push({ id, status: 'FAIL', error: error.stack }); throw error; }
};
let auth, app;
try {
  await withFirestoreLab(folder, async lab => {
    const project = 'demo-spai-r04-c05-plan-source';
    const server = createServer();
    await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
    const authPort = server.address().port;
    await new Promise(ok => server.close(ok));
    auth = new AuthEmulator({ host: '127.0.0.1', port: authPort, projectId: project, singleProjectMode: 'Error' });
    await auth.start();
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:' + lab.ports.origin;
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:' + authPort;
    app = admin.initializeApp({ projectId: project }, 'r05-isolated-' + Date.now());
    const db = app.firestore();
    const profile = { authUid: 'sistemas', status: 'Activo', permissionSchemaVersion: 2, baseRole: 'ADMIN_GENERAL', name: 'Sistemas ficticio' };
    await app.auth().createUser({ uid: 'sistemas', email: 'sistemas@fixture.invalid', password: 'Fixture-only-2026!' });
    await db.doc('usuarios/sistemas').set(profile);
    await db.doc('usuarios/consulta').set({ authUid: 'consulta', status: 'Activo', permissionSchemaVersion: 2, baseRole: 'CUSTOM', permissions: { moodle: 'VIEW' }, scope: {} });
    await db.doc('r04_control/release-policy').set({ schemaVersion: 1, state: 'READY', protectedCatalogs: true });
    await db.doc('programas/MAH').set({ code: 'MAH', status: 'Activo' });
    await db.doc('nomenclaturas_programas/smh').set({ abbreviation: 'SMH', programCode: 'MAH', status: 'ACTIVA' });
    await db.doc('moodle_plantillas/legacy').set({ name: 'Legado', templateCourse: 'LEGADO', modality: 'Demo', programCode: '', status: 'Activo' });
    const execute = createTemplateCatalogService(db);
    const actor = { uid: 'sistemas' };
    const row = { templateCourse: 'MAH_1', name: 'Salud', modality: 'Por programa', programCode: 'MAH', status: 'Activo' };
    const login = await fetch(`http://127.0.0.1:${authPort}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture-only`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'sistemas@fixture.invalid', password: 'Fixture-only-2026!', returnSecureToken: true }),
    }).then(r => r.json());
    assert(login.idToken, 'No se obtuvo token ficticio.');
    const origin = `http://127.0.0.1:${lab.ports.origin}`;
    const url = origin + '/v1/projects/' + project + '/databases/(default)/documents/';
    const coverageUrl = origin + '/emulator/v1/projects/' + project + ':ruleCoverage';
    const policy = await readFile(resolve(root, 'firestore.rules'), 'utf8');
    async function request(path, method = 'GET', body) {
      const installed = await fetch(origin + '/emulator/v1/projects/' + project + ':securityRules', { method: 'PUT',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: policy }] } }) });
      assert.equal(installed.status, 200, 'No se pudo aislar la traza de Rules.');
      const response = await fetch(url + path, { method, headers: { authorization: 'Bearer ' + login.idToken, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      return { response: { status: response.status, body: await response.json() }, coverage: await fetch(coverageUrl).then(r => r.json()) };
    }
    let positive;
    await check('RULES-LEGACY-POSITIVE', async () => {
      const evidence = await request('moodle_plantillas/legacy');
      positive = classify({ ...evidence, expected: 'allow', operation: 'get' });
      assert.equal(positive.status, 'PASS', JSON.stringify(positive));
    });
    await check('PERMISSION-NON-SYSTEMS', async () => {
      await assert.rejects(execute({ uid: 'consulta' }, { action: 'prepare', operationId: 'deny', rows: [row] }), e => e.code === 'permission-denied');
    });
    await check('INVALID-DUPLICATE', async () => {
      const invalid = await execute(actor, { action: 'prepare', operationId: 'invalid', rows: [row, row] });
      assert.equal(invalid.state, 'RECHAZADO'); assert.equal(invalid.errorCount, 2);
      assert.equal((await db.collection('moodle_catalogos_plantillas').doc(invalid.lotId).collection('filas').get()).size, 0);
      await assert.rejects(execute(actor, { action: 'verify', operationId: 'invalid-verify', lotId: invalid.lotId }), e => e.code === 'failed-precondition');
    });
    await check('ALIAS-PROGRAM-CHANGED-CONFLICT', async () => {
      const alias = await execute(actor, { action: 'prepare', operationId: 'alias-prepare', rows: [{ ...row, programCode: 'SMH' }] });
      assert.equal(alias.state, 'PREPARADO');
      await execute(actor, { action: 'verify', operationId: 'alias-verify', lotId: alias.lotId });
      await db.doc('nomenclaturas_programas/smh').update({ status: 'INACTIVA' });
      await assert.rejects(execute(actor, { action: 'activate', operationId: 'alias-activate', lotId: alias.lotId, expectedActiveVersionId: null }), e => e.code === 'aborted');
      await db.doc('nomenclaturas_programas/smh').update({ status: 'ACTIVA' });
    });
    const stale = await execute(actor, { action: 'prepare', operationId: 'stale-prepare', rows: [row] });
    await execute(actor, { action: 'verify', operationId: 'stale-verify', lotId: stale.lotId });
    await db.doc('moodle_plantillas/legacy').update({ name: 'Legado cambiado' });
    await check('LEGACY-CHANGED-CONFLICT', async () => {
      await assert.rejects(execute(actor, { action: 'activate', operationId: 'stale-activate', lotId: stale.lotId, expectedActiveVersionId: null }), e => e.code === 'aborted');
      assert.equal((await db.doc('configuracion/moodle_catalogo_plantillas').get()).exists, false);
    });
    const rows = Array.from({ length: 342 }, (_, index) => ({ ...row, rowNumber: index + 2, templateCourse: 'MAH_' + index }));
    await check('INTERRUPTED-CHUNK-RESUMES', async () => {
      let interruptedId;
      const interrupted = createTemplateCatalogService(db, { beforeStageChunk: async ({ lotId, start }) => {
        interruptedId = lotId;
        if (start === 150) throw new Error('fixture-interruption');
      } });
      await assert.rejects(interrupted(actor, { action: 'prepare', operationId: 'resume-342', rows }), /fixture-interruption/);
      assert.equal((await db.doc(`moodle_catalogos_plantillas/${interruptedId}`).get()).data().stagedCount, 150);
      await assert.rejects(execute(actor, { action: 'verify', operationId: 'verify-incomplete', lotId: interruptedId }), e => e.code === 'failed-precondition');
      const resumed = await execute(actor, { action: 'prepare', operationId: 'resume-342', rows });
      assert.equal(resumed.lotId, interruptedId);
      assert.equal((await db.doc(`moodle_catalogos_plantillas/${interruptedId}`).get()).data().stagedCount, 342);
      const item = db.doc(`moodle_catalogos_plantillas/${interruptedId}/filas/${interruptedId}-00001`);
      const saved = (await item.get()).data();
      await item.delete();
      await assert.rejects(execute(actor, { action: 'verify', operationId: 'verify-missing', lotId: interruptedId }), e => e.code === 'failed-precondition');
      await item.create(saved);
      await execute(actor, { action: 'verify', operationId: 'verify-resumed', lotId: interruptedId });
      await item.delete();
      await assert.rejects(execute(actor, { action: 'activate', operationId: 'activate-missing', lotId: interruptedId, expectedActiveVersionId: null }), e => e.code === 'failed-precondition');
      assert.equal((await db.doc('configuracion/moodle_catalogo_plantillas').get()).exists, false);
      await item.create(saved);
    });
    let prepared;
    await check('PREPARE-342-ISOLATED', async () => {
      prepared = await execute(actor, { action: 'prepare', operationId: 'prepare-342', rows });
      assert.equal(prepared.rowCount, 342); assert.equal(prepared.state, 'PREPARADO');
      assert.equal((await db.collection('moodle_plantillas').get()).size, 1);
      assert.equal((await db.collection(`moodle_catalogos_plantillas/${prepared.lotId}/filas`).get()).size, 342);
      const denied = await request(`moodle_catalogos_plantillas/${prepared.lotId}/filas/${prepared.lotId}-00001`);
      const classification = classify({ ...denied, expected: 'deny', operation: 'get', positive });
      assert.equal(classification.status, 'PASS', JSON.stringify(classification));
    });
    await execute(actor, { action: 'verify', operationId: 'verify-342', lotId: prepared.lotId });
    const competing = await execute(actor, { action: 'prepare', operationId: 'prepare-other', rows: [{ ...row, templateCourse: 'OTRO' }] });
    await execute(actor, { action: 'verify', operationId: 'verify-other', lotId: competing.lotId });
    let active;
    await check('CONCURRENT-ACTIVATIONS', async () => {
      const attempts = await Promise.allSettled([prepared, competing].map((lot, index) => execute(actor, {
        action: 'activate', operationId: 'activate-' + index, lotId: lot.lotId, expectedActiveVersionId: null,
      })));
      assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1);
      assert.equal(attempts.filter(x => x.status === 'rejected' && x.reason.code === 'aborted').length, 1);
      active = (await db.doc('configuracion/moodle_catalogo_plantillas').get()).data().catalogoActivoVersionId;
      assert([prepared.lotId, competing.lotId].includes(active));
    });
    await check('RULES-ACTIVE-ROW-POSITIVE', async () => {
      const evidence = await request(`moodle_catalogos_plantillas/${active}/filas/${active}-00001`);
      const allow = classify({ ...evidence, expected: 'allow', operation: 'get' });
      assert.equal(allow.status, 'PASS', JSON.stringify(allow));
    });
    await check('RULES-INACTIVE-ROW-DENIED', async () => {
      const denied = await request(`moodle_catalogos_plantillas/${stale.lotId}/filas/${stale.lotId}-00001`);
      const classification = classify({ ...denied, expected: 'deny', operation: 'get', positive });
      assert.equal(classification.status, 'PASS', JSON.stringify(classification));
    });
    await check('RULES-DIRECT-POINTER-DENIED', async () => {
      const denied = await request('configuracion/moodle_catalogo_plantillas', 'PATCH', { fields: { catalogoActivoVersionId: { stringValue: 'forged' } } });
      const classification = classify({ ...denied, expected: 'deny', operation: 'update', positive });
      assert.equal(classification.status, 'PASS', JSON.stringify(classification));
      assert.equal((await db.doc('configuracion/moodle_catalogo_plantillas').get()).data().catalogoActivoVersionId, active);
    });
    await check('ACTIVATE-342-COMPLETE', async () => {
      if (active !== prepared.lotId) {
        const finalLot = await execute(actor, { action: 'prepare', operationId: 'prepare-342-final', rows });
        await execute(actor, { action: 'verify', operationId: 'verify-342-final', lotId: finalLot.lotId });
        await execute(actor, { action: 'activate', operationId: 'activate-342-final', lotId: finalLot.lotId, expectedActiveVersionId: active });
        active = finalLot.lotId;
      }
      const snapshot = await db.collection(`moodle_catalogos_plantillas/${active}/filas`).get();
      assert.equal(snapshot.size, 342);
      let token, count = 0;
      do {
        const read = await request(`moodle_catalogos_plantillas/${active}/filas?pageSize=150${token ? '&pageToken=' + encodeURIComponent(token) : ''}`);
        assert.equal(read.response.status, 200);
        count += read.response.body.documents?.length ?? 0;
        token = read.response.body.nextPageToken;
      } while (token);
      assert.equal(count, 342);
    });
    await db.doc('ciclo_control/operativo').set({ state: 'READY', status: 'Captura', code: '27-1', cycleId: 'cycle-fixture' });
    await db.doc('grupos/27_1_MAH_01_A').set({ fullGroup: '27-1 MAH 01 A', cycleCode: '27-1', programAbbreviation: 'MAH', updatedAt: 'fixture-v1' });
    const catalogCommand = createCatalogOperations(db);
    const deletion = { action: 'delete', kind: 'grupos', operationId: 'delete-fixture-group', items: [{ id: '27_1_MAH_01_A', updatedAt: 'fixture-v1' }] };
    await check('C07-UNKNOWN-TEMPLATE-BLOCKS', async () => {
      await db.doc(`moodle_catalogos_plantillas/${active}/filas/${active}-00001`).update({ unclassifiedReference: 'unknown' });
      await assert.rejects(catalogCommand(actor, deletion), e => e.code === 'failed-precondition');
      assert.equal((await db.doc('grupos/27_1_MAH_01_A').get()).exists, true);
      await db.doc(`moodle_catalogos_plantillas/${active}/filas/${active}-00001`).update({ unclassifiedReference: admin.firestore.FieldValue.delete() });
    });
    await check('C07-UNKNOWN-DESCENDANT-BLOCKS', async () => {
      const extra = db.doc(`moodle_catalogos_plantillas/${active}/filas/${active}-00001/extra/fixture`);
      await extra.create({ value: 'unknown' });
      await assert.rejects(catalogCommand(actor, deletion), e => e.code === 'failed-precondition');
      assert.equal((await db.doc('grupos/27_1_MAH_01_A').get()).exists, true);
      await extra.delete();
    });
    await check('C07-SUBJECT-AUTOMATIC-REFERENCE-BLOCKS', async () => {
      const subject = db.doc('asignaturas/MAH101');
      await subject.create({ subjectId: 'MAH101', updatedAt: 'subject-v1' });
      await assert.rejects(catalogCommand(actor, { action: 'delete', kind: 'asignaturas', operationId: 'delete-subject-fixture', items: [{ id: 'MAH101', updatedAt: 'subject-v1' }] }), e => e.code === 'failed-precondition');
      assert.equal((await subject.get()).exists, true);
    });
    await check('C07-GROUP-UNREFERENCED-POSITIVE', async () => {
      const result = await catalogCommand(actor, deletion);
      assert.equal(result.state, 'CONFIRMED');
      assert.equal((await db.doc('grupos/27_1_MAH_01_A').get()).exists, false);
    });
  }, { realRules: true });
} finally {
  if (app) await app.delete();
  if (auth) await auth.stop();
  await writeFile(join(folder, 'results.json'), JSON.stringify({ isolated: true, demo4225Touched: false, results }, null, 2));
  console.log(JSON.stringify({ folder, results }));
}
