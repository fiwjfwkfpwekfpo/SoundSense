import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { actualApp, choose, desktopWindow, goTab, settingsTab } from '../helpers';
const version: string = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
const signed = readFileSync(new URL('../../fixtures/updates/legacy-stable-1.4.21.json', import.meta.url), 'utf8');
const feeds = /^https:\/\/(raw\.githubusercontent\.com\/fiwjfwkfpwekfpo\/SoundSense\/releases|api\.github\.com\/repos\/fiwjfwkfpwekfpo\/SoundSense\/contents|fastly\.jsdelivr\.net\/gh\/fiwjfwkfpwekfpo\/SoundSense@releases)\/(stable|beta)\.json/;
const history = JSON.parse(readFileSync(new URL('../../../src/core/updates/release-history.json', import.meta.url), 'utf8'));
const headers = { 'Access-Control-Allow-Origin': '*' };

async function openUpdates(page: Page) {
  await goTab(page, 'Настройки'); await settingsTab(page, 'Приложение');
  await page.getByRole('button', { name: 'О приложении и обновления', exact: true }).click();
  return page.getByRole('region', { name: 'Что нового', exact: true });
}

/** The parts of the Electron bridge that a start without demo data needs. */
async function desktopApp(page: Page) {
  await desktopWindow(page);
  await page.addInitScript(() => {
    const nothing = async () => ({}), listen = () => () => {};
    Object.assign((globalThis as any).soundsenseDesktop, {
      hostname: 'test',
      http: { request: async () => { throw new Error('offline'); }, cancel: nothing },
      secrets: { read: nothing, write: nothing, remove: nothing, encrypted: async () => false },
      waves: { read: async () => ({ error: 'UNAVAILABLE' }), readStream: async () => ({ error: 'UNAVAILABLE' }), register: nothing, cancel: nothing, stats: async () => ({ bytes: 0, count: 0, limit: 0 }), clear: nothing, setLimit: nothing, onProgress: listen },
      updates: { available: false, download: nothing, cancel: nothing, install: nothing, onProgress: listen },
    });
  });
}

