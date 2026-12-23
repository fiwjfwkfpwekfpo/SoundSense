import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { goTab, openPlayer, ready, settingsTab } from '../helpers';

/** Counters live on the page: `calls` by name, `timers` with the one-second intervals that are running. */
async function instrument(page: Page, settings: Record<string, unknown> = {}, patch = '') {
  await page.route('**/src/main.ts*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/\bmount\(App,/, 'window.__patch(api); mount(App,') });
  });
  await page.addInitScript(({ settings, patch }) => {
    localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone: true, ...settings }));
    const test = window as any, calls: Record<string, number> = test.calls = {}, timers = test.timers = new Set<number>();
    const count = test.count = (name: string) => { calls[name] = (calls[name] ?? 0) + 1; };
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => { count(`frame:${callback.name}`); return request(callback); };
    const every = window.setInterval.bind(window), stop = window.clearInterval.bind(window);
    window.setInterval = ((run: () => void, ms: number) => { const id = every(run, ms); if (ms === 1000) timers.add(id); return id; }) as typeof setInterval;
    window.clearInterval = ((id: number) => { timers.delete(id); stop(id); }) as typeof clearInterval;
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    test.hide = (value: boolean) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
    test.frames = (n: number) => new Promise<void>(resolve => { const next = () => { if (n-- > 0) request(next); else resolve(); }; next(); });
    test.__patch = (api: any) => { test.api = api; new Function('api', 'count', patch)(api, count); };
  }, { settings, patch });
}
const calls = (page: Page, name: string) => page.evaluate(name => (window as any).calls[name] ?? 0, name) as Promise<number>;
const frames = (page: Page, n: number) => page.evaluate(n => (window as any).frames(n), n);
const hide = (page: Page, value: boolean) => page.evaluate(value => (window as any).hide(value), value);
const play = (page: Page) => page.evaluate(() => { (window as any).api.player.toggle(); });
const beats = `api.library.getRhythm = async () => { count('rhythm'); return Uint8Array.from({ length: 20 * 600 }, (_, i) => i % 10 === 0 ? 250 : 20); };`;

test('beat visuals draw no frames without a rhythm to follow', async ({ page }) => {
  await instrument(page, { beatPulse: true, beatParticles: true }, `api.library.getRhythm = async () => { count('rhythm'); return undefined; };`);
  await ready(page); await openPlayer(page); await play(page);
  await expect.poll(() => calls(page, 'rhythm')).toBeGreaterThan(0);
  await frames(page, 10);
  const before = await calls(page, 'frame:tick');
  await frames(page, 30);
  expect(await calls(page, 'frame:tick') - before).toBe(0);
});

test('beat visuals keep their colour and rhythm through clock ticks and library changes', async ({ page }) => {
  await instrument(page, { beatPulse: true, beatParticles: true }, `${beats}
    const read = window.getComputedStyle.bind(window);
    window.getComputedStyle = (node, pseudo) => { if (node.classList?.contains('beat')) count('colour'); return read(node, pseudo); };`);
  await ready(page); await openPlayer(page); await play(page);
  const glow = page.locator('.beat .glow');
  await expect.poll(() => glow.evaluate(node => Number((node as HTMLElement).style.opacity))).toBeGreaterThan(0);
  const colour = await calls(page, 'colour'), ticks = await calls(page, 'frame:tick'), rhythm = await calls(page, 'rhythm');
  await frames(page, 40);
  expect(await calls(page, 'frame:tick') - ticks).toBeGreaterThan(20);
  expect(await calls(page, 'colour') - colour).toBeLessThanOrEqual(1);
  await page.getByTestId('player').locator('.side-actions button[aria-pressed]').click();
  await frames(page, 5);
  expect(await calls(page, 'rhythm')).toBe(rhythm);
});

test('the spark canvas is cleared once and then left alone', async ({ page }) => {
  await instrument(page, { beatPulse: true, beatParticles: true }, `
    api.library.getRhythm = async () => { count('rhythm'); return new Uint8Array(20 * 600).fill(90); };
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) { if (this.canvas.parentElement?.classList.contains('beat')) count('clear'); return clear.apply(this, args); };`);
  await ready(page); await openPlayer(page); await play(page);
  await expect(page.locator('.beat canvas')).toBeVisible();
  await expect.poll(() => calls(page, 'frame:tick')).toBeGreaterThan(5);
  await frames(page, 30);
  expect(await calls(page, 'clear')).toBeLessThanOrEqual(1);
});

