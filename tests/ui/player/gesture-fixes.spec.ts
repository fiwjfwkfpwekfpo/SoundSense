import { test, expect } from '@playwright/test';
import { ready, openPlayer } from '../helpers';
import { createData } from '../../../src/mock/data';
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
const motionPresets = {
  smooth: 'stack', spring: 'zoom', retro: 'slide', minimal: 'crossfade', snappy: 'slide', off: 'none',
} as const;

for (const [preset, effect] of Object.entries(motionPresets)) {
  test.describe(`player cover gestures with ${preset} motion`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(preset => localStorage.setItem('ss_settings_v1', JSON.stringify({
        onboardingDone: true, appearanceMotion: preset,
      })), preset);
      await ready(page);
      await openPlayer(page);
      await expect(page.getByTestId('track-artwork')).toHaveAttribute('data-effect', effect);
      await expect.poll(() => page.getByTestId('player').evaluate(node => getComputedStyle(node).transform)).toBe('none');
    });

    test('left and right releases move both covers on the first frame and remove the old cover', async ({ page }) => {
      const player = page.getByTestId('player'), art = page.getByTestId('track-artwork');
      await page.clock.install();
      await page.clock.pauseAt(new Date(Date.now() + 1000));
      for (const direction of [-1, 1]) {
        const oldTitle = await player.getByRole('heading').getAttribute('aria-label');
        const origin = (await art.boundingBox())!;
        const x = origin.x + origin.width / 2, y = origin.y + origin.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step++) {
          await page.clock.runFor(12);
          await page.mouse.move(x + direction * step * 11.5, y);
        }
        const frames = await art.evaluateHandle(node => ({
          result: new Promise<{
            release: number; old?: number; next: number; width: number; unclipped: boolean;
          }>(resolve => {
            const offset = (element: Element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41;
            const onRelease = () => {
              const release = offset(node.querySelector('.current')!);
              // Register after the player processes the release, so its spring updates first.
              window.addEventListener('pointerup', () => requestAnimationFrame(() => {
                const outgoing = node.querySelector('.outgoing');
                resolve({
                  release, old: outgoing ? offset(outgoing) : undefined,
                  next: offset(node.querySelector('.current')!), width: node.clientWidth,
                  unclipped: getComputedStyle(node).overflow === 'visible',
                });
              }), { once: true });
            };
            window.addEventListener('pointerup', onRelease, { capture: true, once: true });
          }),
        }));
        await page.mouse.up();
        await page.clock.runFor(17);
        const sample = await frames.evaluate(({ result }) => result);
        await frames.dispose();
        expect(sample.release * direction).toBeGreaterThan(80);
        if (preset === 'off') {
          expect(sample.old).toBeUndefined();
          expect(sample.next).toBe(0);
        } else {
          expect(sample.old).toBeDefined();
          expect((sample.old! - sample.release) * direction).toBeGreaterThan(0);
          expect(Math.abs(sample.next - sample.old!)).toBeCloseTo(sample.width, 1);
          expect(sample.unclipped).toBe(true);
        }
        await page.clock.runFor(800);
        await expect(player.getByRole('heading')).not.toHaveAttribute('aria-label', oldTitle!);
        await expect(art.locator('.outgoing')).toHaveCount(0);
        await expect.poll(() => art.locator('.current').evaluate(node =>
          new DOMMatrixReadOnly(getComputedStyle(node).transform).m41)).toBe(0);
      }
    });

    test('downward drags move only the artwork and collapse from its dragged position', async ({ page }) => {
      const player = page.getByTestId('player'), art = page.getByTestId('track-artwork');
      const current = art.locator('.current'), heading = player.getByRole('heading');
      const start = (await current.boundingBox())!, panel = await player.boundingBox(), title = await heading.boundingBox();
      const x = start.x + start.width / 2, y = start.y + start.height / 2;
      for (const distance of [30, 138]) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + distance, { steps: 6 });
        expect(await player.evaluate(node => ({ transform: getComputedStyle(node).transform, translate: getComputedStyle(node).translate })))
          .toEqual({ transform: 'none', translate: 'none' });
        expect(await player.boundingBox()).toEqual(panel);
        expect(await heading.boundingBox()).toEqual(title);
        const dragged = (await current.boundingBox())!;
        expect(dragged.y).toBeGreaterThan(start.y + distance * .7);
        expect(dragged.width).toBeLessThan(start.width);
        expect(dragged.height).toBeLessThan(dragged.width);
        if (distance < 120) {
          await page.mouse.up();
          await expect.poll(async () => {
            const settled = (await current.boundingBox())!;
            return Math.max(Math.abs(settled.y - start.y), Math.abs(settled.height - start.height));
          }).toBeLessThan(.05);
          await expect(player).toBeVisible();
        } else {
          const flight = await player.evaluateHandle(node => ({
            result: new Promise<{ x: number; y: number; width: number; height: number } | null>(resolve => {
              const observer = new MutationObserver(() => {
                const clone = document.querySelector('.shared-flight .current');
                if (clone) { observer.disconnect(); resolve(clone.getBoundingClientRect().toJSON()); }
                else if (!node.isConnected) { observer.disconnect(); resolve(null); }
              });
              observer.observe(document.body, { childList: true, subtree: true });
            }),
          }));
          await page.mouse.up();
          const from = await flight.evaluate(({ result }) => result);
          await flight.dispose();
          if (preset === 'off') expect(from).toBeNull();
          else {
            expect(from!.x).toBeCloseTo(dragged.x, 1);
            expect(from!.y).toBeCloseTo(dragged.y, 1);
            expect(from!.width).toBeCloseTo(dragged.width, 1);
            expect(from!.height).toBeCloseTo(dragged.height, 1);
          }
          await expect(player).toHaveCount(0);
          await expect(page.getByTestId('mini-player')).toBeVisible();
          await expect(page.locator('.shared-flight')).toHaveCount(0);
        }
      }
    });
  });
}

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
  await page.mouse.up();
  expect(await page.getByTestId('track-artwork').locator('.current').evaluate(node => new DOMMatrixReadOnly(getComputedStyle(node).transform).m42)).toBe(0);
  await expect(player).toBeVisible();
});

