import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { goTab, openPlayer, ready } from '../helpers';

const undo = (page: Page) => page.getByRole('status').getByRole('button', { name: 'Вернуть', exact: true });
const rows = (page: Page) => page.locator('main [data-track-id]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.trackId));

test('a track taken out of a playlist returns to its place', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page); await goTab(page, 'Библиотека');
  await page.locator('main').getByRole('button', { name: /В пути/ }).first().click();
  await expect(page.locator('main [data-track-id]').first()).toBeVisible(); const before = await rows(page);
  await page.locator('main .menu').nth(1).click(); await page.getByRole('dialog').getByRole('button', { name: 'Удалить из плейлиста', exact: true }).click();
  await expect.poll(() => rows(page)).not.toContain(before[1]);
  await page.screenshot({ path: 'artifacts/tests/screens/undo.jpg', type: 'jpeg', quality: 70 });
  await undo(page).click(); await expect.poll(async () => (await rows(page)).slice(0, before.length)).toEqual(before); await expect(undo(page)).toHaveCount(0); expect(errors).toEqual([]);
});
test('a cleared queue comes back', async ({ page }) => {
  await ready(page); await openPlayer(page); await page.getByTestId('player').getByRole('button', { name: 'Очередь', exact: false }).click();
  const count = page.locator('.next-heading h2 span'); await expect(count).not.toHaveText('0'); const before = await count.textContent();
  await page.getByRole('button', { name: 'Очистить', exact: true }).click(); await expect(count).toHaveText('0');
  await undo(page).click(); await expect(count).toHaveText(before!);
});
test('a like taken off by accident is put back from the message', async ({ page }) => {
  await ready(page); await goTab(page, 'Мне нравится'); const before = await rows(page);
  await page.locator('main .menu').first().click(); await page.getByRole('dialog').getByRole('button', { name: 'Убрать из любимого', exact: true }).click();
  await expect.poll(() => rows(page)).not.toContain(before[0]); await undo(page).click(); await expect.poll(() => rows(page)).toContain(before[0]);
});
