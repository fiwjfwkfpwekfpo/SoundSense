import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { goTab, openPlayer, ready } from '../helpers';

const mini = (page: Page) => page.getByTestId('mini-player');
const seconds = (page: Page) => page.getByTestId('player').getByRole('slider', { name: 'Позиция воспроизведения' }).getAttribute('aria-valuenow').then(Number);

test('the space bar plays and pauses, also after a click on another button', async ({ page }) => {
  await ready(page); const pause = mini(page).getByRole('button', { name: 'Пауза', exact: true }), play = mini(page).getByRole('button', { name: 'Воспроизвести', exact: true });
  const running = await pause.isVisible();
  await page.keyboard.press('Space'); await expect(running ? play : pause).toBeVisible();
  await goTab(page, 'Библиотека'); await page.keyboard.press('Space'); await expect(running ? pause : play).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Библиотека', exact: true })).toBeVisible();
  // A button reached with Tab is still pressed by the space bar.
  const next = mini(page).getByRole('button', { name: 'Следующий трек', exact: true }), title = mini(page).locator('.info strong').last(), before = await title.textContent();
  await page.keyboard.press('Tab'); await next.focus(); await page.keyboard.press('Space'); await expect(title).not.toHaveText(before!);
});
test('keys do nothing to playback while text is typed', async ({ page }) => {
  await ready(page); const label = await mini(page).getByRole('button', { name: /^(Пауза|Воспроизвести)$/ }).getAttribute('aria-label');
  await page.keyboard.press('Control+KeyF'); const field = page.getByRole('textbox', { name: 'Поиск музыки' }); await expect(field).toBeFocused();
  await page.keyboard.type('l m'); await expect(field).toHaveValue('l m');
  await expect(mini(page).getByRole('button', { name: label!, exact: true })).toBeVisible();
});
test('search opens over the player and is focused again when it is already open', async ({ page }) => {
  await ready(page); await openPlayer(page); await page.keyboard.press('Control+KeyF');
  const field = page.getByRole('textbox', { name: 'Поиск музыки' }); await expect(field).toBeFocused(); await expect(page.getByTestId('player')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Исполнители', exact: true }).click(); await expect(field).not.toBeFocused();
  await page.keyboard.press('Control+KeyF'); await expect(field).toBeFocused();
});
test('arrows seek, with Ctrl they change the track and the volume', async ({ page }) => {
  await ready(page); await openPlayer(page); const player = page.getByTestId('player');
  if (await player.getByRole('button', { name: 'Пауза', exact: true }).isVisible()) await page.keyboard.press('Space');
  const before = await seconds(page); await page.keyboard.press('ArrowRight'); await expect.poll(() => seconds(page)).toBe(before + 5);
  await page.keyboard.press('ArrowLeft'); await expect.poll(() => seconds(page)).toBe(before);
  const title = player.getByRole('heading').first(), name = await title.textContent();
  await page.keyboard.press('Control+ArrowRight'); await expect(title).not.toHaveText(name!);
  await page.keyboard.press('Control+ArrowDown'); await expect(page.getByRole('status').filter({ hasText: 'Громкость: 95%' })).toBeVisible();
  await page.keyboard.press('KeyM'); await expect(page.getByRole('status').filter({ hasText: 'Громкость: 0%' })).toBeVisible();
  await page.keyboard.press('KeyM'); await expect(page.getByRole('status').filter({ hasText: 'Громкость: 95%' })).toBeVisible();
});
