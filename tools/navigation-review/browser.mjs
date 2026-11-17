import { chromium, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const build = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3]);
await fs.mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: 'msedge', headless: true});
const context = await browser.newContext({viewport: {width: 1440, height: 1000}, serviceWorkers: 'block'});
const errors = [], blockedRequests = [], checks = [], layouts = [];
const origin = 'http://127.0.0.1:4225';
const types = {'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.json':'application/json'};
// Fulfill every app request from the isolated build. Never connect to 4225, Firebase or emulators.
await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!path.extname(relative)) relative = 'index.html';
  const file = path.resolve(build, relative);
  if (url.origin !== origin || !file.startsWith(build + path.sep) || route.request().method() !== 'GET') {
    blockedRequests.push(route.request().url()); return route.abort();
  }
  try { await route.fulfill({body: await fs.readFile(file), contentType: types[path.extname(file)] || 'application/octet-stream'}); }
  catch { blockedRequests.push(route.request().url()); await route.abort(); }
});
const page = await context.newPage();
page.on('pageerror', error => errors.push(String(error)));
const check = (label, fn) => fn().then(() => checks.push(label));
const profile = async name => {
  await page.evaluate(name => window.navigationReview.selectProfile(name), name);
  await page.waitForTimeout(80);
  await page.evaluate(() => window.navigationReview.navigate('/'));
  await expect(page.locator('.nav-region')).toBeVisible();
};
const admin = () => page.locator('#systems-trigger-administracion');
const planning = () => page.locator('#systems-trigger-planeacion');
const openPanels = () => page.locator('.section-panel:visible');
const bell = () => page.getByRole('button', {name: 'Abrir notificaciones', exact: true});
const account = () => page.getByRole('button', {name: 'Abrir menu de usuario', exact: true});
async function withinViewport(locator) {
  for (const node of await locator.all()) {
    const b = await node.boundingBox();
    assert.ok(b && b.x >= -0.5 && b.x+b.width <= page.viewportSize().width+0.5, 'Element exceeds viewport');
  }
}
try {
  await page.goto(origin);
  await page.waitForFunction(() => Boolean(window.navigationReview));
  await check('Systems: exact order, items and no Operación group', async () => {
    await expect(page.locator('.systems-links > .top-link, .systems-links > .nav-section > .top-link'))
      .toHaveText(['Dashboard','Administración','Planeación académica','Solicitudes','Moodle','Bitácora']);
    await admin().click();
    await expect(openPanels().locator('a')).toHaveText(['Usuarios','Ciclos','Nomenclaturas']);
    await planning().click();
    await expect(openPanels()).toHaveCount(1);
    await expect(openPanels().locator('a')).toHaveText(['Grupos','Docentes','Asignaturas','Asignaciones','Ligas Meet']);
  });
  await check('Disclosure: Escape restores trigger, Enter/Tab navigate; one open group', async () => {
    await planning().focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('#systems-panel-planeacion a').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(openPanels()).toHaveCount(0);
    await expect(planning()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(planning()).toHaveAttribute('aria-expanded','true');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(origin+'/grupos');
    await expect(openPanels()).toHaveCount(0);
    await expect(page.locator('.nav-section.active')).toHaveCount(1);
    await planning().click();
    await expect(page.locator('#systems-panel-planeacion a[aria-current="page"]')).toHaveText('Grupos');
    await page.keyboard.press('Escape');
  });
  await check('Disclosure: outside click, focus leaving group and router navigation close', async () => {
    await admin().click();
    await planning().focus();
    await expect(openPanels()).toHaveCount(0);
    await admin().click();
    await page.locator('#main-content').click({position:{x:10,y:10}});
    await expect(openPanels()).toHaveCount(0);
    await admin().click();
    await page.evaluate(() => window.navigationReview.navigate('/moodle'));
    await expect(openPanels()).toHaveCount(0);
    await admin().focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(planning()).toBeFocused();
    await expect(openPanels()).toHaveCount(0);
  });
  await check('Account: notifications, read action, profile and sign-out preserved in memory', async () => {
    await page.evaluate(() => window.navigationReview.notify());
    await expect(page.locator('.account-badge')).toHaveText('1');
    await bell().click();
    await expect(page.locator('.notification-item')).toContainText('Entrega: SIMULADO');
    await admin().click();
    await expect(page.locator('.notifications-menu')).toHaveCount(0);
    await bell().click();
    await expect(openPanels()).toHaveCount(0);
    await page.locator('.notification-item').click();
    await expect(page).toHaveURL(origin+'/docentes');
    await expect(page.locator('.account-badge')).toHaveCount(0);
    assert.deepEqual(await page.evaluate(() => window.navigationReview.state().readIds),['nav-notice']);
    await account().click();
    await expect(page.locator('.user-meta')).toContainText('Sistemas');
    await page.getByRole('menuitem',{name:'Salir del sistema'}).click();
    await expect(page.locator('spai-login-page')).toBeVisible();
    assert.equal(await page.evaluate(() => window.navigationReview.state().signOutCalls),1);
  });
  await check('Permissions: direct links for other profiles; empty/single groups; private recovery route', async () => {
    await profile('few');
    await expect(page.locator('spai-systems-navigation')).toHaveCount(0);
    await expect(page.locator('.module-scroll a')).toHaveText(['Dashboard','Docentes']);
    await page.evaluate(() => window.navigationReview.navigate('/usuarios'));
    await expect(page).toHaveURL(origin+'/');
    await profile('coordinator');
    const expected = await page.evaluate(() => window.navigationReview.state().expectedPaths);
    assert.deepEqual(await page.locator('.module-scroll a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href'))), expected);
    await profile('partial');
    await expect(admin()).toHaveCount(0);
    await expect(page.locator('.systems-links > a')).toHaveText(['Dashboard','Ciclos','Solicitudes']);
    await planning().click();
    await expect(openPanels().locator('a')).toHaveText(['Docentes','Asignaciones']);
    await profile('empty');
    await expect(page.locator('.systems-links .top-link')).toHaveText(['Dashboard']);
    await expect(openPanels()).toHaveCount(0);
    await profile('recovery');
    await expect(page.locator('.systems-links > a')).toHaveText(['Dashboard','Bitácora']);
    await expect(page.getByRole('link', {name:'Bitácora', exact:true})).toHaveAttribute('href','/bitacora/recuperacion');
  });
  for (const name of ['systems','few']) {
    await profile(name);
    for (const width of [1920,1440,1366,1280,1241,1180,1024,820,768,720,600,400,320]) {
      await page.setViewportSize({width,height:1000});
      await page.waitForTimeout(40);
      const nav = await page.locator('.nav-region').evaluate(el => ({
        scroll: el.scrollWidth, client: el.clientWidth, background: getComputedStyle(el).backgroundImage,
      }));
      assert.ok(nav.scroll <= nav.client+1, name+' overflow at '+width);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Document horizontal overflow');
      await withinViewport(page.locator('.compact-brand, .nav-actions, .systems-links .top-link, .module-scroll a'));
      if (name === 'systems') {
        const style = await planning().evaluate(el => {
          const icon=el.querySelector('.nav-icon-wrap svg'), s=getComputedStyle(el), i=getComputedStyle(icon);
          return {font:s.fontFamily, weight:s.fontWeight, size:s.fontSize, icon:icon.getBoundingClientRect().width, stroke:i.strokeWidth, fill:i.fill, shadow:getComputedStyle(el.querySelector('.top-label')).textShadow};
        });
        assert.equal(style.icon,32); assert.equal(style.weight,'800');
        assert.equal(style.size,width<=1500?'11.5px':'12.5px');
        assert.equal(style.stroke,'2px'); assert.equal(style.fill,'none');
        assert.ok(style.font.includes('Inter'));
        assert.notEqual(style.shadow,'none');
        if ([1440,1024,768].includes(width)) {
          const b = await page.locator('.nav-region').boundingBox();
          await page.screenshot({path:path.join(output,name+'-'+width+'-closed.png'),clip:{x:0,y:0,width,height:Math.ceil(b.y+b.height+18)}});
        }
        await planning().click();
        await withinViewport(openPanels());
        await expect(openPanels()).toHaveCount(1);
        if ([1440,1024,768].includes(width)) {
          const b = await openPanels().boundingBox();
          await page.screenshot({path:path.join(output,name+'-'+width+'.png'),clip:{x:0,y:0,width,height:Math.ceil(b.y+b.height+18)}});
        }
        await page.keyboard.press('Escape');
        await admin().click(); await withinViewport(openPanels()); await page.keyboard.press('Escape');
        layouts.push({profile:name,width,...nav,...style});
      } else {
        const links = await page.locator('.module-scroll a').evaluateAll(nodes => nodes.map(n => ({x:n.getBoundingClientRect().x,width:n.getBoundingClientRect().width})));
        assert.ok(links.every(l=>l.width<=120.5),'Few links stretched');
        const region=await page.locator('.module-scroll').boundingBox();
        const groupCenter=(links[0].x+links[1].x+links[1].width)/2;
        assert.ok(Math.abs(groupCenter-(region.x+region.width/2))<2,'Few links not centered');
        if ([1440,1024,768].includes(width)) {
          const b=await page.locator('.nav-region').boundingBox();
          await page.screenshot({path:path.join(output,name+'-'+width+'.png'),clip:{x:0,y:0,width,height:Math.ceil(b.y+b.height+18)}});
        }
        layouts.push({profile:name,width,...nav,links});
      }
    }
  }
  checks.push('Responsive: Systems and limited profile, 13 widths (320–1920); dropdown bounds, compact centering, typography/icons');
  assert.deepEqual(errors,[]); assert.deepEqual(blockedRequests,[]);
  checks.push('Zero JavaScript errors; zero requests to any backend or live service');
  await fs.writeFile(path.join(output,'results.json'),JSON.stringify({passed:true,checks,layouts,errors,blockedRequests},null,2));
  console.log(JSON.stringify({passed:true,checks:checks.length,layouts:layouts.length}));
} catch (error) {
  await page.screenshot({path:path.join(output,'failure.png'),fullPage:true});
  await fs.writeFile(path.join(output,'results.json'),JSON.stringify({passed:false,error:String(error),checks,layouts,errors,blockedRequests},null,2));
  throw error;
} finally { await browser.close(); }
