import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLibrary } from '../../../../src/core/library/library';
import { createTrims } from '../../../../src/core/library/trims';
import { createSettings } from '../../../../src/core/settings/settings';
import { createSync } from '../../../../src/core/sync/engine';
import type { OpenEndpoint, SyncConnection } from '../../../../src/core/sync/engine';
import type { Track } from '../../../../src/core/types';

/** The same numbers for the same seed, so that a failure can be repeated: SS_SEED=17 npm test -- sync-random */
function numbers(seed: number) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const ids = Array.from({ length: 8 }, (_, i) => `t${i}`), track = (id: string): Track => ({ id, title: `Title ${id}`, artist: { id: `a-${id}`, name: 'Artist', artwork: { seed: 1, variant: 'terrain' } }, duration: 200, sources: [{ kind: 'sc', externalId: id }], explicit: false, liked: false, downloaded: false, addedAt: 1, artwork: { seed: 1, variant: 'terrain' } }) as Track;

/** Devices meet in memory; one that is offline neither answers nor is told about it. */
function network() {
  const devices = new Map<string, (connection: SyncConnection) => void>(), offline = new Set<string>(), links: { ends: string[]; close(): void }[] = [], owner = (id: string) => id.split('-').at(-1)!;
  const open: OpenEndpoint = async id => {
    if (offline.has(owner(id))) throw new Error('offline'); let accept: (connection: SyncConnection) => void = () => {}; devices.set(id, connection => accept(connection));
    return { onConnection(listener) { accept = listener; }, close() { devices.delete(id); }, async connect(target) {
      const remote = devices.get(target); if (!remote || offline.has(owner(id)) || offline.has(owner(target))) throw new Error('peer-unavailable');
      let alive = true; const closers: (() => void)[] = [], handlers: ((message: unknown) => void)[][] = [[], []], close = () => { if (!alive) return; alive = false; for (const closer of closers) closer(); };
      const side = (mine: number, peer: string): SyncConnection => ({ peer, send(message) { if (!alive) return; const text = JSON.stringify(message); setTimeout(() => { if (alive) for (const handler of handlers[1 - mine]!) handler(JSON.parse(text)); }, 5); }, onMessage(listener) { handlers[mine]!.push(listener); }, onClose(listener) { closers.push(listener); }, close });
      links.push({ ends: [owner(id), owner(target)], close }); setTimeout(() => { if (alive) remote(side(1, id)); }, 5); return side(0, target);
    } };
  };
  return { open, setOnline(id: string, online: boolean) { if (online) offline.delete(id); else { offline.add(id); for (const link of links) if (link.ends.includes(id)) link.close(); } } };
}
// HMAC runs on real threads, outside the fake time: a small job queued after it tells that it is done.
const settle = async (ms: number, step = 100) => { for (let spent = 0; spent < ms; spent += step) { await vi.advanceTimersByTimeAsync(step); for (let turn = 0; turn < 6; turn++) { await crypto.subtle.digest('SHA-256', new Uint8Array(1)); await new Promise(resolve => setImmediate(resolve)); } } };

async function run(seed: number) {
  const random = numbers(seed), pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!, net = network(), done: string[] = [];
  const make = (name: string) => {
    // Names of playlists come from the time the app was started.
    vi.advanceTimersByTime(60_000);
    let copy = new Map<string, string>(); const skew = Math.floor((random() - .5) * 3 * 86_400_000), values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    const start = () => {
      const library = createLibrary(storage), trims = createTrims(library, storage), settings = createSettings({ language: 'ru', crossfade: 3 }, storage); library.addTracks(ids.map(track));
      const sync = createSync({ library, settings, trims, storage, syncedSettings: () => ['language', 'crossfade'], open: net.open, device: { name, kind: 'desktop' }, now: () => Date.now() + skew, replace: (id, version) => library.replaceTrack!(id, version, version.replacedAt) });
      return { library, trims, settings, sync };
    };
    const running = start(); running.library.flush();
    return { name, ...running, id: running.sync.getSnapshot().device.id, start, saved() { copy = new Map(values); }, restore() { values.clear(); for (const [key, value] of copy) values.set(key, value); } };
  };
  const devices = ['A', 'B', 'C'].map(make), online = new Set(devices); type Device = typeof devices[number];
  for (const joining of devices.slice(1)) { await devices[0]!.sync.showCode(); await settle(200); const joined = joining.sync.join((devices[0]!.sync.getSnapshot().linking as { code: string }).code); await settle(3000); await joined; expect(joining.sync.getSnapshot().linked).toBe(true); }
  await settle(12_000);
  const lists = ({ library }: Device) => library.getSnapshot().playlists.filter(item => item.kind === 'playlist');
  const actions: Record<string, (device: Device) => void> = {
    like: ({ library }) => library.setLiked(pick(ids), true), unlike: ({ library }) => library.setLiked(pick(ids), false),
    create: ({ library, name }) => { library.createPlaylist(`${name}${Math.floor(random() * 100)}`); }, add: device => { const list = pick(lists(device)); if (list) device.library.addToPlaylist(list.id, pick(ids)); }, take: device => { const list = pick(lists(device)); if (list?.trackIds.length) device.library.removeFromPlaylist(list.id, pick(list.trackIds)); }, drop: device => { const list = pick(lists(device)); if (list && random() < .4) device.library.deletePlaylist(list.id); },
    trim: ({ trims }) => trims.set(pick(ids), random() < .3 ? [] : [[0, 1 + Math.floor(random() * 50)]]), setting: ({ settings }) => settings.set('crossfade', Math.floor(random() * 12)),
    leave: device => { online.delete(device); net.setOnline(device.id, false); }, restart: device => { device.library.flush(); device.sync.dispose(); device.library.dispose(); Object.assign(device, device.start()); },
    // What was not on the disk yet is lost.
    kill: device => { device.saved(); device.sync.dispose(); device.library.dispose(); device.restore(); Object.assign(device, device.start()); },
    back: device => { online.add(device); net.setOnline(device.id, true); device.sync.nudge(); },
  };
  for (let step = 0; step < 40; step++) { const device = pick(devices), name = pick(Object.keys(actions)); done.push(`${device.name}.${name}`); actions[name]!(device); await settle(random() < .5 ? 100 : 800); }
  for (const device of devices) actions.back!(device);
  await settle(45_000, 500);
  const seen = ({ library, trims, settings }: Device) => ({ liked: library.getSnapshot().playlists[0]!.trackIds, playlists: Object.fromEntries(library.getSnapshot().playlists.filter(item => item.kind === 'playlist').map(item => [item.id, [item.title, ...item.trackIds]])), trims: trims.getSnapshot(), crossfade: settings.getSnapshot().crossfade });
  const [first, ...others] = devices.map(seen); for (const other of others) expect(other, `seed ${seed}: ${done.join(', ')}`).toEqual(first);
  for (const device of devices) device.sync.dispose();
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { vi.useRealTimers(); });
const seeds = process.env.SS_SEED ? [Number(process.env.SS_SEED)] : Array.from({ length: Number(process.env.SS_RUNS ?? 6) }, (_, i) => i + 1);
it('three devices that edit everything, apart and together, end up the same', async () => { for (const seed of seeds) await run(seed); }, 600_000);