for (const signal of ['document', 'window']) test(`beat visuals stop with a hidden ${signal} and resume`, async ({ page }) => {
  await instrument(page, { beatPulse: true }, beats);
  await ready(page); await openPlayer(page); await play(page);
  await expect.poll(() => calls(page, 'frame:tick')).toBeGreaterThan(5);
  const set = (value: boolean) => signal === 'document' ? hide(page, value) : page.evaluate(value => window.dispatchEvent(new Event(value ? 'app:window-hidden' : 'app:window-shown')), value);
  await set(true); await frames(page, 3);
  const before = await calls(page, 'frame:tick');
  await frames(page, 30);
  expect(await calls(page, 'frame:tick')).toBe(before);
  await set(false);
  await expect.poll(() => calls(page, 'frame:tick')).toBeGreaterThan(before + 5);
});

const covers = `
  api.liveCovers = { find: async () => { count('find'); return '/pending-cover.mp4'; } };
  HTMLMediaElement.prototype.play = function () { if (this.classList.contains('live')) count('play'); return Promise.resolve(); };
  HTMLMediaElement.prototype.pause = function () { if (this.classList.contains('live')) count('pause'); };`;

test('a live cover survives likes and settings changes of the same track', async ({ page }) => {
  await page.route('**/pending-cover.mp4', () => {});
  await instrument(page, { liveCovers: true }, covers);
  await ready(page); await openPlayer(page);
  const video = page.locator('video.live');
  await expect(video).toBeAttached();
  await video.evaluate(node => { (node as any).kept = true; });
  await page.getByTestId('player').locator('.side-actions button[aria-pressed]').click();
  await page.evaluate(() => (window as any).api.settings.set('showTranslation', true));
  await page.waitForTimeout(700);
  expect(await calls(page, 'find')).toBe(1);
  expect(await video.evaluate(node => (node as any).kept)).toBe(true);
});

test('a hidden app pauses the live cover and looks up the next one only when it is back', async ({ page }) => {
  await page.route('**/pending-cover.mp4', () => {});
  await instrument(page, { liveCovers: true }, covers);
  await ready(page); await openPlayer(page);
  await expect(page.locator('video.live')).toBeAttached();
  await hide(page, true);
  await expect.poll(() => calls(page, 'pause')).toBeGreaterThan(0);
  const plays = await calls(page, 'play');
  await page.evaluate(() => (window as any).api.player.next());
  await page.waitForTimeout(800);
  expect(await calls(page, 'find')).toBe(1);
  expect(await calls(page, 'play')).toBe(plays);
  await hide(page, false);
  await expect.poll(() => calls(page, 'find')).toBe(2);
  await expect.poll(() => calls(page, 'play')).toBeGreaterThan(plays);
});

test('the sync tab runs its clock only while a pairing code counts down', async ({ page }) => {
  await instrument(page, {}, `
    const listeners = new Set();
    let state = { linked: false, connecting: false, device: { id: 'd', name: 'Test', kind: 'web' }, devices: [], categories: {} };
    const set = next => { state = { ...state, ...next }; listeners.forEach(listener => listener(state)); };
    api.sync = { getSnapshot: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      async showCode() { set({ linking: { code: 'K7M29QXP', until: Date.now() + 300000 } }); }, stopCode() { set({ linking: undefined }); } };`);
  await ready(page);
  const running = () => page.evaluate(() => (window as any).timers.size);
  const before = await running();
  await goTab(page, 'Настройки'); await settingsTab(page, 'Синхронизация');
  await expect(page.getByTestId('sync')).toBeVisible();
  expect(await running()).toBe(before);
  await page.getByRole('button', { name: 'Показать код', exact: true }).click();
  await expect.poll(running).toBe(before + 1);
  const left = page.locator('.pairing small');
  await expect(left).toHaveText(/^[45]:\d\d$/);
  const shown = await left.innerText();
  await expect(left).not.toHaveText(shown);
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect.poll(running).toBe(before);
});

