import { test, expect } from '@playwright/test';
import { openPlayer, patch, ready, shot } from '../helpers';

test('lines are timed by ear, undone, saved and published', async ({ page }) => {
  await patch(page, 'api.publishLyrics = async (track, lines) => { window.__sent = { track, lines }; };');
  await ready(page); await openPlayer(page);
  const player = page.getByTestId('player'), editor = page.getByTestId('lyrics-editor'), rows = page.getByTestId('lyrics-editor-lines');
  await player.getByRole('button', { name: 'Меню плеера' }).click(); await page.getByRole('button', { name: 'Редактор текста' }).click();
  await expect(rows).toBeVisible();
  await editor.getByRole('tab', { name: 'Текст' }).click();
  await editor.getByRole('textbox').fill('First line\nSecond line\n[01:30.00] Third line');
  await editor.getByRole('button', { name: 'Расставить тайминги' }).click();
  await expect(rows.getByText('--:--.--')).toHaveCount(2);
  await expect(editor.getByRole('tab', { name: 'Публикация' })).toBeDisabled();
  // On pause the first press only starts the music.
  const pause = editor.getByRole('button', { name: 'Пауза', exact: true }); if (await pause.isVisible()) await pause.click();
  await page.keyboard.press('Space'); await expect(pause).toBeVisible(); await expect(rows.getByText('--:--.--')).toHaveCount(2);
  await page.keyboard.press('Space'); await expect(rows.getByText('--:--.--')).toHaveCount(1);
  await page.keyboard.press('Backspace'); await expect(rows.getByText('--:--.--')).toHaveCount(2);
  await page.keyboard.press('Space'); await page.waitForTimeout(400); await shot(page, 'lyrics-editor.png'); await editor.getByRole('button', { name: 'Отметить', exact: true }).click();
  await expect(page.getByTestId('lyrics-editor-hint')).toContainText('Всё размечено');
  await editor.getByRole('tab', { name: 'Публикация' }).click(); await shot(page, 'lyrics-editor-publish.png');
  await editor.getByLabel('Альбом').fill('My album'); await editor.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(editor).toHaveCount(0);
  const sent = await page.evaluate(() => (window as any).__sent);
  expect(sent.track.album).toBe('My album'); expect(sent.lines.map((line: { text: string }) => line.text)).toEqual(['First line', 'Second line', 'Third line']);
  await player.getByRole('button', { name: 'Текст песни', exact: true }).click();
  await expect(page.locator('.lines')).toContainText('Second line'); await expect(page.locator('.credit')).toHaveText('Твой текст');
});

test('a draft survives closing and the found text can be brought back on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await ready(page); await openPlayer(page);
  const editor = page.getByTestId('lyrics-editor'), open = async () => { await page.getByRole('button', { name: 'Меню плеера' }).click(); await page.getByRole('button', { name: 'Редактор текста' }).click(); await expect(editor.getByRole('tab', { name: 'Текст' })).toBeVisible(); };
  await open(); await editor.getByRole('tab', { name: 'Текст' }).click(); await editor.getByRole('textbox').fill('Unfinished');
  await page.keyboard.press('Escape'); await open();
  await expect(page.getByTestId('lyrics-editor-lines')).toContainText('Unfinished'); await page.waitForTimeout(500); await shot(page, 'lyrics-editor-narrow.png');
  expect(await editor.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await editor.getByRole('tab', { name: 'Текст' }).click(); await editor.getByRole('button', { name: 'Вернуть найденный' }).click();
  await expect(editor.getByRole('textbox')).toHaveValue(/Город оставил свет/);
});

test('on a phone a line is marked when the finger lands, once per tap', async ({ page }) => {
  await ready(page); await openPlayer(page);
  const editor = page.getByTestId('lyrics-editor'), open = editor.getByText('--:--.--'), mark = editor.getByRole('button', { name: 'Отметить', exact: true });
  await page.getByRole('button', { name: 'Меню плеера' }).click(); await page.getByRole('button', { name: 'Редактор текста' }).click();
  await editor.getByRole('tab', { name: 'Текст' }).click(); await editor.getByRole('textbox').fill('One\nTwo\nThree'); await editor.getByRole('button', { name: 'Расставить тайминги' }).click();
  const pause = editor.getByRole('button', { name: 'Пауза', exact: true }); if (!await pause.isVisible()) await mark.click();
  await expect(pause).toBeVisible(); await expect(open).toHaveCount(3);
  await mark.hover(); await page.mouse.down(); await expect(open).toHaveCount(2);
  await page.mouse.up(); await expect(open).toHaveCount(2);
  await mark.tap(); await expect(open).toHaveCount(1);
  await editor.getByText('One', { exact: true }).click(); const time = editor.locator('.current .time'), before = await time.textContent();
  await editor.getByRole('button', { name: 'Позже' }).click(); await expect(time).not.toHaveText(before!);
});
