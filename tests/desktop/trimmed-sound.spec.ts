import { test, expect, _electron } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/*
 * What is really heard of trimmed tracks. Kept parts of the test files are a 300 Hz tone and cut
 * parts a 1000 Hz one, so any cut sound shows up in a recording of the player's output.
 */
const home = resolve('artifacts/tests/desktop-home'), RATE = 44100, LENGTH = 40;
const cuts: Record<string, [number, number][]> = { t1: [[0, 20], [24, 34]], t2: [[0, 34]], t3: [] };
function tone(id: string) {
  const count = RATE * LENGTH, file = Buffer.alloc(44 + count * 2);
  file.write('RIFF', 0); file.writeUInt32LE(36 + count * 2, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(RATE, 24); file.writeUInt32LE(RATE * 2, 28); file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) { const cut = cuts[id]!.some(([from, to]) => i >= from * RATE && i < to * RATE); file.writeInt16LE(Math.sin(2 * Math.PI * (cut ? 1000 : 300) * i / RATE) * 12000 | 0, 44 + i * 2); }
  writeFileSync(`${home}/${id}.wav`, file);
}
/** Runs in the page before the app: records the level of both tones at the way out of the audio graph. */
function record() {
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => AudioNode, log: [kept: number, cut: number][] = [], tapped = new Set<AudioNode>();
  Object.assign(window, { heard: log });
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] instanceof AudioDestinationNode && !tapped.has(this)) {
      tapped.add(this);
      const tap = (this.context as AudioContext).createScriptProcessor(512, 2, 1), rate = this.context.sampleRate;
      tap.onaudioprocess = ({ inputBuffer }) => {
        const samples = inputBuffer.getChannelData(0);
        const level = (frequency: number) => { let x = 0, y = 0; samples.forEach((sample, i) => { const angle = 2 * Math.PI * frequency * i / rate, window = .5 - .5 * Math.cos(2 * Math.PI * i / samples.length); x += sample * window * Math.cos(angle); y += sample * window * Math.sin(angle); }); return 4 * Math.hypot(x, y) / samples.length; };
        log.push([level(300), level(1000)]);
      };
      connect.call(this, tap); connect.call(tap, args[0]);
    }
    return connect.apply(this, args);
  } as typeof AudioNode.prototype.connect;
}

let app: ElectronApplication, page: Page;
test.beforeEach(async () => {
  rmSync(home, { recursive: true, force: true });
  const state = `${home}/data/soundsense/state`; mkdirSync(state, { recursive: true }); mkdirSync(`${home}/config/soundsense`, { recursive: true });
  const artwork = { seed: 1, variant: 'haze' }, ids = Object.keys(cuts); ids.forEach(tone);
  const put = (key: string, value: unknown) => writeFileSync(`${state}/${key}.json`, JSON.stringify(value));
  put('ss_library_v2', { tracks: ids.map(id => ({ id, title: id, artist: { id: 'a', name: 'A', artwork }, duration: LENGTH, sources: [{ kind: 'local', externalId: `file://${home}/${id}.wav` }], explicit: false, liked: true, likedAt: 5, downloaded: false, addedAt: 1, artwork })), playlists: [], recommendations: [], history: [] });
  put('ss_player_v2', { queue: ids.map((trackId, index) => ({ id: `queue-${index + 1}`, trackId })), currentIndex: 0, trackId: 't1', position: 0, playing: false, shuffle: false, repeat: 'off' });
  put('ss_trims_v1', { t1: cuts.t1, t2: cuts.t2 });
  writeFileSync(`${home}/config/soundsense/settings.json`, JSON.stringify({ onboardingDone: true, language: 'ru', autoUpdateCheck: false, crossfade: 0, normalize: false, charts: false, recommendations: false }));
  app = await _electron.launch({ executablePath: resolve('node_modules/electron/dist/electron'), args: ['--ozone-platform=headless', '--mute-audio', resolve('artifacts/desktop/app')],
    env: { ...process.env as Record<string, string>, SS_NO_INTEGRATION: '1', SS_FFMPEG: resolve('.toolchain/ffmpeg/ffmpeg'), XDG_CONFIG_HOME: `${home}/config`, XDG_DATA_HOME: `${home}/data`, XDG_CACHE_HOME: `${home}/cache` } });
  page = await app.firstWindow(); await page.addInitScript(record); await page.reload();
  await expect(page.getByRole('heading', { name: 'Главная', exact: true })).toBeVisible();
});
test.afterEach(async () => { await app.close(); rmSync(home, { recursive: true, force: true }); });

const playing = () => page.evaluate(() => navigator.mediaSession.metadata?.title);
/** Blocks (12 ms each) in which the kept and the cut tone were heard since the last call. A dropout under load is a click with a little of every tone, not a cut part. */
const heard = () => page.evaluate(() => (window as unknown as { heard: [number, number][] }).heard.splice(0)).then(log => ({ kept: log.filter(([kept]) => kept > .1).length, cut: log.filter(([kept, cut]) => cut > .05 && cut > kept).length }));

test('cut parts are never heard: at the start, in the middle, on the next track and on repeat', async () => {
  await page.locator('[data-testid=player-bar] .art, [data-testid=mini-player] .info').first().click();
  const player = page.getByTestId('player'); await expect(player).toBeVisible();
  // A busy page must not let anything through either, nor one that hangs for a moment.
  await page.evaluate(() => { let count = 0; setInterval(() => { const until = performance.now() + (++count % 4 ? 100 : 700); while (performance.now() < until); }, 400); });
  await player.getByRole('button', { name: 'Воспроизвести', exact: true }).first().click();
  await expect.poll(playing, { timeout: 25000 }).toBe('t2');
  const first = await heard(); expect(first.kept).toBeGreaterThan(600); expect(first.cut).toBe(0);
  const repeat = player.getByRole('button', { name: /^Повтор/ }); await repeat.click(); await repeat.click();
  await page.waitForTimeout(14000);
  expect(await playing()).toBe('t2');
  const repeated = await heard(); expect(repeated.kept).toBeGreaterThan(900); expect(repeated.cut).toBe(0);
});
