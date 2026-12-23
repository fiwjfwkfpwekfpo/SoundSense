import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { settingsTab } from '../helpers';
const version: string = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
const signed = readFileSync(new URL('../../fixtures/updates/legacy-stable-1.4.21.json', import.meta.url), 'utf8');
const feeds = /^https:\/\/(raw\.githubusercontent\.com\/fiwjfwkfpwekfpo\/SoundSense\/releases|api\.github\.com\/repos\/fiwjfwkfpwekfpo\/SoundSense\/contents|fastly\.jsdelivr\.net\/gh\/fiwjfwkfpwekfpo\/SoundSense@releases)\/(stable|beta)\.json/;

test('update menu opts into prereleases and explains an older ordinary release', async ({ page }) => {
  await page.route('**/public/**', route => route.fulfill({ status: 503, body: 'Offline for isolated UI test' }));
  let tamper = false, betaReads = 0;
  const headers = { 'Access-Control-Allow-Origin': '*' };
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
  await expect(page.getByRole('heading', { name: `What’s new in ${version}`, exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('signature');
});
