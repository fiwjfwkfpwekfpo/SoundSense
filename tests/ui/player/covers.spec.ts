import { test, expect } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { ready, openPlayer } from '../helpers';
import { createData } from '../../../src/mock/data';

const LARGE = 'https://i1.sndcdn.com/artworks-test-t500x500.jpg', SMALL = 'https://i1.sndcdn.com/artworks-test-t300x300.jpg';
const picture = (color: string) => ({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/></svg>` });

async function open(page: Page) {
  const tracks = createData().tracks.map(track => ({ ...track, artwork: { ...track.artwork, url: LARGE } }));
  await page.addInitScript(tracks => localStorage.setItem('ss_library_v1', JSON.stringify({ tracks, playlists: [] })), tracks);
  await ready(page);
  await openPlayer(page);
  return { cover: page.getByTestId('track-artwork').locator('.current .cover img'), backdrop: page.getByTestId('player').locator('.backdrop .cover img').first() };
}

test('the player cover uses the thumbnail while the large image fails, then recovers', async ({ page }) => {
  let online = false;
  await page.route(LARGE, route => online ? route.fulfill(picture('green')) : route.abort('connectionreset'));
  await page.route(SMALL, route => route.fulfill(picture('red')));
  const { cover, backdrop } = await open(page);
  await expect(backdrop).toHaveAttribute('src', SMALL);
  await expect(cover).toHaveAttribute('src', SMALL);
  await expect(cover).toHaveClass(/\bdecoded\b/);
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(cover).toHaveAttribute('src', LARGE);
});

test('the player background uses the large image when the thumbnail fails', async ({ page }) => {
  await page.route(LARGE, route => route.fulfill(picture('green')));
  await page.route(SMALL, route => route.abort('connectionreset'));
  const { cover, backdrop } = await open(page);
  await expect(cover).toHaveAttribute('src', LARGE);
  await expect(backdrop).toHaveAttribute('src', LARGE);
});

test('covers retry on their own after both images fail', async ({ page }) => {
  let online = false;
  const answer = (color: string) => (route: Route) => online ? route.fulfill(picture(color)) : route.abort('connectionreset');
  await page.route(LARGE, answer('green'));
  await page.route(SMALL, answer('red'));
  const { cover, backdrop } = await open(page);
  await expect(cover).toHaveCount(0);
  online = true;
  await expect(cover).toHaveAttribute('src', LARGE, { timeout: 16000 });
  await expect(backdrop).toHaveAttribute('src', /artworks-test/, { timeout: 16000 });
});

test('opening the player does not replay a track change that is already over', async ({ page }) => {
  await ready(page); await openPlayer(page);
  const player = page.getByTestId('player'), title = player.getByRole('heading'), first = await title.getAttribute('aria-label');
  await player.getByRole('button', { name: 'Следующий трек', exact: true }).click();
  await expect(title).not.toHaveAttribute('aria-label', first!);
  await expect(player.locator('.outgoing')).toHaveCount(0);
  await player.getByRole('button', { name: 'Свернуть плеер' }).click(); await expect(player).toHaveCount(0);
  const replayed = page.evaluate(() => new Promise<boolean>(resolve => {
    const observer = new MutationObserver(() => { if (document.querySelector('[data-testid="player"] .outgoing')) { observer.disconnect(); resolve(true); } });
    observer.observe(document.body, { childList: true, subtree: true }); setTimeout(() => { observer.disconnect(); resolve(false); }, 800);
  }));
  await openPlayer(page);
  expect(await replayed).toBe(false);
});
