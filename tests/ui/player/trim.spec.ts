import { test, expect } from '@playwright/test';
import { openPlayer, ready } from '../helpers';

test('a part is cut out, the length follows, and the whole track can be brought back', async ({ page }) => {
  await ready(page); await openPlayer(page);
  const player = page.getByTestId('player'), wave = player.getByTestId('waveform'), before = Number(await wave.getAttribute('aria-valuemax'));
  const open = async () => { await player.getByRole('button', { name: 'Меню плеера' }).click(); await page.getByRole('button', { name: /Обрезать трек/ }).click(); await expect(page.getByTestId('trim-wave')).toBeVisible(); await page.waitForTimeout(500); };
  await open();
  const box = (await page.getByTestId('trim-wave').boundingBox())!, y = box.y + 12;
  const pull = async (name: string, to: number) => { const grip = (await page.getByRole('slider', { name, exact: true }).boundingBox())!; await page.mouse.move(grip.x + grip.width / 2, y); await page.mouse.down(); await page.mouse.move(box.x + box.width * to, y, { steps: 5 }); await page.mouse.up(); };
  await page.getByRole('button', { name: 'Выделить кусок' }).click(); await pull('Начало куска', .4); await pull('Конец куска', .6); await pull('Начало куска', .4);
  await page.screenshot({ path: 'artifacts/tests/screens/trim-part.png' });
  await page.getByRole('button', { name: 'Вырезать кусок' }).click();
  await expect(page.getByTestId('trim-length')).toContainText('станет');
  // Dragging the waveform moves the playhead and leaves the cut alone.
  const length = await page.getByTestId('trim-length').textContent(), head = async () => { const line = (await page.getByTestId('trim-playhead').boundingBox())!; return (line.x + line.width / 2 - box.x) / box.width; };
  await page.mouse.move(box.x + box.width * .8, y); await page.mouse.down(); await page.mouse.move(box.x + box.width * .05, y, { steps: 5 }); expect(await head()).toBeCloseTo(.05, 1); await page.mouse.up();
  await expect.poll(head).toBeLessThan(.08); expect(await page.getByTestId('trim-length').textContent()).toBe(length);
  await page.getByRole('button', { name: 'Готово' }).click();
  await page.mouse.move(box.x + 1, y); await page.mouse.down(); await page.mouse.move(box.x + box.width * .1, y, { steps: 5 }); await page.mouse.up();
  await page.screenshot({ path: 'artifacts/tests/screens/trim-cut.png' });
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect.poll(async () => Math.abs(Number(await wave.getAttribute('aria-valuemax')) - before * .7)).toBeLessThan(before * .02);
  await expect(page.getByTestId('trimmed')).toContainText('Вырезано'); await page.waitForTimeout(2800); await page.screenshot({ path: 'artifacts/tests/screens/trim-player.png' });
  await open(); await page.getByRole('button', { name: 'Вернуть всё' }).click(); await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect.poll(async () => Number(await wave.getAttribute('aria-valuemax'))).toBe(before);
  await expect(page.getByTestId('trimmed')).toHaveCount(0);
});

test('a part can be picked with a button and fits a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await ready(page); await openPlayer(page);
  await page.getByRole('button', { name: 'Меню плеера' }).click(); await page.getByRole('button', { name: /Обрезать трек/ }).click();
  await page.getByRole('button', { name: 'Выделить кусок' }).click(); await page.waitForTimeout(500);
  await expect(page.getByRole('slider', { name: 'Начало куска' })).toBeVisible();
  expect(await page.getByTestId('trim-editor').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'artifacts/tests/screens/trim-narrow.png' });
  await page.getByRole('button', { name: 'Оставить только его' }).click();
  await expect(page.getByTestId('trim-length')).toContainText('станет');
});
