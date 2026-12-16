import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { actualApp, goTab, importFiles, openPlayer, settingsTab } from '../ui/helpers';

const debugEntries = ['debug/runtime.ts', 'debug/diagnostics.ts', 'debug/Diagnostics.svelte', 'debug/profiler.svelte.ts', 'debug/trace.svelte.ts', 'debug/TraceHud.svelte'];
const pluginEntries = ['core/plugins/host.ts', 'core/plugins/catalog.ts', 'ui/screens/Plugins.svelte'];
const visualEntries = ['ui/components/player/BeatVisuals.svelte', 'ui/components/player/beat-particles.ts', 'ui/components/library/LiveCover.svelte'];
async function filesFor(entries: string[]) {
  const manifest: Record<string, { file: string }> = JSON.parse(await readFile('dist/.vite/manifest.json', 'utf8'));
  return entries.map(entry => '/' + manifest[`src/${entry}`]!.file);
}

test('debug and plugins load independently from the single production build', async ({ page, request }) => {
  const metadata = await (await request.get('/release.json')).json();
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  expect(metadata).toEqual({ appId: 'app.soundsense', version: pkg.version, versionCode: pkg.versionCode * 10 + 5 });
  const debugFiles = await filesFor(debugEntries), pluginFiles = await filesFor(pluginEntries);
  const localRequests = new Set<string>(), catalogRequests: string[] = [], errors: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    localRequests.add(path);
    if (path.endsWith('/plugins/catalog.json')) catalogRequests.push(path);
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://**/*', route => route.fulfill({ status: 503, body: 'Offline for isolated release test' }));
  await actualApp(page);
  await goTab(page, 'Настройки');
  const back = page.getByTestId('settings-back'); if (await back.isVisible()) await back.click();
  await expect(page.getByRole('tab').last()).toHaveAccessibleName('Дебаг');
  await settingsTab(page, 'Оформление');
  for (const name of ['Фон в такт музыке', 'Частицы', 'Живые обложки', 'Видео из Яндекс Музыки']) {
    const toggle = page.getByRole('switch', { name, exact: true });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator(`label[for="${await toggle.getAttribute('id')}"] .beta-badge`)).toHaveText('Бета');
  }
  await settingsTab(page, 'Приложение');
  const pluginToggle = page.getByRole('switch', { name: 'Включить плагины', exact: true });
  await expect(pluginToggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('label[for="setting-plugins"] .beta-badge')).toHaveText('Бета');
  const plugins = page.getByRole('button', { name: /^Плагины/ });
  await expect(plugins).toHaveCount(0);
  await settingsTab(page, 'Дебаг');
  const debug = page.getByRole('switch', { name: 'Инструменты отладки', exact: true });
  const webView = page.getByRole('switch', { name: 'Отладка WebView (adb)', exact: true });
  const diagnostics = page.getByRole('button', { name: 'Диагностика и журнал', exact: true });
  await expect(debug).toHaveAttribute('aria-checked', 'false');
  await expect(webView).toHaveAttribute('aria-checked', 'false');
  await webView.click();
  await expect(webView).toHaveAttribute('aria-checked', 'true');
  await expect(diagnostics).toHaveCount(0);
  expect([...debugFiles, ...pluginFiles].filter(file => localRequests.has(file))).toEqual([]);
  expect(catalogRequests).toEqual([]);
  expect(page.workers()).toHaveLength(0);

  await debug.click();
  await page.getByRole('button', { name: 'Применить и перезапустить интерфейс' }).click();
  await expect(diagnostics).toBeVisible();
  expect(debugFiles.every(file => localRequests.has(file))).toBe(true);
  expect(pluginFiles.filter(file => localRequests.has(file))).toEqual([]);
  await diagnostics.click();
  await page.getByRole('button', { name: 'Начать запись', exact: true }).click();
  await expect(page.locator('.rec-pill')).toBeVisible();
  await page.locator('.rec-pill').getByRole('button').click();
  await expect(page.locator('.rec-pill')).toHaveCount(0);

  await goTab(page, 'Настройки');
  await settingsTab(page, 'Дебаг');
  localRequests.clear();
  await debug.click();
  await page.getByRole('button', { name: 'Применить и перезапустить интерфейс' }).click();
  await expect(debug).toHaveAttribute('aria-checked', 'false');
  await expect(diagnostics).toHaveCount(0);
  await settingsTab(page, 'Приложение');
  await pluginToggle.click();
  await page.getByRole('button', { name: 'Применить и перезапустить интерфейс' }).click();
  await expect(plugins).toBeVisible();
  await expect.poll(() => pluginFiles.every(file => localRequests.has(file))).toBe(true);
  expect(debugFiles.filter(file => localRequests.has(file))).toEqual([]);
  expect(catalogRequests).toEqual([]);
  await plugins.click();
  await expect(page.getByTestId('plugins')).toBeVisible();
  await expect.poll(() => catalogRequests.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('the player requests beat and cover chunks only for enabled effects', async ({ page }) => {
  const [beat, particles, covers] = await filesFor(visualEntries);
  const requests = new Set<string>();
  page.on('request', request => requests.add(new URL(request.url()).pathname));
  await page.route('https://**/*', route => route.fulfill({ status: 503, body: '{}' }));
  await actualApp(page);
  await importFiles(page, ['one.mp3']);
  await page.getByRole('button', { name: 'Добавить треки · 1', exact: true }).click();
  await page.getByTestId('import-result').getByRole('button', { name: 'Открыть результат', exact: true }).click();
  await page.getByRole('button', { name: 'Воспроизвести: Тест локального импорта — длинное название трека, SoundSense Test', exact: true }).click();
  await openPlayer(page);
  expect([beat, particles, covers].filter(file => requests.has(file!))).toEqual([]);

  async function enableEffect(name: string) {
    await goTab(page, 'Настройки');
    await settingsTab(page, 'Оформление');
    await page.getByRole('switch', { name, exact: true }).click();
    await openPlayer(page);
  }
  await enableEffect('Фон в такт музыке');
  await expect.poll(() => requests.has(beat!)).toBe(true);
  expect(requests.has(particles!)).toBe(false);
  expect(requests.has(covers!)).toBe(false);
  await enableEffect('Частицы');
  await expect.poll(() => requests.has(particles!)).toBe(true);
  await enableEffect('Живые обложки');
  await expect.poll(() => requests.has(covers!)).toBe(true);
});
