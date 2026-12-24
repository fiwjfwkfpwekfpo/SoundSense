import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { goTab, openPlayer, ready, settingsTab } from '../helpers';

async function start(page: Page, settings: Record<string, unknown> = {}) {
  await page.addInitScript(settings => {
    if (localStorage.getItem('ss_settings_v1')) return;
    localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone: true, debugTools: true, ...settings }));
    // Recorded "now", so the panel counts them as events of this launch.
    const at = new Date(Date.now() + 1000).toISOString();
    const rows: [string, string, Record<string, unknown>, string?][] = [
      ['search', 'start', { run: 's1', query: 'phonk', type: 'all', source: 'all' }],
      ['search', 'service', { run: 's1', source: 'sc', ms: 412, tracks: 30, artists: 4, playlists: 2, first: 'Kordhell — Murder In My Mind' }],
      ['search', 'service.failed', { run: 's1', source: 'ya', ms: 180, name: 'HttpError', status: 451, message: 'Unavailable for legal reasons' }],
      ['search', 'done', { run: 's1', ms: 1200, total: 30 }],
      ['load', 'start', { run: 'l1', track: 'sc-1', title: 'за мкадом', reason: 'play' }],
      ['load', 'try', { run: 'l1', source: 'sc' }],
      ['load', 'ok', { run: 'l1', source: 'sc', ms: 340, from: 'network', codec: 'aac', bitrate: 128 }],
      ['load', 'ready', { run: 'l1', source: 'sc', ms: 610 }],
      ['lyrics', 'start', { run: 't1', track: 'sc-1', title: 'за мкадом', reason: 'open' }],
      ['lyrics', 'provider', { run: 't1', source: 'lrclib', ms: 220, result: 'line', lines: 48, first: 'Первая строка' }],
      ['lyrics', 'provider', { run: 't1', source: 'genius', ms: 300, result: 'none', lines: 0 }],
      ['lyrics', 'chosen', { run: 't1', source: 'lrclib', result: 'line', ms: 310 }],
      ['net', 'request', { method: 'GET', host: 'api-v2.soundcloud.com', path: '/search/tracks', status: 200, ms: 410, bytes: 48_200 }],
    ];
    localStorage.setItem('ss_diagnostics_v1', JSON.stringify(rows.map(([scope, event, data, level = 'info'], index) => ({ id: index + 1, at, level, scope, event, data }))));
  }, settings);
  await ready(page);
}
const panel = (page: Page) => page.getByTestId('debug-panel');
const row = (page: Page, name: string) => page.locator('[data-search^="debug"]').getByRole('switch', { name, exact: true });

test('the switch shows the panel and the list of what it contains', async ({ page }) => {
  await start(page); await goTab(page, 'Настройки'); await settingsTab(page, 'Дебаг');
  await expect(panel(page)).toHaveCount(0); await expect(row(page, 'Поиск')).toHaveCount(0);
  await row(page, 'Отобразить дебаг данные').click();
  await expect(panel(page)).toBeVisible();
  for (const name of ['Поиск', 'Загрузка трека', 'Тексты', 'Ошибки']) await expect(row(page, name)).toHaveAttribute('aria-checked', 'true');
  for (const name of ['Сеть', 'Плеер', 'Кэш и офлайн', 'Синхронизация', 'Прочее']) await expect(row(page, name)).toHaveAttribute('aria-checked', 'false');
  const search = panel(page).locator('[data-category="search"]');
  await expect(search).toContainText('Поиск «phonk»'); await expect(search).toContainText('30 треков'); await expect(search).toContainText('ошибка 451');
  await expect(panel(page)).not.toContainText('api-v2.soundcloud.com');
  await row(page, 'Сеть').click(); await expect(panel(page)).toContainText('api-v2.soundcloud.com');
  await row(page, 'Ошибки').click(); await row(page, 'Поиск').click(); await expect(search).toHaveCount(0);
  await page.reload();
  // Events of the previous launch are left to the journal.
  await expect(panel(page)).toContainText('Пока ничего не произошло');
  await panel(page).getByRole('button', { name: 'Свернуть дебаг данные' }).click();
  await goTab(page, 'Настройки'); await settingsTab(page, 'Дебаг');
  await expect(row(page, 'Поиск')).toHaveAttribute('aria-checked', 'false'); await expect(row(page, 'Сеть')).toHaveAttribute('aria-checked', 'true');
  await row(page, 'Отобразить дебаг данные').click(); await expect(panel(page)).toHaveCount(0);
});

test('nothing is offered without the debug tools', async ({ page }) => {
  await start(page, { debugTools: false, debugPanel: true });
  await goTab(page, 'Настройки'); await settingsTab(page, 'Дебаг');
  await expect(page.getByRole('switch', { name: 'Инструменты отладки', exact: true })).toBeVisible();
  await expect(page.locator('[data-search="debugPanel"], [data-search^="debugShow"]')).toHaveCount(0); await expect(panel(page)).toHaveCount(0);
});

test('the log lets clicks through and its header controls it', async ({ page }) => {
  await start(page, { debugPanel: true });
  const log = panel(page).locator('.log'), box = (await log.boundingBox())!;
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid="debug-panel"]'), { x: box.x + 20, y: box.y + 20 })).toBe(false);
  expect((await panel(page).boundingBox())!.height).toBeLessThanOrEqual(915 * .4 + 1);
  await panel(page).getByRole('button', { name: 'Очистить дебаг данные' }).click(); await expect(log).toContainText('Пока ничего не произошло');
  await panel(page).getByRole('button', { name: 'Свернуть дебаг данные' }).click(); await expect(log).toHaveCount(0);
  const grip = panel(page).getByRole('button', { name: 'Переместить в другой угол' });
  await grip.click(); await expect(panel(page)).toHaveAttribute('data-corner', 'bottom-left');
  const from = (await grip.boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + 10); await page.mouse.down(); await page.mouse.move(380, 120, { steps: 4 }); await page.mouse.up();
  await expect(panel(page)).toHaveAttribute('data-corner', 'top-right');
  await openPlayer(page); await expect(panel(page)).toBeVisible();
});
