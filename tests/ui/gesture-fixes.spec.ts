import { test, expect } from '@playwright/test';
import { ready, openPlayer } from './helpers';
test('swiping the mini player animates the complete card and an upward swipe opens the player', async ({ page }) => {
  await ready(page); const mini = page.getByTestId('mini-player');
  const title = await mini.locator('strong').textContent(), box = (await mini.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 30); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 110, box.y + 30, { steps: 6 }); await page.mouse.up();
  await expect(page.locator('.mini-outgoing')).toHaveCount(1);
  expect(await page.locator('.mini-outgoing button').count()).toBe(4);
  await expect(mini.locator('strong')).not.toHaveText(title!);
  await expect(page.locator('.mini-outgoing')).toHaveCount(0);
  await page.mouse.move(box.x + 85, box.y + 35); await page.mouse.down(); await page.mouse.move(box.x + 85, box.y - 40, { steps: 6 }); await page.mouse.up();
  await expect(page.getByTestId('player')).toBeVisible(); await expect(page.getByRole('navigation')).toHaveCount(0);
});
test('released player artwork keeps its swipe position without snapping to the center', async ({ page }) => {
  await ready(page); await openPlayer(page); const art = page.getByTestId('track-artwork'), box = (await art.boundingBox())!;
  await art.evaluate(node => { const observer = new MutationObserver(() => { const outgoing = node.querySelector('.outgoing'); if (outgoing) { (window as any).__releaseX = outgoing.getBoundingClientRect().x; observer.disconnect(); } }); observer.observe(node, { childList: true }); });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 100, box.y + box.height / 2, { steps: 8 });
  const before = (await art.locator('.current').boundingBox())!; await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as any).__releaseX)).not.toBeUndefined();
  const after = await page.evaluate(() => (window as any).__releaseX as number);
  expect(Math.abs(after - before.x)).toBeLessThan(35);
  await expect(art.locator('.outgoing')).toHaveCount(0); await expect(page.getByRole('navigation')).toHaveCount(0);
});

test('sheet follows the handle, settles a small drag, and can be grabbed again', async ({page}) => {
  await ready(page);
  await openPlayer(page);
  await page.getByRole('button', {name:'Меню плеера'}).click();
  const sheet = page.getByRole('dialog'), handle = sheet.locator('.handle-area');
  await handle.click({trial:true});
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 12, {steps:3});
  await expect(sheet).toHaveAttribute('data-dragging-down','');
  await page.mouse.up();
  await expect(sheet).not.toHaveAttribute('data-dragging-down','');
  await expect(sheet).toBeVisible();
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 80, {steps:6}); await page.mouse.up();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('player')).toBeVisible();
});

test('returning a partial player drag preserves the overlay and respects reduced motion', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await ready(page); await openPlayer(page);
  const player = page.getByTestId('player'), art = await page.getByTestId('track-artwork').boundingBox();
  const x = art!.x + art!.width / 2, y = art!.y + art!.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x,y + 25,{steps:3});
  await expect(player).toHaveAttribute('data-dragging-down','');
  await page.mouse.up();
  expect(await player.evaluate(node => (node as HTMLElement).style.translate)).toBe('');
  await expect(player).toBeVisible();
});
