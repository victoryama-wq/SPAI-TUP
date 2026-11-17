import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { delimiter, dirname, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { accounts, config, localEnvironment, password, root } from '../local/config.mjs';
import { fixtures } from '../local/fixtures.mjs';

const origin = 'http://127.0.0.1:4220';
const project = 'demo-spai-tup';
const folder = resolve(root, '.local/r04-restoration-workflow');
const bases = { auth: 9099, firestore: 8080, functions: 5001, storage: 9199, hub: 4400,
  ui: 4000, logging: 4500, eventarc: 9299, tasks: 9499, ws: 9150 };
const offsets = [31000, 32000, 33000];
const portSet = offset => Object.fromEntries(Object.entries(bases).map(([name, port]) => [name, port + offset]));
const checks = [];
assert.equal(process.env.SPAI_LOCAL_TEST_SLOT, 'r04-ui-review');
assert.equal(process.env.SPAI_LOCAL_TEST_ISOLATED, 'true');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC, 'true');
assert.equal(config.firestore, 28080);
const version = await fetch(origin + '/demo-version.json', { signal: AbortSignal.timeout(5000) }).then(r => r.json());
assert.equal(version.scenario, 'r04-ui-review');
assert.equal(version.sha, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim());

if (process.argv[2] === '--isolated') {
  const offset = Number(process.env.SPAI_RESTORATION_TEST_OFFSET);
  assert.ok(offsets.includes(offset));
  const ports = portSet(offset);
  for (const [service, env] of Object.entries({ auth: 'FIREBASE_AUTH_EMULATOR_HOST', firestore: 'FIRESTORE_EMULATOR_HOST', storage: 'FIREBASE_STORAGE_EMULATOR_HOST' })) {
    assert.equal(process.env[env], '127.0.0.1:' + ports[service]);
  }
  const emulators = await fetch('http://127.0.0.1:' + ports.hub + '/emulators', { signal: AbortSignal.timeout(5000) }).then(r => r.json());
  for (const service of ['auth', 'firestore', 'functions', 'storage']) {
    assert.equal(emulators[service]?.host, '127.0.0.1');
    assert.equal(emulators[service]?.port, ports[service]);
  }
  await runBrowserTests(ports);
} else {
  await startEmulators();
}

async function portIsFree(port) {
  const server = createServer();
  try { await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); }); }
  catch { return false; }
  await new Promise(ok => server.close(ok));
  return true;
}

async function startEmulators() {
  let ports, offset;
  for (const candidate of offsets) {
    const set = portSet(candidate);
    if ((await Promise.all(Object.values(set).map(portIsFree))).every(Boolean)) { ports = set; offset = candidate; break; }
  }
  assert.ok(ports, 'No hay puertos libres para el ensayo aislado; no se detendrá ningún otro servicio.');
  const cli = JSON.parse(readFileSync(resolve(root, 'firebase.local.json'), 'utf8'));
  for (const [key, port] of Object.entries(ports)) {
    if (key !== 'ws') cli.emulators[key] = { ...cli.emulators[key], host: '127.0.0.1', port };
  }
  cli.emulators.ui.enabled = false;
  cli.emulators.firestore.websocketPort = ports.ws;
  cli.firestore.rules = resolve(root, 'firestore.rules');
  cli.firestore.indexes = resolve(root, 'firestore.indexes.json');
  cli.storage.rules = resolve(root, 'storage.rules');
  cli.functions[0].source = '../../functions';
  const tmp = resolve(folder, 'tmp'), file = resolve(folder, 'firebase.json');
  mkdirSync(tmp, { recursive: true });
  writeFileSync(file, JSON.stringify(cli, null, 2));
  const jdk = resolve(root, '../SPAI-TUP-CONTINUIDAD/tools/runtime/jdk-21.0.13+9/bin');
  const cache = resolve(process.env.USERPROFILE, '.cache/firebase/emulators');
  assert.ok(existsSync(resolve(jdk, 'java.exe')), 'Se requiere el JDK local; no se descarga.');
  for (const name of ['cloud-firestore-emulator-v1.22.0.jar', 'cloud-storage-rules-runtime-v1.1.3.jar']) {
    assert.ok(existsSync(resolve(cache, name)), 'Se requiere el emulador local: ' + name);
  }
  const env = localEnvironment();
  const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
  Object.assign(env, {
    [pathKey]: [jdk, dirname(process.execPath), env[pathKey]].join(delimiter), CI: 'true',
    FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true', FIREBASE_EMULATORS_PATH: cache, TEMP: tmp, TMP: tmp,
    XDG_CONFIG_HOME: resolve(folder, 'cli-config'), APPDATA: resolve(folder, 'appdata'), CLOUDSDK_CONFIG: resolve(folder, 'gcloud'),
    JAVA_TOOL_OPTIONS: '"-Djdk.net.unixdomain.tmpdir=' + tmp + '"',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:' + ports.auth,
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:' + ports.firestore,
    FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:' + ports.storage,
    SPAI_RESTORATION_TEST_OFFSET: String(offset),
  });
  const child = spawn(process.execPath, [resolve(root, 'node_modules/firebase-tools/lib/bin/firebase.js'),
    'emulators:exec', '--project', project, '--config', file, '--only', 'auth,firestore,functions,storage',
    '--non-interactive', 'node ../../tools/e2-r04/restoration-workflow-browser-tests.mjs --isolated'],
  { cwd: folder, env, stdio: 'inherit', windowsHide: true });
  process.exitCode = await new Promise((ok, no) => { child.once('error', no); child.once('exit', code => ok(code ?? 1)); });
}

