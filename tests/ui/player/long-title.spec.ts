import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openPlayer, ready } from '../helpers';

const long = 'Nolove - ОБМАНУЛИ МЕНЯ (feat. Somebody Else, Another Artist) [slowed + reverb] prod. by Very Long Producer Name';
async function renamed(page: Page, title = long) {
  await ready(page);
  await page.evaluate(async title => {
    const module = '/src/mock/data.ts', { createData } = await import(module), track = createData().tracks.find((item: { id: string }) => item.id === 'track-1');
    localStorage.setItem('ss_library_v1', JSON.stringify({ tracks: [{ ...track, title }], playlists: createData().playlists, history: [] }));
  }, title);
  await page.reload(); await page.getByTestId('mini-player').click({ trial: true }); await openPlayer(page);
}
const title = (page: Page) => page.getByTestId('player').getByRole('heading');
const whole = (page: Page) => title(page).evaluate(node => { const text = node.querySelector('[data-title-text]')!; return text.scrollHeight <= text.clientHeight + 1 && node.scrollHeight <= node.clientHeight + 1; });

test('a tap shows a long title whole, another one folds it back', async ({ page }) => {
  await renamed(page); const player = page.getByTestId('player');
  expect(await whole(page)).toBe(false);
  await title(page).tap(); await expect.poll(() => whole(page)).toBe(true); await page.waitForTimeout(400);
  await page.screenshot({ path: 'artifacts/tests/screens/title-expanded.png' });
  // Nothing is pushed out of the screen or laid over the title.
  const heading = (await title(page).boundingBox())!, artist = (await player.locator('.artist').boundingBox())!, queue = (await player.locator('.queue-link').boundingBox())!;
  expect(heading.y + heading.height).toBeLessThanOrEqual(artist.y + 1); expect(queue.y + queue.height).toBeLessThanOrEqual(915);
  expect((await player.getByTestId('track-artwork').boundingBox())!.width).toBeGreaterThan(130);
  await title(page).tap(); await expect.poll(() => whole(page)).toBe(false);
  // The next track starts folded.
  await title(page).tap(); await expect.poll(() => whole(page)).toBe(true);
  await player.getByRole('button', { name: 'Следующий трек', exact: true }).click(); await expect(title(page)).not.toHaveAttribute('aria-label', long);
  await expect(player.locator('.title-motion.expanded')).toHaveCount(0);
});
test('a swipe that begins on the title still collapses the player', async ({ page }) => {
  await renamed(page); const box = (await title(page).boundingBox())!, x = box.x + 60, y = box.y + 20;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 200, { steps: 8 }); await page.mouse.up();
  await expect(page.getByTestId('player')).toHaveCount(0);
});
test('a title that fits is not clickable', async ({ page }) => {
  await renamed(page, 'Коротко'); await expect(title(page)).not.toHaveClass(/clipped/); await title(page).tap();
  await expect(page.locator('.title-motion.expanded')).toHaveCount(0);
});
test.describe('with a mouse', () => {
  test.use({ viewport: { width: 1200, height: 800 }, isMobile: false, hasTouch: false });
  test('a long title is in the tooltip and opens by a click and from the keyboard', async ({ page }) => {
    await renamed(page); await expect(title(page)).toHaveAttribute('title', long);
    await title(page).click(); await expect.poll(() => whole(page)).toBe(true); await expect(title(page)).not.toHaveAttribute('title');
    await page.waitForTimeout(400); await page.screenshot({ path: 'artifacts/tests/screens/title-expanded-wide.png' });
    await title(page).locator('[role=button]').press('Enter'); await expect.poll(() => whole(page)).toBe(false);
    await expect(title(page)).toHaveAttribute('title', long);
  });
});
