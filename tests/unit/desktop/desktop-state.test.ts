import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createStateStore } from '../../../desktop/storage/state.mjs';

const KEY = 'ss_library_v2';
let root = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ss-state-')); mkdirSync(join(root, 'data/state'), { recursive: true }); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const open = () => createStateStore({ data: join(root, 'data'), config: join(root, 'config') });
const library = async () => (await open().read() as Record<string, string>)[KEY];
const file = () => join(root, 'data/state', `${KEY}.json`), copy = () => join(root, 'data/backup', `${KEY}.json`);

it('gives a damaged or lost library back from its copy', async () => {
  writeFileSync(file(), '{"tracks":[1]}'); expect(await library()).toBe('{"tracks":[1]}');
  for (const damage of [() => writeFileSync(file(), '{"tracks":[1'), () => writeFileSync(file(), '\0\0\0\0'), () => writeFileSync(file(), ''), () => rmSync(file())]) {
    damage(); expect(await library()).toBe('{"tracks":[1]}'); expect(readFileSync(file(), 'utf8')).toBe('{"tracks":[1]}');
  }
  expect(existsSync(join(root, 'data/backup', `${KEY}.damaged`))).toBe(true);
});
it('renews the copy once a day', async () => {
  writeFileSync(file(), '{"a":1}'); await open().read(); writeFileSync(file(), '{"a":2}'); await open().read(); expect(readFileSync(copy(), 'utf8')).toBe('{"a":1}');
  const old = Date.now() / 1000 - 90_000; utimesSync(copy(), old, old); await open().read(); expect(readFileSync(copy(), 'utf8')).toBe('{"a":2}');
});
it('does not bring back what was removed, and leaves other keys alone', async () => {
  writeFileSync(file(), '{"a":1}'); writeFileSync(join(root, 'data/state/ss_player_v2.json'), '{'); const store = open(); await store.read(); await store.remove(KEY);
  expect(await open().read()).toEqual({ ss_player_v2: '{' });
});
it('restores damaged settings, which live in another folder', async () => {
  const settings = join(root, 'config/settings.json'); mkdirSync(join(root, 'config')); writeFileSync(settings, '{"language":"ru"}'); await open().read();
  writeFileSync(settings, '{"lang'); expect(await open().read()).toEqual({ ss_settings_v1: '{"language":"ru"}' }); expect(readFileSync(settings, 'utf8')).toBe('{"language":"ru"}');
});