async function runBrowserTests(ports) {
  const require = createRequire(resolve(root, 'functions/package.json'));
  const app = require('firebase-admin').initializeApp({ projectId: project }, 'r04-restoration-workflow');
  const db = app.firestore(), sys = { uid: 'demo-sistemas' };
  const r03 = require('./r03/service').createR03Service(db);
  const { correction } = require('./r03/moodle-id');
  const get = async path => (await db.doc(path).get()).data();
  const rows = Object.fromEntries(['ambas', 'sola', 'carrera', 'solo-id', 'sin-recibo'].map(name => [name, 'r04-ensayo-' + name]));
  const assignment = name => get('asignaciones/' + rows[name]);
  const request = name => get('solicitudes_sistemas/id-' + rows[name]);
  let browser;
  try {
    assert.equal((await db.listCollections()).length, 0);
    assert.equal((await app.auth().listUsers(1)).users.length, 0);
    const seed = fixtures();
    const base = seed.find(x => x.path === 'asignaciones/demo-asignacion-a').data;
    const batch = db.batch(), now = new Date().toISOString();
    for (const record of seed.filter(x => !x.path.startsWith('asignaciones/') && !x.path.startsWith('solicitudes_sistemas/')
      && !['26-2', '26-3', '27-2'].some(code => x.path.includes(code) || x.data.cycle === code || x.data.cycleCode === code))) {
      batch.create(db.doc(record.path), record.data);
    }
    for (const [name, id] of Object.entries(rows)) {
      const { next, request: followUp } = correction({
        old: { ...base, moodleId: 'anterior-' + id, status: 'CARGADO_MOODLE', subjectName: 'ENSAYO · ' + id, revision: 2, versionConciliacionMoodle: 5 },
        targetId: id, newId: id, op: 'fixture-id-' + id, requestId: 'id-' + id, now,
        identity: { actorId: 'demo-coord-a', actorName: 'Coordinación A DEMO', actorRole: 'COORDINACION_ACADEMICA' },
        why: 'Corrección ficticia de ID',
      });
      batch.create(db.doc('asignaciones/' + id), {
        ...next, revision: 4, versionConciliacionMoodle: 7,
        camposPendientesMoodle: name === 'solo-id' ? ['moodleId'] : ['moodleId', 'studentEnrollments'],
        restoredAt: now, recoveryGeneration: 'fixture-' + id, moodleRetirement: { status: 'CONFIRMED', requiresReconciliation: true },
      });
      batch.create(db.doc('solicitudes_sistemas/id-' + id), followUp);
    }
    await batch.commit();
    for (const { uid, email, name } of accounts) await app.auth().createUser({ uid, email, displayName: name, password, emailVerified: true });
    await require('./cycles/service').createCycleService(db).inspect(sys);
    const before = Object.fromEntries(await Promise.all(Object.keys(rows).map(async name => [name, { row: await assignment(name), request: await request(name) }])));

    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext({ viewport: { width: 1500, height: 960 }, serviceWorkers: 'block' });
    const remap = new Map([[config.auth, ports.auth], [config.firestore, ports.firestore], [config.functions, ports.functions], [config.storage, ports.storage]]);
    const commands = [], seen = new Set();
    await context.route('**/*', async route => {
      const u = new URL(route.request().url()), port = Number(u.port), method = route.request().method();
      if (u.hostname !== '127.0.0.1') return route.abort();
      if (port === 4220) return ['GET', 'HEAD'].includes(method) ? route.continue() : route.abort();
      if (!remap.has(port)) return route.abort();
      u.port = String(remap.get(port));
      if (port === config.functions && method === 'POST' && /\/r0[34]Command$/.test(u.pathname)) {
        const call = route.request().postDataJSON()?.data;
        if (!call || !Object.values(rows).includes(call.targetId) ||
          !['r04.moodleRestoration.reconcile', 'moodle.confirm'].includes(call.action)) return route.abort();
        commands.push(call);
        if (call.action === 'moodle.confirm' && call.targetId === rows.carrera && !seen.has(call.targetId)) {
          seen.add(call.targetId);
          const row = await assignment('carrera');
          await r03.execute(sys, { action: 'enrollment.edit', operationId: randomUUID(),
            targetId: call.targetId, expectedRevision: row.revision, payload: { studentEnrollments: 'matricula-concurrente' } });
        }
        if (call.action === 'r04.moodleRestoration.reconcile' && call.targetId === rows['sin-recibo']) {
          const response = await route.fetch({ url: u.href });
          assert.equal((await response.json()).result?.state, 'CONFIRMED');
          return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' },
            json: { error: { status: 'UNAVAILABLE', message: 'Recibo no entregado en el ensayo.' } } });
        }
      }
      return route.continue({ url: u.href });
    });
    const page = await context.newPage();
    const check = expect.configure({ timeout: 12000 });
    await page.goto(origin);
    await page.getByLabel('Cuenta ficticia del emulador').selectOption('demo.sistemas@tecplayacar.edu.mx');
    await page.getByRole('button', { name: 'Ingresar a DEMO' }).click();
    await check(page.locator('nav')).toBeVisible({ timeout: 30000 });
    await page.goto(origin + '/moodle?tab=lotes');
    const row = name => page.getByRole('row').filter({ hasText: rows[name] });
    const dialog = page.getByRole('dialog', { name: 'Conciliación tras restaurar' });
    const available = dialog.getByRole('checkbox', { name: /^Confirmo que el curso/ });
    const both = dialog.getByRole('checkbox', { name: /^Confirmo también la actualización/ });
    const confirm = dialog.getByRole('button', { name: 'Registrar conciliación y actualización' });
    const reason = 'Confirmación local ficticia de curso y matrícula';
    const calls = name => commands.filter(x => x.targetId === rows[name]);
    const actions = name => calls(name).map(x => x.action);
    async function open(name, optional = true) {
      await row(name).getByRole('button', { name: 'Conciliar tras restaurar' }).click();
      await check(available).not.toBeChecked();
      if (optional) await check(both).not.toBeChecked(); else await check(both).toHaveCount(0);
      await dialog.getByLabel('Identificador o referencia del curso en Moodle').fill('curso-ficticio-' + name);
      await dialog.getByLabel('Motivo obligatorio', { exact: true }).fill(reason);
    }
    const pass = name => { checks.push({ name, result: 'PASS' }); console.log('PASS ' + name); };

    await open('ambas');
    await check(dialog.locator('#r04-update-details')).toContainText('Matrícula pendiente');
    await check(dialog.locator('#r04-update-details')).not.toContainText('ID');
    await both.check();
    await check(confirm).toBeDisabled();
    await available.check();
    await check(confirm).toBeEnabled();
    await dialog.screenshot({ path: resolve(folder, 'conciliacion-y-actualizacion.png') });
    await page.setViewportSize({ width: 390, height: 420 });
    assert.ok(await dialog.evaluate(d => {
      const { top, bottom, left, right } = d.getBoundingClientRect();
      const body = d.querySelector('.r04-restoration-body');
      return d.matches(':modal') && top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth && body.scrollHeight > body.clientHeight;
    }));
    await page.keyboard.press('Escape');
    await check(dialog).toBeHidden();
    await page.setViewportSize({ width: 1500, height: 960 });
    assert.deepEqual(await assignment('ambas'), before.ambas.row);
    assert.deepEqual(actions('ambas'), []);
    pass('Casillas sin preseleccionar, diseño en pantalla baja y cancelar sin escrituras');

    await open('ambas');
    const documentTimeOrigin = await page.evaluate(() => performance.timeOrigin);
    await available.check(); await both.check(); await confirm.click();
    await check(dialog).toBeHidden();
    await check(row('ambas')).toBeVisible();
    await check(row('ambas').getByRole('button', { name: 'Confirmar actualización' })).toHaveCount(0);
    const updated = await assignment('ambas');
    assert.equal(updated.moodleRetirement.requiresReconciliation, false);
    assert.equal(updated.status, 'CARGADO_MOODLE');
    assert.deepEqual(updated.camposPendientesMoodle, ['moodleId']);
    assert.deepEqual(await request('ambas'), before.ambas.request);
    assert.deepEqual(actions('ambas'), ['r04.moodleRestoration.reconcile', 'moodle.confirm']);
    const [first, second] = calls('ambas');
    assert.equal(first.reason, second.reason);
    assert.equal(second.expectedRevision, first.expectedRevision + 1);
    assert.equal(second.expectedMoodleVersion, before.ambas.row.versionConciliacionMoodle);
    await check(page).toHaveURL(origin + '/moodle?tab=lotes');
    assert.equal(await page.evaluate(() => performance.timeOrigin), documentTimeOrigin);
    const audits = await db.collection('bitacora').where('operationId', 'in', [first.operationId, second.operationId]).get();
    assert.equal(audits.size, 2);
    assert.ok(audits.docs.every(d => d.data().actorId === sys.uid && d.data().reason === reason));
    pass('Un guardado confirma conciliación y matrícula con dos recibos y conserva la solicitud de ID');

    for (const name of ['sola', 'solo-id']) {
      await open(name, name !== 'solo-id');
      await available.check();
      await dialog.getByRole('button', { name: 'Registrar declaración', exact: true }).click();
      await check(dialog).toBeHidden();
      const saved = await assignment(name);
      assert.equal(saved.moodleRetirement.requiresReconciliation, false);
      assert.deepEqual(saved.camposPendientesMoodle, before[name].row.camposPendientesMoodle);
      assert.deepEqual(await request(name), before[name].request);
      assert.deepEqual(actions(name), ['r04.moodleRestoration.reconcile']);
    }
    await check(row('sola').getByRole('button', { name: 'Confirmar actualización' })).toBeEnabled();
    pass('Sin marcar la opción o con sólo ID pendiente, se registra únicamente la conciliación');

    await open('carrera');
    await available.check(); await both.check(); await confirm.click();
    await check(dialog).toBeHidden();
    await check(page.getByText(/Conciliación registrada\. No se confirmó la actualización/)).toBeVisible();
    const raced = await assignment('carrera');
    assert.equal(raced.moodleRetirement.requiresReconciliation, false);
    assert.equal(raced.studentEnrollments, 'matricula-concurrente');
    assert.deepEqual(raced.camposPendientesMoodle, ['moodleId', 'studentEnrollments']);
    assert.deepEqual(await request('carrera'), before.carrera.request);
    assert.deepEqual(actions('carrera'), ['r04.moodleRestoration.reconcile', 'moodle.confirm']);
    pass('Una edición concurrente bloquea el segundo paso sin deshacer la conciliación');

    await open('sin-recibo');
    await available.check(); await both.check(); await confirm.click();
    await check(page.getByText(/No se envió la actualización\. Primero aclara/)).toBeVisible();
    await page.getByRole('button', { name: 'Consultar recibo', exact: true }).click();
    await check(page.getByText('Conciliación registrada en Bitácora → Moodle. Revisa si quedan cambios por confirmar.')).toBeVisible();
    await check(row('sin-recibo').getByRole('button', { name: 'Confirmar actualización' })).toBeEnabled();
    assert.deepEqual(actions('sin-recibo'), ['r04.moodleRestoration.reconcile']);
    assert.deepEqual((await assignment('sin-recibo')).camposPendientesMoodle, before['sin-recibo'].row.camposPendientesMoodle);
    pass('Sin recibo del primer paso no se envía la actualización, ni siquiera al consultar el resultado');
  } finally {
    if (browser) await browser.close();
    await app.delete();
    const report = { sha: version.sha, compilation: version.compilation, isolatedFirestore: ports.firestore,
      result: checks.length === 5 ? 'PASS' : 'FAIL', checks };
    writeFileSync(resolve(folder, 'result.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  }
}