test('the cover can finish its swipe before playback publishes the track change', async ({ page }) => {
  const track = createData().tracks[1]!;
  await page.addInitScript(track => {
    track.artwork.url = location.origin + '/swipe-cover.svg';
    localStorage.setItem('ss_library_v1', JSON.stringify({ tracks: [track], playlists: [] }));
  }, track);
  let deliverImage!: () => void;
  const imagePending = new Promise<void>(resolve => { deliverImage = resolve; });
  await page.route('**/swipe-cover.svg', async route => {
    await imagePending;
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="blue"/></svg>',
    });
  });
  await page.route('**/src/mock/player.ts*', async route => {
    const response = await route.fetch();
    const module = (await response.text()).replace('export function createPlayer(', 'function createPlayer(');
    await route.fulfill({ response, body: `${module}
      export function createPlayerWithDelayedNext(...args) {
        const player = createPlayer(...args);
        return { ...player, next: () => window.addEventListener('test:select-next', () => player.next(), { once: true }) };
      }
      export { createPlayerWithDelayedNext as createPlayer };
    ` });
  });
  await ready(page);
  await openPlayer(page);
  const player = page.getByTestId('player'), art = page.getByTestId('track-artwork');
  const box = (await art.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 86, y, { steps: 6 });
  const departed = await art.evaluateHandle(node => ({
    result: new Promise<boolean>(resolve => {
      const observer = new MutationObserver(() => {
        if (node.querySelector('.outgoing')) { observer.disconnect(); resolve(true); }
      });
      observer.observe(node, { childList: true });
    }),
  }));
  await page.mouse.up();
  expect(await departed.evaluate(({ result }) => result)).toBe(true);
  await departed.dispose();
  await expect(art.locator('.outgoing')).toHaveCount(0);
  await expect.poll(() => art.locator('.current').evaluate(node =>
    new DOMMatrixReadOnly(getComputedStyle(node).transform).m41)).toBe(0);
  await expect(player.getByRole('heading')).toHaveAttribute('aria-label', 'Полутона');
  const incoming = art.locator('.current .cover');
  await expect(incoming).toHaveAttribute('data-artwork-key', /swipe-cover\.svg$/);
  await expect(incoming.locator('svg')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('test:select-next')));
  await expect(player.getByRole('heading')).toHaveAttribute('aria-label', 'Как ты там?');
  const settled = await incoming.boundingBox();
  deliverImage();
  await expect(incoming.locator('img')).toHaveClass(/\bdecoded\b/);
  expect(await incoming.boundingBox()).toEqual(settled);
  await expect(art.locator('.outgoing')).toHaveCount(0);
});