test('update menu opts into prereleases and explains an older ordinary release', async ({ page }) => {
  await page.route('**/public/**', route => route.fulfill({ status: 503, body: 'Offline for isolated UI test' }));
  let tamper = false, betaReads = 0;
  await page.route(feeds, route => {
    if (new URL(route.request().url()).pathname.endsWith('/beta.json')) {
      betaReads++;
      return route.fulfill({ status: 404, headers });
    }
    return route.fulfill({ contentType: 'application/json', body: tamper ? JSON.stringify({ schema: 1, payload: 'e30=', signature: '00'.repeat(64) }) : signed, headers });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Пропустить', exact: true }).click(); await page.getByRole('button', { name: 'Пропустить', exact: true }).click(); await page.getByRole('button', { name: 'Пропустить', exact: true }).click();
  await page.getByRole('navigation').getByRole('button', { name: 'Настройки', exact: true }).click();
  await settingsTab(page, 'Приложение'); await page.getByRole('button', { name: 'О приложении и обновления', exact: true }).click();
  const prereleases = page.getByRole('switch', { name: 'Получать предрелизы', exact: true });
  await expect(prereleases).not.toBeChecked();
  await page.getByRole('button', { name: 'Проверить обновления', exact: true }).click();
  const behind = page.getByRole('heading', { name: 'Установлена более новая версия', exact: true });
  await expect(behind).toBeVisible();
  expect(betaReads).toBe(0);
  await expect(page.getByText('Обновление появится, когда выйдет более новая версия.', { exact: true })).toBeVisible();
  await prereleases.check();
  await expect.poll(() => betaReads).toBeGreaterThan(0);
  await expect(behind).toBeVisible();
  const attempted = betaReads;
  await prereleases.uncheck();
  await expect(behind).toBeVisible();
  expect(betaReads).toBe(attempted);

  tamper = true; await page.getByRole('button', { name: 'Проверить обновления', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Подпись версии не прошла проверку');
  await expect(page.getByText('Сервер и резервные зеркала')).toHaveCount(0);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await settingsTab(page, 'Оформление'); await page.getByRole('button', { name: 'Язык', exact: true }).click(); await page.getByRole('option', { name: 'English', exact: true }).click();
  await settingsTab(page, 'App'); await page.getByRole('button', { name: 'About and updates', exact: true }).click();
  await expect(page.getByRole('region', { name: 'What’s new', exact: true }).getByRole('button', { name: 'Choose a version', exact: true })).toHaveText(version);
  await expect(page.getByRole('alert')).toContainText('signature');
});

for (const { platform, sizes } of [
  { platform: 'android', sizes: [{ width: 360, height: 780 }] },
  { platform: 'desktop', sizes: [{ width: 700, height: 760 }, { width: 1200, height: 800 }] },
] as const) for (const viewport of sizes) {
  test(`changelog pages through earlier ${platform} versions at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.route(feeds, route => route.fulfill({ status: 503, headers }));
    if (platform === 'desktop') await desktopApp(page);
    await actualApp(page);
    const notes = await openUpdates(page), versions = history[platform];
    const older = notes.getByRole('button', { name: 'Более старая версия', exact: true }), newer = notes.getByRole('button', { name: 'Более новая версия', exact: true });
    const picker = notes.getByRole('button', { name: 'Выбрать версию', exact: true }), lines = notes.getByRole('listitem');
    await expect(picker).toHaveText(version);
    await expect(notes.getByText('установлена', { exact: true })).toBeVisible();
    await expect(newer).toBeDisabled(); await expect(older).toBeEnabled();
    await notes.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: testInfo.outputPath('installed.png') });
    const pager = notes.locator('.pager'), place = await older.boundingBox(), height = (await pager.boundingBox())!.height;
    for (const item of versions.slice(1, 6)) {
      await older.click();
      await expect(picker).toHaveText(item.version); await expect(lines).toHaveText(item.ru);
      const now = await older.boundingBox();
      expect(now!.x).toBeCloseTo(place!.x, 0);
      expect((await pager.boundingBox())!.height).toBeCloseTo(height, 0);
    }
    await expect(notes.getByText('установлена', { exact: true })).toHaveCount(0);
    await page.keyboard.press('ArrowRight'); await expect(picker).toHaveText(versions[4].version);
    await page.keyboard.press('ArrowLeft'); await expect(picker).toHaveText(versions[5].version);

    const longest = versions.reduce((best: any, item: any) => item.ru.length > best.ru.length ? item : best);
    await choose(page, 'Выбрать версию', longest.beta ? `${longest.version} · Бета` : longest.version);
    await expect(lines).toHaveText(longest.ru);
    await lines.last().scrollIntoViewIfNeeded();
    const before = await older.boundingBox();
    await page.keyboard.press('ArrowLeft');
    await expect(lines).not.toHaveText(longest.ru);
    expect((await older.boundingBox())!.y).toBeCloseTo(before!.y, 0);
    await page.screenshot({ path: testInfo.outputPath('older.png') });

    await choose(page, 'Выбрать версию', versions.at(-1).version);
    await expect(older).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('changelog turns pages by swiping', async ({ page }) => {
  await page.route(feeds, route => route.fulfill({ status: 503, headers }));
  await actualApp(page);
  const notes = await openUpdates(page), picker = notes.getByRole('button', { name: 'Выбрать версию', exact: true });
  const swipe = async (from: number, to: number) => {
    await notes.getByRole('list').dispatchEvent('pointerdown', { pointerType: 'touch', clientX: from, clientY: 500, bubbles: true });
    await notes.getByRole('list').dispatchEvent('pointerup', { pointerType: 'touch', clientX: to, clientY: 510, bubbles: true });
  };
  await expect(notes.getByRole('button', { name: 'Более старая версия', exact: true })).toBeEnabled();
  await swipe(100, 250); await expect(picker).toHaveText(history.android[1].version);
  await swipe(250, 100); await expect(picker).toHaveText(version);
});

test('changelog opens on the available version from the manifest', async ({ page }, testInfo) => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const payload = Buffer.from(JSON.stringify({
    schema: 1, version: '99.0.0', versionCode: 9900, publishedAt: '2030-01-02T10:00:00Z', channel: 'stable',
    notes: { ru: ['Добавлена проверка.'], en: ['Added a check.'] },
    artifacts: { android: { filename: 'app.apk', size: 1048576, sha256: '0'.repeat(64), urls: ['https://test.example/app.apk'] } },
  }));
  const signature = sign(null, Buffer.concat([Buffer.from('SoundSense/update-manifest/v1\n'), payload]), privateKey).toString('hex');
  await page.route('**/update-key.json*', route => route.fulfill({ contentType: 'text/javascript', body: `export default ${JSON.stringify({ publicKey: key })}` }));
  await page.route(feeds, route => route.fulfill({ contentType: 'application/json', headers, body: JSON.stringify({ schema: 1, payload: payload.toString('base64'), signature }) }));
  await actualApp(page);
  const notes = await openUpdates(page), picker = notes.getByRole('button', { name: 'Выбрать версию', exact: true });
  await page.getByRole('button', { name: 'Проверить обновления', exact: true }).or(page.getByRole('heading', { name: 'Доступна версия 99.0.0' })).first().click();
  await expect(picker).toHaveText('99.0.0');
  await expect(notes.getByRole('listitem')).toHaveText(['Добавлена проверка.']);
  await expect(notes.getByText('установлена', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('available.png') });
  await notes.getByRole('button', { name: 'Более старая версия', exact: true }).click();
  await expect(picker).toHaveText(version);
  await expect(notes.getByText('установлена', { exact: true })).toBeVisible();
});
