import { test, expect } from '@playwright/test';
import { ready } from '../helpers';

test('mobile mini-player seeks by touch and advances while the full player is closed', async ({ page }) => {
  await ready(page);
  const mini = page.getByTestId('mini-player');
  const title = await mini.locator('strong').innerText();
  const slider = mini.getByRole('slider');
  const duration = Number(await slider.getAttribute('aria-valuemax'));
  const box = (await slider.boundingBox())!;
  const point = (fraction: number) => ({ x: box.x + box.width * fraction, y: box.y + box.height / 2 });
  const pointer = await page.context().newCDPSession(page);
  await pointer.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(.2)] });
  await pointer.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(.7)] });
  await pointer.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const elapsed = () => slider.getAttribute('aria-valuenow').then(Number);
  await expect.poll(async () => Math.abs(await elapsed() - duration * .7)).toBeLessThan(2);
  await expect(mini.locator('strong')).toHaveText(title);
  const start = await elapsed();
  const width = () => mini.locator('.fill').evaluate(node => node.getBoundingClientRect().width);
  const initialWidth = await width();
  await mini.getByRole('button', { name: 'Воспроизвести', exact: true }).click();
  await expect.poll(elapsed).toBeGreaterThan(start);
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect.poll(width).toBeGreaterThan(initialWidth);
});
