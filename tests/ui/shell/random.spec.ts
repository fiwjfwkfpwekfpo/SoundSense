import { expect, test } from '@playwright/test';
import { actualApp, ready } from '../helpers';

/** The app itself, without its demo mode and without a network: every service fails. */
const library = { playlists: [{ id: 'playlist-1', title: 'Mix', trackIds: ['t1', 't2', 't3'], artwork: { seed: 1, variant: 'haze' }, kind: 'playlist' }], tracks: Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: `Track ${i}`, artist: { id: `a${i % 7}`, name: `Artist ${i % 7}`, artwork: { seed: i, variant: 'orbit' } }, duration: 60 + i, sources: [{ kind: ['sc', 'ya', 'ytm'][i % 3], externalId: String(i) }], explicit: false, liked: i % 2 === 0, likedAt: i, downloaded: false, addedAt: i, artwork: { seed: i, variant: 'terrain' } })) };

/** The same numbers for the same seed, so that a failure can be repeated: SS_SEED=17 npm run test:ui -- random */
function numbers(seed: number) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const seeds = process.env.SS_SEED ? [Number(process.env.SS_SEED)] : Array.from({ length: Number(process.env.SS_RUNS ?? 3) }, (_, i) => i + 1), STEPS = Number(process.env.SS_STEPS ?? 60);
for (const mode of ['demo', 'offline'] as const) for (const seed of seeds) test(`nothing breaks from ${STEPS} random actions, ${mode}, seed ${seed}`, async ({ page }) => {
  test.setTimeout(20_000 + STEPS * 400);
  const random = numbers(seed), pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!, done: string[] = [], errors: string[] = [];
  page.on('pageerror', error => { if (page.url() !== 'about:blank') errors.push(`${error.message}\n${error.stack?.split('\n').slice(1, 6).join('\n')}`); }); page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()); });
  page.on('dialog', dialog => void dialog.dismiss()); page.on('filechooser', () => {}); await page.context().route(url => url.hostname !== '127.0.0.1', route => route.abort()); await page.context().routeWebSocket('**/*', socket => socket.close());
  if (random() < .5) await page.setViewportSize({ width: 1200, height: 800 });
  const open = async () => { if (mode === 'demo') { await ready(page); return; } await page.addInitScript(value => { if (!localStorage.getItem('ss_library_v2')) localStorage.setItem('ss_library_v2', value); }, JSON.stringify(library)); await actualApp(page); };
  await open();
  for (let step = 0; step < STEPS; step++) {
    const roll = random();
    if (roll < .75) {
      // Only what a finger could reach: on the screen and not under something else.
      const target = await page.evaluate(part => {
        const list = [...document.querySelectorAll<HTMLElement>('button, a, input, select, textarea, [role=slider], [role=tab], [role=option], [role=switch]')].flatMap(node => { const { x, y, width, height } = node.getBoundingClientRect(), at = [x + width / 2, y + height / 2] as const, top = document.elementFromPoint(...at); return width && height && top && (node === top || node.contains(top)) ? [{ at, name: `${node.getAttribute('aria-label') ?? node.innerText ?? node.tagName}`.trim().slice(0, 40).replace(/\s+/g, ' ') }] : []; });
        return list[Math.floor(part * list.length)];
      }, random()).catch((error: Error) => { if (/navigation/.test(error.message)) return undefined; throw error; });
      if (target) { done.push(target.name); await page.mouse.click(...target.at, { button: random() < .06 ? 'right' : 'left', delay: random() < .05 ? 600 : 0 }); }
    } else if (roll < .83) { const key = pick(['Escape', 'Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'KeyL', 'Control+KeyF', 'Control+ArrowRight', 'Control+ArrowLeft', 'Tab', 'Enter']); done.push(key); await page.keyboard.press(key); }
    else if (roll < .93) { const size = page.viewportSize()!, from = [random() * size.width, random() * size.height] as const, to = [random() * size.width, random() * size.height] as const; done.push('drag'); await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 4 }); await page.mouse.up(); }
    else if (roll < .97) { done.push('scroll'); await page.mouse.wheel(0, (random() - .4) * 3000); }
    else { done.push('back'); await page.goBack({ timeout: 1000 }).catch(() => {}); if (!page.url().startsWith('http://127.0.0.1')) await open(); }
    if (random() < .3) await page.waitForTimeout(random() * 300);
    expect(errors, done.join(' › ')).toEqual([]);
  }
  await expect(page.locator('#app > *').first(), done.join(' › ')).toBeVisible();
});