test('touch drag moves the cover down and collapses the player', async ({ page }) => {
  await ready(page);
  await openPlayer(page);
  const player = page.getByTestId('player'), art = page.getByTestId('track-artwork').locator('.current');
  const box = (await art.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 135 }] });
  expect((await art.boundingBox())!.y).toBeGreaterThan(box.y + 100);
  expect(await player.evaluate(node => getComputedStyle(node).transform)).toBe('none');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(player).toHaveCount(0);
});

test('a wide desktop keeps the lyrics pane open during an upward artwork drag', async ({ page }, testInfo) => {
  const desktop = await page.context().browser()!.newContext({
    baseURL: testInfo.project.use.baseURL, viewport: { width: 1200, height: 900 },
  });
  try {
    const window = await desktop.newPage();
    await window.addInitScript(() => {
      const state: Record<string, string> = { ss_settings_v1: JSON.stringify({ onboardingDone: true }) };
      Object.assign(globalThis, { soundsenseDesktop: { platform: 'linux', onFlush() {}, state: {
        read: async () => ({ ...state }),
        write: async (key: string, value: string) => { state[key] = value; },
        remove: async (key: string) => { delete state[key]; },
      } } });
    });
    await window.goto('/?demo=1');
    const bar = window.getByTestId('player-bar');
    await bar.getByRole('button', { name: 'Открыть плеер' }).first().click();
    const player = window.getByTestId('player'), cover = window.getByTestId('track-artwork').locator('.current');
    await expect(player.locator('.lyrics-pane')).toBeVisible();
    await expect.poll(() => player.evaluate(node => getComputedStyle(node).transform)).toBe('none');
    const box = (await cover.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x, y - 116, { steps: 7 });
    await window.mouse.up();
    await expect(player.locator('.lyrics-pane')).toBeVisible();
    await expect.poll(async () => Math.abs((await cover.boundingBox())!.y - box.y)).toBeLessThan(.05);
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x, y + 136, { steps: 7 });
    await window.mouse.up();
    await expect(player).toHaveCount(0);
    await expect(bar).toBeVisible();
  } finally { await desktop.close(); }
});

test('a double tap on the cover toggles the like with a heart over the cover', async ({ page }) => {
  await ready(page); await openPlayer(page);
  const player = page.getByTestId('player'), art = page.getByTestId('track-artwork');
  const like = player.locator('.side-actions button[aria-pressed]');
  const before = await like.getAttribute('aria-pressed');
  const box = (await art.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const heading = await player.getByRole('heading').getAttribute('aria-label');
  await page.mouse.dblclick(x, y);
  await expect(like).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
  await expect(page.getByTestId('cover-like-burst')).toHaveAttribute('data-liked', before === 'true' ? 'false' : 'true');
  await expect(page.getByTestId('cover-like-burst')).toHaveCount(0);
  await expect(player.getByRole('heading')).toHaveAttribute('aria-label', heading!);
  await page.mouse.dblclick(x, y);
  await expect(like).toHaveAttribute('aria-pressed', before!);
  await page.mouse.click(x, y); await page.waitForTimeout(400); await page.mouse.click(x, y);
  await expect(like).toHaveAttribute('aria-pressed', before!);
});