/** Likes only, with right clocks: whatever happens to the computers in between, what the user did last is what stays. */
async function lastWord(seed: number) {
  const random = numbers(seed), pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!, net = network(), done: string[] = [], expected = new Map<string, boolean>();
  const make = (name: string) => {
    const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    const start = () => { const library = createLibrary(storage), settings = createSettings({ language: 'ru' }, storage); library.addTracks(ids.map(track)); return { library, sync: createSync({ library, settings, storage, syncedSettings: () => [], open: net.open, device: { name, kind: 'desktop' } }) }; };
    const running = start(); return { name, values, ...running, id: running.sync.getSnapshot().device.id, start };
  };
  const devices = ['Phone', 'PC', 'Laptop'].map(make); type Device = typeof devices[number];
  for (const joining of devices.slice(1)) { await devices[0]!.sync.showCode(); await settle(200); const joined = joining.sync.join((devices[0]!.sync.getSnapshot().linking as { code: string }).code); await settle(3000); await joined; }
  const again = (device: Device, change = () => {}) => { device.library.flush(); device.sync.dispose(); device.library.dispose(); change(); Object.assign(device, device.start()); };
  const edit = (device: Device, key: string, change: (value: any) => void) => () => { const value = JSON.parse(device.values.get(key)!); change(value); device.values.set(key, JSON.stringify(value)); };
  const like = (liked: boolean) => (device: Device) => { const id = pick(ids); if (!!device.library.getTrack(id)!.liked === liked) return; device.library.setLiked(id, liked); expected.set(id, liked); done.push(id); };
  const actions: Record<string, (device: Device) => void> = {
    like: like(true), unlike: like(false), leave: device => net.setOnline(device.id, false), back: device => { net.setOnline(device.id, true); device.sync.nudge(); }, restart: device => again(device),
    // The time of a like is written down differently, in the stamps or in the library.
    update: device => again(device, edit(device, 'ss_sync_v1', value => { for (const item of Object.values<any>(value.meta.likes)) if (!item[2]) item[1] = 'old'; })),
    settle: device => again(device, edit(device, 'ss_library_v2', value => { for (const item of value.tracks) if (item.liked) item.likedAt -= 1000; })),
  };
  for (let step = 0; step < 40; step++) { const device = pick(devices), name = pick(Object.keys(actions)); done.push(`${device.name}.${name}`); actions[name]!(device); await settle(1200, 200); if (random() < .3) vi.advanceTimersByTime(3_600_000); }
  for (const device of devices) actions.back!(device);
  // A device that failed to reach the server waits up to a minute; then all of them are opened once more.
  await settle(70_000, 500); for (const device of devices) device.sync.nudge();
  await settle(20_000, 500);
  const wanted = [...expected].filter(([, liked]) => liked).map(([id]) => id).sort();
  for (const device of devices) { expect(device.library.getSnapshot().tracks.filter(item => item.liked).map(item => item.id).sort(), `seed ${seed}, ${device.name}: ${done.join(', ')}`).toEqual(wanted); device.sync.dispose(); }
}
it('a like is what the user made of it last, whatever computers do meanwhile', async () => { for (const seed of seeds) await lastWord(seed); }, 600_000);
