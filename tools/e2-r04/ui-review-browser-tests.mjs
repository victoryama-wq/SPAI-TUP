import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { config, root } from '../local/config.mjs';

assert.equal(process.env.SPAI_LOCAL_TEST_SLOT, 'r04-ui-review');
assert.equal(process.env.SPAI_LOCAL_SYNTHETIC, 'true');
assert.equal(config.firestore, 28080);
const folder = resolve(root, '.local/r04-ui-review');
const runtime = JSON.parse(readFileSync(resolve(folder, 'runtime.json'), 'utf8'));
const origin = 'http://127.0.0.1:4220', hub = 'http://127.0.0.1:' + config.hub;
const get = (base, path) => fetch(base + path, { signal: AbortSignal.timeout(10000) }).then(r => {
  assert.ok(r.ok, path + ': HTTP ' + r.status);
  return r.json();
});
assert.equal(runtime.synthetic, true);
assert.equal(runtime.firestore, config.firestore);
assert.equal((await get(hub, '/')).pid, runtime.pid);
assert.equal((await get(hub, '/emulators')).firestore.port, config.firestore);
const version = await get(origin, '/demo-version.json');
assert.equal(version.scenario, 'r04-ui-review');
assert.equal(version.sha, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim());

const checks = resolve(folder, 'checks');
mkdirSync(checks, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const desktop = { width: 1500, height: 920 }, short = { width: 390, height: 380 };
const context = await browser.newContext({ viewport: desktop });
const writes = [];
const readFunctions = new Set(['cycleContext', 'securityDirectory', 'r03Result', 'r04Result', 'r04Requests', 'r04RecoveryList', 'r04RecoveryDetail', 'r04ExportCheck']);
try {
  await context.route('**/*', route => {
    const u = new URL(route.request().url()), port = Number(u.port);
    if (u.hostname !== '127.0.0.1' || ![4220, config.auth, config.firestore, config.functions, config.storage].includes(port)) return route.abort();
    if ((port === config.functions && !readFunctions.has(u.pathname.split('/').at(-1))) ||
        (port === config.firestore && /(?:[/:])(?:Write|Commit|BatchWrite)(?:\/|$)/i.test(u.pathname))) {
      writes.push(u.pathname);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const check = expect.configure({ timeout: 12000 });
  async function checkDialog(dialog, bodySelector) {
    await page.setViewportSize(short);
    const metrics = () => dialog.evaluate((d, selector) => {
      const top = d.querySelector('.modal-header'), bottom = d.querySelector('.modal-actions');
      const body = d.querySelector(selector), bounds = d.getBoundingClientRect();
      const hit = el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      };
      return { native: d.matches(':modal'), fits: bounds.top >= 0 && bounds.bottom <= innerHeight && bounds.left >= 0 && bounds.right <= innerWidth,
        title: hit(top.querySelector('h3')), close: hit(top.querySelector('.close-action')),
        footer: bottom.getBoundingClientRect().bottom, header: top.getBoundingClientRect().top,
        scrolls: body.scrollHeight > body.clientHeight };
    }, bodySelector);
    const before = await metrics();
    assert.ok(before.native && before.fits && before.title && before.close && before.scrolls, JSON.stringify(before));
    await dialog.locator(bodySelector).evaluate(body => { body.scrollTop = body.scrollHeight; });
    assert.deepEqual(await metrics(), before);
    await page.setViewportSize(desktop);
  }
  await page.goto(origin);
  await page.getByLabel('Cuenta ficticia del emulador').selectOption('demo.sistemas@tecplayacar.edu.mx');
  await page.getByRole('button', { name: 'Ingresar a DEMO' }).click();
  await check(page.locator('nav')).toBeVisible({ timeout: 45000 });
  await page.goto(origin + '/moodle?tab=lotes');
  const id = 'r04-ui-pendientes', row = page.getByRole('row').filter({ hasText: id });
  const state = row.locator('td[data-label="Estado"]');
  await check(state.getByText('Cargado', { exact: true })).toBeVisible();
  await check(state.getByRole('combobox')).toHaveCount(0);
  await row.screenshot({ path: resolve(checks, '01-lote.png') });

  const update = state.getByRole('button', { name: 'Confirmar actualización', exact: true });
  if (await update.isVisible()) {
    await update.click();
    const updateDialog = page.getByRole('dialog', { name: 'Confirmar actualización Moodle' });
    await check(updateDialog).toContainText(/Registrarás que actualizaste Moodle|Esta acción no atiende el cambio de ID/);
    await checkDialog(updateDialog, '.r04-restoration-body');
    await updateDialog.screenshot({ path: resolve(checks, '02-actualizacion.png') });
    await page.keyboard.press('Escape');
    await check(update).toBeFocused();
  }

  const details = page.getByRole('dialog', { name: 'Cambios pendientes', exact: true });
  const viewRequest = details.getByRole('listitem').filter({ hasText: 'ID Moodle por actualizar' }).getByRole('button', { name: 'Ver solicitud', exact: true });
  let requestCase;
  for (const candidate of [id, 'r04-ui-restauracion']) {
    const changes = page.getByRole('row').filter({ hasText: candidate }).getByRole('button', { name: 'Cambios pendientes', exact: true });
    if (!await changes.isVisible()) continue;
    await changes.click();
    if (await viewRequest.isVisible()) { requestCase = candidate; break; }
    await details.getByRole('button', { name: 'Cerrar', exact: true }).click();
  }
  assert.ok(requestCase, 'No queda un folio de ID pendiente en la demo; no se recargan sus datos.');
  await check(viewRequest).toHaveAttribute('aria-haspopup', 'dialog');
  await check(details.getByRole('button', { name: 'Ver solicitud', exact: true })).toHaveCount(1);
  await details.screenshot({ path: resolve(checks, '03-pendientes.png') });
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
  await viewRequest.click();
  const attention = page.getByRole('dialog', { name: 'Atender solicitud de ID' });
  const save = attention.getByRole('button', { name: 'Guardar respuesta' });
  await check(attention).toContainText('Folio: id-' + requestCase);
  await check(attention).toContainText('anterior-' + requestCase);
  await check(attention.getByText('Pendiente', { exact: true })).toBeVisible();
  await check(page).toHaveURL(origin + '/moodle?tab=lotes');
  await checkDialog(attention, '.id-attention-body');
  await attention.screenshot({ path: resolve(checks, '04-atender-id.png') });
  await check(save).toBeDisabled();
  const reason = attention.getByLabel('Motivo obligatorio', { exact: true });
  await reason.fill('Declaración ficticia, sin confirmar.');
  await check(save).toBeDisabled();
  const checkbox = attention.getByRole('checkbox');
  await checkbox.check();
  await check(save).toBeEnabled();
  await reason.fill(' abc ');
  await check(save).toBeDisabled();
  await attention.getByRole('button', { name: 'Cancelar' }).click();
  await check(attention).toBeHidden();
  await check(viewRequest).toBeFocused();
  assert.equal(navigations, 0);
  assert.deepEqual(writes, []);
  const result = { sha: version.sha, compilation: version.compilation, result: 'PASS', scenario: version.scenario, writes: 0, navigations, requestCase };
  writeFileSync(resolve(checks, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await context.close();
  await browser.close();
}
