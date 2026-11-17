import assert from 'node:assert/strict';
import { chromium, expect as assertion } from '@playwright/test';
import { config } from '../local/config.mjs';

if (process.env.SPAI_LOCAL_TEST_SLOT !== 'r04-revision' || config.firestore !== 24080) {
  throw new Error('Sólo demo local R04.');
}

const origin = 'http://127.0.0.1:4217';
const fixtureId = 'recovery-ui-mw5ohvy4-PARA-REVISION';
const expect = assertion.configure({ timeout: 20000 });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const localPorts = new Set(['4217', '24080', '25099', '21001', '25199']);

async function login(email, path, viewport = { width: 1600, height: 1050 }) {
  const context = await browser.newContext({ viewport });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' && localPorts.has(url.port) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByLabel('Cuenta ficticia del emulador').selectOption(email);
  await page.getByRole('button', { name: 'Ingresar a DEMO' }).click();
  await expect(page.locator('nav')).toBeVisible({ timeout: 60000 });
  await page.goto(origin + path);
  return page;
}

try {
  const system = await login('demo.sistemas@tecplayacar.edu.mx', '/bitacora');
  const summary = system.locator('.audit-overview');
  const recent = system.getByRole('heading', { name: 'Movimientos recientes', exact: true });
  const search = system.locator('input[name="searchTerm"]');
  const trash = system.getByRole('table', { name: 'Asignaciones eliminadas' });
  await expect(recent).toBeVisible();
  await expect(summary.locator('.audit-summary-grid article')).toHaveCount(4);
  const originalHeader = await summary.elementHandle();
  await search.fill('filtro de prueba de interfaz');
  await system.getByRole('link', { name: 'Recuperación privada', exact: true }).click();
  await expect(system).toHaveURL(origin + '/bitacora/recuperacion');
  const filter = system.getByRole('combobox', { name: 'MOSTRAR' });
  await expect(trash.getByText('Recuperable hasta', { exact: false }).first()).toBeVisible();
  await expect(trash.getByText(fixtureId, { exact: true })).toHaveCount(0);
  await filter.selectOption('RESTORED');
  const restored = trash.getByRole('row').filter({ hasText: fixtureId });
  await expect(restored.getByText('Restaurada', { exact: true })).toBeVisible();
  await expect(restored.getByText('Restaurada el', { exact: false })).toBeVisible();
  await expect(restored.getByText('Recuperable hasta', { exact: false })).toHaveCount(0);
  await expect(recent).toHaveCount(0);
  await expect(summary).toBeVisible();
  assert.ok(await originalHeader.evaluate(node => node === document.querySelector('.audit-overview')));
  assert.ok(await system.locator('#audit-content .recovery-shell').evaluate(node =>
    node.getBoundingClientRect().top >= document.querySelector('.audit-overview').getBoundingClientRect().bottom));
  await system.getByRole('link', { name: 'Movimientos recientes', exact: true }).click();
  await expect(recent).toBeVisible();
  await expect(search).toHaveValue('filtro de prueba de interfaz');
  await expect(trash).toHaveCount(0);
  await system.goBack();
  await expect(trash).toBeVisible();
  await expect(summary).toBeVisible();
  await system.setViewportSize({ width: 430, height: 932 });
  await system.reload();
  await expect(trash).toBeVisible();
  await expect(summary.locator('.audit-summary-grid article')).toHaveCount(4);
  assert.ok(await system.locator('#audit-content .recovery-shell').evaluate(node =>
    node.getBoundingClientRect().top >= document.querySelector('.audit-overview').getBoundingClientRect().bottom));
  console.log('PASS: panel persistente, papelera debajo, filtros, historial y enlace directo en móvil.');

  await system.goto(origin + '/asignaciones');
  await system.getByPlaceholder('ID Moodle, materia, docente, programa, grupo o estado').fill(fixtureId);
  const moodleId = system.locator('td[data-label="ID Moodle"] .moodle-id').filter({ hasText: fixtureId });
  for (const width of [1600, 1100, 430]) {
    await system.setViewportSize({ width, height: 1000 });
    await expect(moodleId).toBeVisible();
    assert.ok(await moodleId.evaluate(node => {
      const cell = node.closest('td').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].every(rect => rect.right <= cell.right + 1);
    }), 'El ID se sale de su celda a ' + width + ' px');
  }
  console.log('PASS: fechas según estado e ID largo íntegro dentro de su columna.');

  const auxiliary = await login('demo.recuperacion@tecplayacar.edu.mx', '/bitacora/recuperacion');
  await expect(auxiliary.getByRole('table', { name: 'Asignaciones eliminadas' })).toBeVisible();
  await expect(auxiliary.locator('.audit-overview')).toHaveCount(0);
  const coordination = await login('demo.coordinacion.a@tecplayacar.edu.mx', '/bitacora/recuperacion');
  await expect(coordination).not.toHaveURL(origin + '/bitacora/recuperacion');
  await expect(coordination.locator('spai-assignment-recovery')).toHaveCount(0);
  console.log('PASS: la papelera no amplía el acceso a Bitácora ni el acceso de Coordinación.');
} finally {
  await browser.close();
}