test('position ticks are not drawn while the window is hidden and the clock catches up when it is shown', async ({ page }) => {
  await instrument(page, {}, `const subscribe = api.player.subscribe; window.publish = [];
    api.player.subscribe = listener => { window.publish.push(listener); return subscribe(listener); };`);
  await ready(page);
  const slider = page.getByTestId('mini-player').getByRole('slider');
  const writes = (hidden: boolean) => page.evaluate(async hidden => {
    const test = window as any, player = test.api.player, state = player.getSnapshot(), node = document.querySelector('[data-testid="mini-progress"] .fill')!;
    window.dispatchEvent(new Event(hidden ? 'app:window-hidden' : 'app:window-shown'));
    let count = 0; const observer = new MutationObserver(list => { count += list.length; }); observer.observe(node, { attributes: true });
    for (let i = 1; i <= 10; i++) { test.publish.forEach((listener: any) => listener({ ...state, position: 20 + i * .08 })); await test.frames(1); }
    observer.disconnect(); return count;
  }, hidden);
  expect(await writes(false)).toBeGreaterThanOrEqual(10);
  expect(await writes(true)).toBeLessThanOrEqual(1);
  await page.evaluate(() => { (window as any).api.player.seek(120); window.dispatchEvent(new Event('app:window-shown')); });
  await expect(slider).toHaveAttribute('aria-valuenow', '120');
});

test('download progress does not refilter the library', async ({ page }) => {
  await instrument(page, {}, `
    const listeners = new Set(), entry = { id: 'track-2', manual: false, state: 'complete', progress: 1, bytes: 10 };
    const at = progress => ({ entries: [entry, { id: 'track-3', state: 'downloading', progress, bytes: 0 }], bytes: 10, limit: 0 });
    api.offline = { getSnapshot: () => at(0), subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
    window.progress = value => listeners.forEach(listener => listener(at(value)));
    window.finish = () => listeners.forEach(listener => listener({ entries: [entry, { ...entry, id: 'track-3' }], bytes: 20, limit: 0 }));
    for (const track of api.library.getSnapshot().tracks) { const value = track.downloaded; Object.defineProperty(track, 'downloaded', { configurable: true, enumerable: true, get() { count('read'); return value; } }); }`);
  await ready(page); await goTab(page, 'Библиотека');
  const card = page.getByTestId('library-downloaded');
  await expect(card).toBeVisible();
  const before = await calls(page, 'read'), text = await card.innerText();
  expect(before).toBeGreaterThan(0);
  for (const value of [.2, .4, .6, .8]) { await page.evaluate(value => (window as any).progress(value), value); await frames(page, 2); }
  expect(await calls(page, 'read')).toBe(before);
  await page.evaluate(() => (window as any).finish());
  await expect(card).not.toHaveText(text);
});

test('the scrub shadow of the waveform is drawn on the first scrub', async ({ page }) => {
  await instrument(page);
  await ready(page); await openPlayer(page);
  const wave = page.getByTestId('waveform'), ghost = wave.locator('.ghost canvas');
  await expect.poll(() => wave.locator('.bars > canvas').evaluate(node => (node as HTMLCanvasElement).width)).toBeGreaterThan(400);
  const painted = () => ghost.evaluate(node => { const canvas = node as HTMLCanvasElement; return canvas.width > 400 && canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some(value => value > 0); });
  expect(await painted()).toBe(false);
  const box = (await wave.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 60, y, { steps: 4 });
  await expect(wave.locator('.ghost')).toBeVisible();
  expect(await painted()).toBe(true);
  await page.mouse.up();
  await expect(wave.locator('.ghost')).toBeHidden();
});

test('the trace overlay draws frames only for the open beat graph', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ss_trace_v1', JSON.stringify({ clock: true, beat: false, hud: true })));
  await instrument(page, { debugTools: true });
  await ready(page);
  await expect(page.locator('.trace-hud')).toBeVisible();
  await frames(page, 20);
  expect(await calls(page, 'frame:draw')).toBe(0);
});

test('a recording notes what still runs after the app is hidden, and a refresh shows it on the debug screen', async ({ page }) => {
  await instrument(page, { debugTools: true });
  await ready(page); await goTab(page, 'Настройки'); await settingsTab(page, 'Дебаг');
  const open = () => page.getByRole('button', { name: 'Диагностика и журнал', exact: true }).click();
  await open();
  const resources = page.locator('[data-resources]');
  await expect(resources).toContainText(/Элементов: \d+/);
  await resources.getByRole('button', { name: 'Обновить', exact: true }).click();
  await expect(resources).toContainText(/Кадров от скриптов за секунду: 0/);
  await page.getByRole('button', { name: 'Начать запись', exact: true }).click();
  await hide(page, true);
  const entry = () => page.evaluate(() => (window as any).api.diagnostics.getSnapshot().find((item: any) => item.scope === 'profile' && item.event === 'hidden')?.data);
  await expect.poll(entry).toMatchObject({ hidden: true, frameRequests: 0, videosPlaying: 0 });
});
