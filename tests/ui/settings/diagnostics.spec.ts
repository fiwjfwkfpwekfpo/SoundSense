import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { actualApp, goTab, settingsTab } from '../helpers';

test('a full playback journal downloads above the old 100 KB palette limit', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone: true, debugTools: true }));
    localStorage.setItem('ss_diagnostics_v1', JSON.stringify(Array.from({ length: 600 }, (_, id) => ({
      id, at: new Date().toISOString(), scope: 'player', event: 'prepare.failed', level: 'error',
      data: { trackId: `ya-${id}`, message: 'Подробная запись воспроизведения. '.repeat(20), status: 404 },
    }))));
  });
  await actualApp(page); await goTab(page, 'Настройки'); await settingsTab(page, 'Дебаг');
  await page.getByRole('button', { name: 'Диагностика и журнал', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Сохранить журнал', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^SoundSense-diagnostics-\d{4}-\d{2}-\d{2}\.json$/);
  const bytes = await readFile((await file.path())!);
  expect(bytes.length).toBeGreaterThan(100_000);
  const data = JSON.parse(bytes.toString());
  expect(data.entries).toHaveLength(600); expect(data.entries.some((e: { event: string }) => e.event === 'prepare.failed')).toBe(true);
  await expect(page.getByText('Журнал сохранён', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить журнал', exact: true })).toBeEnabled();
});

test('the diagnostics screen shows which services answer and searches the journal', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone: true, debugTools: true }));
    localStorage.setItem('ss_diagnostics_v1', JSON.stringify([{ id: 1, at: new Date().toISOString(), scope: 'offline', event: 'complete', level: 'info', data: { trackId: 'needle' } }, { id: 2, at: new Date().toISOString(), scope: 'player', event: 'mix', level: 'info', data: { trackId: 'other' } }]));
  });
  await actualApp(page); await goTab(page, 'Настройки'); await settingsTab(page, 'Дебаг'); await page.getByRole('button', { name: 'Диагностика и журнал', exact: true }).click();
  await page.route('**/public/genius/**', route => route.fulfill({ status: 403, body: '' })); await page.route('**/public/lyrics/**', route => route.fulfill({ status: 200, body: 'ok' })); await page.route('**/public/deezer/**', route => route.abort());
  await page.getByRole('button', { name: 'Проверить связь', exact: true }).click(); const panel = page.locator('[data-network]');
  await expect(panel.locator('li', { hasText: 'Genius' })).toHaveAttribute('data-state', 'refused'); await expect(panel.locator('li', { hasText: 'LRCLIB' })).toHaveAttribute('data-state', 'ok'); await expect(panel.locator('li', { hasText: 'Deezer' })).toHaveAttribute('data-state', 'silent');
  await page.getByRole('textbox', { name: 'Поиск по журналу' }).fill('needle'); await expect(page.locator('.entries article')).toHaveCount(1); await expect(page.locator('.entries article')).toContainText('offline');
  await panel.screenshot({ path: 'artifacts/tests/screens/diagnostics-network.jpg', type: 'jpeg', quality: 70 });
});
