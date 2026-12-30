import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibrary } from '../../../../src/core/library/library';
import { createSettings } from '../../../../src/core/settings/settings';
import { createSync } from '../../../../src/core/sync/engine';
import type { OpenEndpoint, SyncConnection, SyncEndpoint } from '../../../../src/core/sync/engine';
import { digest, fingerprint, newerHere, normalizeCode, pairingCode, remoteWins, stamp } from '../../../../src/core/sync/merge';
import type { PlayerState, Track } from '../../../../src/core/types';
import { createTrims } from '../../../../src/core/library/trims';
import { createStats } from '../../../../src/core/library/stats';

const track = (id: string, kind: 'sc' | 'local' = 'sc'): Track => ({ id, title: `Title ${id}`, artist: { id: `a-${id}`, name: `Artist ${id}`, artwork: { seed: 1, variant: 'terrain' } }, duration: 200, sources: [{ kind, externalId: id }], explicit: false, liked: false, downloaded: false, addedAt: 1, artwork: { seed: 1, variant: 'terrain' } } as Track);

/** A signalling server and WebRTC in memory: messages are JSON-copied and delivered asynchronously. */
function network() {
  const endpoints = new Map<string, { accept(connection: SyncConnection): void }>();
  const deaths = new Map<string, (() => void)[]>();
  let dials = 0;
  const pairs: { a: string; b: string; close(): void; mute(): void }[] = [];
  let blocked = false;
  const destroyed = new Set<string>();
  const pair = (a: string, b: string): [SyncConnection, SyncConnection] => {
    type Side = SyncConnection & { link(value: Side): void; deliver(message: unknown): void; shut(): void; mute(): void };
    const make = (peer: string): Side => { const listeners: ((message: unknown) => void)[] = [], closers: (() => void)[] = []; let other: Side; let open = true, muted = false;
      const self: Side = { peer, link(value: Side) { other = value; }, mute() { muted = true; }, deliver(message: unknown) { if (open && !muted) for (const listener of listeners) listener(message); },
        send(message: unknown) { if (muted) return; const copy = JSON.parse(JSON.stringify(message)); setTimeout(() => other.deliver(copy), 1); },
        onMessage(listener: (message: unknown) => void) { listeners.push(listener); }, onClose(listener: () => void) { closers.push(listener); },
        shut() { if (!open) return; open = false; for (const closer of closers) closer(); }, close() { self.shut(); other.shut(); } };
      return self; };
    const left = make(b), right = make(a); left.link(right); right.link(left);
    pairs.push({ a, b, close: () => left.close(), mute: () => { left.mute(); right.mute(); } });
    return [left, right];
  };
  const open: OpenEndpoint = async id => {
    if (endpoints.has(id)) throw new Error('unavailable-id');
    destroyed.delete(id);
    let accept: (connection: SyncConnection) => void = () => {};
    endpoints.set(id, { accept: connection => accept(connection) });
    const endpoint: SyncEndpoint = {
      async connect(target) { dials++; const remote = endpoints.get(target); if (blocked || destroyed.has(id) || !remote) throw new Error('peer-unavailable'); const [mine, theirs] = pair(id, target); setTimeout(() => remote.accept(theirs), 1); return mine; },
      onConnection(listener) { accept = listener; },
      onClose(listener) { deaths.set(id, [...(deaths.get(id) ?? []), listener]); },
      close() { endpoints.delete(id); },
    };
    return endpoint;
  };
  return {
    open, endpoints,
    /** The signalling identity is destroyed (what PeerJS does on a fatal server error). */
    kill(id: string) { for (const link of pairs) if (link.a === id || link.b === id) link.close(); endpoints.delete(id); destroyed.add(id); for (const listener of deaths.get(id) ?? []) listener(); deaths.delete(id); },
    /** Every open connection silently stops delivering (no close event) and nobody can dial. */
    partition() { blocked = true; for (const link of pairs) link.mute(); },
    heal() { blocked = false; },
    dials: () => dials,
  };
}
function memory(values = new Map<string, string>()) { const writes: string[] = []; return { values, writes, getItem: (key: string) => values.get(key) ?? null, setItem(key: string, value: string) { writes.push(key); values.set(key, value); } }; }
function device(name: string, net: ReturnType<typeof network>, tracks: Track[] = [], extra: { storage?: ReturnType<typeof memory>; now?: () => number; defaults?: Record<string, string | number | boolean>; subscribePlayer?: (listener: () => void) => () => void } = {}) {
  const { defaults, ...options } = extra, library = createLibrary(extra.storage), settings = createSettings({ language: 'ru', fontSize: 100, crossfade: 3, onboardingDone: false, ...defaults }, extra.storage);
  if (tracks.length) library.addTracks(tracks);
  const played: { id: string; position: number }[] = [], trims = createTrims(library, extra.storage);
  let now: { track: Track; position: number; playing: boolean } | null = null;
  const sync = createSync({ library, settings, trims, syncedSettings: () => ['language', 'fontSize', 'crossfade', ...Object.keys(defaults ?? {})], open: net.open, device: { name, kind: 'desktop' }, ...options,
    replace: (id, version) => library.replaceTrack!(id, version, version.replacedAt),
    nowPlaying: () => now, play: (value, position) => played.push({ id: value.id, position }) });
  return { library, settings, trims, sync, played, setNow(value: typeof now) { now = value; } };
}
// HMAC checks run on the real crypto thread pool, outside fake time: give them real turns too.
const realTick = async () => { await crypto.subtle.digest('SHA-256', new Uint8Array(1)); await new Promise(resolve => setImmediate(resolve)); };
const settle = async (ms = 3000, step = 50) => { for (let spent = 0; spent < ms; spent += step) { await vi.advanceTimersByTimeAsync(step); for (let turn = 0; turn < 6; turn++) await realTick(); } };


async function link(a: Pick<ReturnType<typeof device>, 'sync'>, b: Pick<ReturnType<typeof device>, 'sync'>) {
  await a.sync.showCode(); await settle(100);
  const joined = b.sync.join((a.sync.getSnapshot().linking as { code: string }).code); await settle(); await joined;
}
const endpointOf = (net: ReturnType<typeof network>, value: ReturnType<typeof device>) => [...net.endpoints.keys()].find(id => id.endsWith(`-${value.sync.getSnapshot().device.id}`))!;

describe('sync merge rules', () => {
  it('stamps new and changed items, keeps unchanged ones, leaves tombstones', () => {
    const first = stamp(undefined, new Map([['a', 1], ['b', 2]]), 100);
    expect(first.a![0]).toBe(1); // existing data never beats a real edit elsewhere
    const second = stamp(first, new Map([['a', 1], ['c', 3]]), 200);
    expect(second.a).toBe(first.a); expect(second.c).toEqual([200, fingerprint(3)]); expect(second.b).toEqual([200, '', 1]);
  });
  it('newer wins, ties are decided the same way on both sides', () => {
    expect(remoteWins([1, 'a'], [2, 'a'])).toBe(true);
    expect(remoteWins([2, 'a'], [1, 'b'])).toBe(false);
    expect(remoteWins([2, 'a'], [2, 'b'])).toBe(!remoteWins([2, 'b'], [2, 'a']));
    expect(newerHere({ x: [5, 'a'], y: [1, 'a'] }, { x: [4, 'a'], y: [3, 'b'] })).toEqual(['x']);
    expect(digest({ a: [1, 'x'] })).toBe(digest({ a: [1, 'x'] }));
  });
  it('pairing codes avoid look-alike characters and accept a dash', () => {
    const code = pairingCode();
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(normalizeCode(`${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`)).toBe(code);
    expect(normalizeCode('ABCD-EF0')).toBeNull();
  });
});

describe('device sync', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('shares cuts, their changes and their removal, but not those of local files', async () => {
    const net = network(), a = device('PC', net, [track('one'), track('file', 'local')]), b = device('Phone', net);
    a.trims.set('one', [[0, 5], [50, 70]]); a.trims.set('file', [[1, 2]]);
    await link(a, b); expect(b.trims.getSnapshot()).toEqual({ one: [[0, 5], [50, 70]] });
    b.trims.set('one', [[50, 70]]); await settle(); expect(a.trims.get('one')).toEqual([[50, 70]]);
    a.trims.set('one', []); await settle(); expect(b.trims.get('one')).toEqual([]); expect(a.trims.get('file')).toEqual([[1, 2]]);
    a.sync.dispose(); b.sync.dispose();
  });
  it('links with a code, merges both libraries and pushes later edits both ways', async () => {
    const net = network();
    const pc = device('PC', net, [track('1'), track('2'), track('9', 'local')]), phone = device('Phone', net, [track('3')]);
    pc.library.setLiked('1', true); pc.library.setLiked('9', true); phone.library.setLiked('3', true);
    const list = pc.library.createPlaylist('Road'); pc.library.addToPlaylist(list, '2'); pc.library.addToPlaylist(list, '9');
    pc.settings.set('crossfade', 6); phone.settings.set('crossfade', 1);
    await pc.sync.showCode(); await settle(100);
    const linking = pc.sync.getSnapshot().linking;
    if (!linking || !('code' in linking)) throw new Error('no code');
    const joined_phone = phone.sync.join(linking.code); await settle(); await joined_phone;

    expect(pc.sync.getSnapshot().devices.map(value => [value.name, value.online])).toEqual([['Phone', true]]);
    // Union of likes; the local-only file is never sent.
    expect(phone.library.getTrack('1')?.liked).toBe(true);
    expect(phone.library.getTrack('9')).toBeUndefined();
    expect(pc.library.getTrack('3')?.liked).toBe(true);
    expect(phone.library.getSnapshot().playlists.find(value => value.id === list)?.trackIds).toEqual(['2']);
    // The joining device takes the group's settings.
    expect(phone.settings.getSnapshot().crossfade).toBe(6);

    phone.library.setLiked('1', false); phone.library.addToPlaylist(list, '3'); await settle();
    expect(pc.library.getTrack('1')?.liked).toBe(false);
    // The PC keeps its local file in the playlist, after the synced tracks.
    expect(pc.library.getSnapshot().playlists.find(value => value.id === list)?.trackIds).toEqual(['2', '3', '9']);
    pc.library.deletePlaylist(list); pc.settings.set('fontSize', 120); await settle();
    expect(phone.library.getSnapshot().playlists.some(value => value.id === list)).toBe(false);
    expect(phone.settings.getSnapshot().fontSize).toBe(120);
  });

  it('carries like times, so both devices order Liked the same and keep the earliest time', async () => {
    const net = network();
    const pc = device('PC', net, [track('1'), track('2')]), phone = device('Phone', net, [track('1')]);
    pc.library.setLiked('1', true); pc.library.setLiked('2', true);
    vi.advanceTimersByTime(60_000); phone.library.setLiked('1', true);
    const early = pc.library.getTrack('1')!.likedAt!;
    await pc.sync.showCode(); await settle(100);
    const linking = pc.sync.getSnapshot().linking;
    if (!linking || !('code' in linking)) throw new Error('no code');
    const joined = phone.sync.join(linking.code); await settle(); await joined; await settle();
    expect(phone.library.getTrack('1')?.likedAt).toBe(early);
    expect(phone.library.getTrack('2')?.likedAt).toBe(pc.library.getTrack('2')?.likedAt);
    const order = (value: typeof pc) => value.library.getSnapshot().playlists.find(list => list.id === 'liked')!.trackIds;
    expect(order(phone)).toEqual(order(pc));
  });

  it('spreads only likes the user removed; a like lost any other way comes back', async () => {
    const net = network();
    const pc = device('PC', net, [track('1'), track('2')]), phone = device('Phone', net);
    pc.library.setLiked('1', true); pc.library.setLiked('2', true);
    await pc.sync.showCode(); await settle(100);
    const linking = pc.sync.getSnapshot().linking;
    if (!linking || !('code' in linking)) throw new Error('no code');
    const joined = phone.sync.join(linking.code); await settle(); await joined;
    expect(phone.library.getTrack('2')?.liked).toBe(true);

    // Not a user action (a reimport, a load failure, a bug): nothing is sent and the like returns.
    phone.library.applyRemote?.({ liked: { add: [], remove: ['2'] } }); await settle();
    expect(pc.library.getTrack('2')?.liked).toBe(true);
    expect(phone.library.getTrack('2')?.liked).toBe(true);

    // The user removes it by hand: that removal reaches the other device.
    phone.library.setLiked('2', false); await settle();
    expect(pc.library.getTrack('2')?.liked).toBe(false);
    expect(phone.library.getTrack('2')?.liked).toBe(false);
    expect(pc.library.getTrack('1')?.liked).toBe(true);
  });

  it('catches up after being apart and continues playback from the other device', async () => {
    const net = network();
    const pc = device('PC', net, [track('1'), track('2')]), phone = device('Phone', net);
    await pc.sync.showCode(); await settle(100);
    const linking = pc.sync.getSnapshot().linking as { code: string };
    const joined_phone = phone.sync.join(linking.code); await settle(); await joined_phone;
    phone.sync.dispose(); await settle(); // phone goes away
    pc.library.setLiked('2', true); pc.library.recordPlay('1'); await settle();
    pc.setNow({ track: pc.library.getTrack('2')!, position: 30, playing: true });
    const again = device('Tablet', net);
    await pc.sync.showCode(); await settle(100);
    const joined_again = again.sync.join((pc.sync.getSnapshot().linking as { code: string }).code); await settle(); await joined_again;
    expect(again.library.getTrack('2')?.liked).toBe(true);
    expect(again.library.getSnapshot().history[0]).toBe('1');
    const playing = again.sync.getSnapshot().devices.find(value => value.name === 'PC')?.playing;
    expect(playing?.track.id).toBe('2');
    again.sync.continueFrom(again.sync.getSnapshot().devices.find(value => value.name === 'PC')!.id);
    expect(again.played[0]?.id).toBe('2'); expect(again.played[0]!.position).toBeGreaterThanOrEqual(30);
  });

  it('rejects a connection that does not know the group key, and an unlinked device leaves', async () => {
    const net = network();
    const pc = device('PC', net, [track('1')]), phone = device('Phone', net);
    await pc.sync.showCode(); await settle(100);
    const joined_phone = phone.sync.join((pc.sync.getSnapshot().linking as { code: string }).code); await settle(); await joined_phone;
    const pcId = pc.sync.getSnapshot().device.id, groupPeer = [...net.endpoints.keys()].find(id => id.endsWith(pcId))!;
    const intruder = await net.open('intruder');
    const connection = await intruder.connect(groupPeer);
    let closed = false; connection.onClose(() => { closed = true; });
    connection.send({ t: 'hello', id: 'evil', group: groupPeer.split('-')[1], nonce: 'n' });
    connection.send({ t: 'proof', mac: 'wrong' });
    connection.send({ t: 'items', collection: 'likes', entries: { 1: { m: [Date.now() + 1e9, '', 1] } }, tracks: [] });
    await settle();
    expect(pc.library.getTrack('1')).toBeDefined();
    expect(closed).toBe(true);
    pc.sync.unlink(phone.sync.getSnapshot().device.id); await settle();
    expect(phone.sync.getSnapshot().linked).toBe(false);
    expect(pc.sync.getSnapshot().devices).toEqual([]);
  });
});

describe('device sync under failures', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('reopens its signalling identity and reconnects after the server drops it', async () => {
    const net = network();
    const pc = device('PC', net, [track('1'), track('2')]), phone = device('Phone', net);
    await link(pc, phone);
    net.kill(endpointOf(net, phone)); await settle(1000);
    expect(pc.sync.getSnapshot().devices[0]!.online).toBe(false);
    pc.library.setLiked('2', true);
    await settle(90_000, 1000);
    expect(phone.library.getTrack('2')?.liked).toBe(true);
    expect(pc.sync.getSnapshot().devices[0]!.online).toBe(true);
  });

  it('notices a connection that went silent, drops it and catches up after the network is back', async () => {
    const net = network();
    const pc = device('PC', net, [track('1'), track('2')]), phone = device('Phone', net);
    await link(pc, phone);
    net.partition();
    pc.library.setLiked('1', true); await settle(1000);
    await settle(60_000, 1000);
    expect(pc.sync.getSnapshot().devices[0]!.online).toBe(false); // keep-alive gave up on the dead link
    expect(phone.sync.getSnapshot().devices[0]!.online).toBe(false);
    net.heal(); await settle(90_000, 1000);
    expect(phone.library.getTrack('1')?.liked).toBe(true);
    expect(pc.sync.getSnapshot().devices[0]!.online).toBe(true);
  });

  it('closes a connection that never finishes the handshake', async () => {
    const net = network();
    const pc = device('PC', net, [track('1')]), phone = device('Phone', net);
    await link(pc, phone);
    const intruder = await net.open('idle');
    const connection = await intruder.connect(endpointOf(net, pc));
    let closed = false; connection.onClose(() => { closed = true; });
    await settle(15_000, 500);
    expect(closed).toBe(true);
  });

  it('nudge() redials at once instead of waiting for the next retry', async () => {
    const net = network();
    const pc = device('PC', net, [track('1')]), phone = device('Phone', net);
    await link(pc, phone);
    net.partition(); await settle(60_000, 1000);
    net.heal(); pc.sync.nudge(); await settle(3000);
    expect(pc.sync.getSnapshot().devices[0]!.online).toBe(true);
  });
});

const liked = (value: ReturnType<typeof device>) => value.library.getSnapshot().tracks.filter(item => item.liked).map(item => item.id).sort();
const playlists = (value: ReturnType<typeof device>) => value.library.getSnapshot().playlists.filter(item => item.kind === 'playlist').map(item => ({ id: item.id, title: item.title, trackIds: item.trackIds })).sort((a, b) => a.id < b.id ? -1 : 1);

describe('sync keeps what the user has', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('follows the last action even when another device has its clock a year ahead', async () => {
    const net = network(), a = device('PC', net, [track('x')]), b = device('Phone', net, [track('x')], { now: () => Date.now() + 365 * 86_400_000 });
    await link(a, b);
    b.library.setLiked('x', true); await settle(); expect(liked(a)).toEqual(['x']);
    b.library.setLiked('x', false); await settle(); expect(liked(a)).toEqual([]);
    a.library.setLiked('x', true); await settle(); expect([liked(a), liked(b)]).toEqual([['x'], ['x']]);
    a.library.setLiked('x', false); await settle(); expect([liked(a), liked(b)]).toEqual([[], []]);
    const id = b.library.createPlaylist('Mix'); await settle();
    a.library.addToPlaylist(id, 'x'); await settle(); expect(playlists(b)[0]?.trackIds).toEqual(['x']);
    a.sync.dispose(); b.sync.dispose();
  });

  describe('a like removed on the phone while a computer was off stays removed', () => {
    const stored = (storage: ReturnType<typeof memory>) => JSON.parse(storage.values.get('ss_sync_v1')!) as { meta: { likes: Record<string, [number, string, 1?]> } };
    /** Linked, both hold the like, and then the computer is turned off. */
    async function apart() {
      const net = network(), storage = memory(), phone = device('Phone', net, [track('x'), track('y')]), pc = device('PC', net, [], { storage });
      phone.library.setLiked('x', true); phone.library.setLiked('y', true); await link(phone, pc); await settle(); expect(liked(pc)).toHaveLength(2);
      const off = (value: typeof pc) => { value.library.flush(); value.sync.dispose(); value.library.dispose(); };
      return { net, storage, phone, pc, off, on: () => device('PC', net, [], { storage }) };
    }
    it('after an update that changes how a like is written down', async () => {
      const { storage, phone, pc, off, on } = await apart(); off(pc);
      const saved = stored(storage); for (const stamp of Object.values(saved.meta.likes)) stamp[1] = fingerprint(1); storage.values.set('ss_sync_v1', JSON.stringify(saved));
      phone.library.setLiked('x', false); vi.advanceTimersByTime(86_400_000); await settle();
      const back = on(); await settle(20_000); expect([liked(phone), liked(back)]).toEqual([['y'], ['y']]); phone.sync.dispose(); back.sync.dispose();
    });
    it('when two computers agree on the time of the like before they hear from the phone', async () => {
      const { net, storage, phone, pc, off, on } = await apart(); off(pc);
      const library = JSON.parse(storage.values.get('ss_library_v2')!); for (const item of library.tracks) if (item.id === 'x') item.likedAt -= 5000; storage.values.set('ss_library_v2', JSON.stringify(library));
      const laptop = device('Laptop', net); await link(phone, laptop); await settle();
      phone.library.setLiked('x', false); phone.library.flush(); phone.sync.dispose(); vi.advanceTimersByTime(86_400_000);
      expect(phone.library.getTrack('x')?.liked).toBe(false); laptop.sync.dispose();
      const back = on(); await settle(20_000); const [time] = stored(storage).meta.likes.x!; expect(time).toBeLessThan(phone.library.userUnlikes!().x!); back.sync.dispose();
    });
    it('when the computer was turned off before it noted the removal', async () => {
      const { storage, phone, pc, off, on } = await apart(), before = storage.values.get('ss_sync_v1')!;
      phone.library.setLiked('x', false); await settle(); expect(liked(pc)).toEqual(['y']); off(pc); storage.values.set('ss_sync_v1', before); vi.advanceTimersByTime(86_400_000);
      const back = on(); await settle(20_000); expect([liked(phone), liked(back)]).toEqual([['y'], ['y']]); phone.sync.dispose(); back.sync.dispose();
    });
    it('when the library of the computer comes back from an older copy', async () => {
      const { storage, phone, pc, off, on } = await apart(); pc.library.flush(); const before = storage.values.get('ss_library_v2')!, meta = storage.values.get('ss_library_meta_v1')!;
      phone.library.setLiked('x', false); await settle(); off(pc); storage.values.set('ss_library_v2', before); storage.values.set('ss_library_meta_v1', meta); vi.advanceTimersByTime(86_400_000);
      const back = on(); await settle(20_000); expect([liked(phone), liked(back)]).toEqual([['y'], ['y']]); phone.sync.dispose(); back.sync.dispose();
    });
    it('when it is removed the very moment the computer sends its own version', async () => {
      const net = network(), phone = device('Phone', net, [track('x')]), pc = device('PC', net); phone.library.setLiked('x', true); await link(phone, pc); await settle(); expect(liked(pc)).toEqual(['x']);
      // Of two versions with one stamp the larger fingerprint wins.
      const now = phone.library.getTrack('x')!.likedAt!; let at = now - 5000; while (fingerprint(at) < fingerprint(now)) at--; pc.library.applyRemote!({ liked: { add: ['x'], remove: [], at: { x: at } } }); await settle(300);
      phone.library.setLiked('x', false); await settle(); expect([liked(phone), liked(pc)]).toEqual([[], []]); phone.sync.dispose(); pc.sync.dispose();
    });
    it('but a like given again on the computer afterwards wins', async () => {
      const { phone, pc, off, on } = await apart(); off(pc); phone.library.setLiked('x', false); vi.advanceTimersByTime(60_000); await settle();
      const back = on(); await settle(20_000); expect(liked(back)).toEqual(['y']); back.library.setLiked('x', true); await settle(); expect(liked(phone)).toContain('x');
      off(back); const again = on(); await settle(20_000); expect([liked(phone), liked(again)].map(list => list.length)).toEqual([2, 2]); phone.sync.dispose(); again.sync.dispose();
    });
  });

  it('asks for a playlist again when the app was killed before the library reached the disk', async () => {
    const net = network(), a = device('PC', net, [track('x'), track('y')]), storage = memory(), b = device('Phone', net, [], { storage });
    await link(a, b); b.library.flush(); const before = storage.values.get('ss_library_v2')!;
    const id = a.library.createPlaylist('Mix'); a.library.addToPlaylist(id, 'y'); a.library.setLiked('x', true); await settle();
    expect(playlists(b)).toHaveLength(1);
    b.sync.dispose(); b.library.dispose(); storage.values.set('ss_library_v2', before);
    const restarted = device('Phone', net, [], { storage }); await settle(20_000);
    expect(playlists(a)).toEqual([{ id, title: 'Mix', trackIds: ['y'] }]); expect(playlists(restarted)).toEqual(playlists(a));
    expect([liked(a), liked(restarted)]).toEqual([['x'], ['x']]);
    a.sync.dispose(); restarted.sync.dispose();
  });

  it('dials an absent device rarely, and coming back to the window does not pile up dials', async () => {
    const net = network(), a = device('PC', net, [track('x')]), b = device('Phone', net);
    await link(a, b); b.sync.dispose(); await settle(1000);
    let before = net.dials(); await vi.advanceTimersByTimeAsync(3_600_000); expect(net.dials() - before).toBeLessThanOrEqual(14);
    before = net.dials(); a.sync.nudge(); a.sync.nudge(); a.sync.nudge(); expect(net.dials() - before).toBe(1);
    a.sync.dispose();
  });

  it('neither rewrites its state nor reads the library when a setting that is not synced changes', async () => {
    const net = network(), storage = memory(), a = device('PC', net, [track('x')], { storage }), b = device('Phone', net);
    a.library.setLiked('x', true); await link(a, b); storage.writes.length = 0;
    const read = vi.spyOn(a.library.getSnapshot().tracks as Track[], 'filter');
    a.settings.set('onboardingDone', true); await settle(2000);
    expect(read).not.toHaveBeenCalled(); expect(storage.writes).not.toContain('ss_sync_v1');
    a.sync.dispose(); b.sync.dispose();
  });

  it.each(Array.from({ length: Number(process.env.SEEDS) || 12 }, (_, index) => index + 1))('three devices agree after lost connections and mixed edits (seed %i)', async seed => {
    let state = seed * 7919; const random = (count: number) => { state = Math.imul(state, 48271) % 0x7fffffff; return Math.abs(state) % count; };
    const net = network(), ids = Array.from({ length: 12 }, (_, index) => `t${index}`), skew = [0, 40 * 86_400_000, -3 * 86_400_000];
    // Playlist ids come from the time the library was opened.
    const all = skew.map((offset, index) => { vi.setSystemTime(Date.now() + 60_000); return device(`D${index}`, net, ids.map(id => track(id)), { now: () => Date.now() + offset }); });
    await link(all[0]!, all[1]!); await link(all[0]!, all[2]!);
    const removed = new Set<string>(), everLiked = new Set<string>();
    for (let step = 0; step < 40; step++) {
      const { library } = all[random(3)]!, id = ids[random(ids.length)]!, own = library.getSnapshot().playlists.filter(item => item.kind === 'playlist');
      const action = random(10);
      if (action < 4) { library.setLiked(id, true); everLiked.add(id); }
      else if (action < 5) { if (library.getTrack(id)!.liked) { library.setLiked(id, false); removed.add(id); } }
      else if (action < 6) library.createPlaylist(`P${step}`);
      else if (action < 7 && own.length) library.addToPlaylist(own[random(own.length)]!.id, id);
      else if (action < 8 && own.length) { const list = own[random(own.length)]!; if (random(3) || !list.trackIds.length) library.addToPlaylist(list.id, id); else library.removeFromPlaylist(list.id, list.trackIds[0]!); }
      else if (action < 9) net.partition();
      else net.heal();
      await settle(random(3) * 400, 100);
    }
    net.heal(); await settle(80_000, 1000);
    for (const value of all.slice(1)) { expect(liked(value)).toEqual(liked(all[0]!)); expect(playlists(value)).toEqual(playlists(all[0]!)); }
    for (const id of everLiked) if (!removed.has(id)) expect(liked(all[0]!)).toContain(id);
    for (const value of all) value.sync.dispose();
  }, 60_000);
});

describe('sync repairs', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('a setting that arrives with an update does not reset the choice made on another device', async () => {
    const net = network(), storage = memory(), a = device('PC', net, [], { defaults: { skipIntro: false } }), b = device('Phone', net, [], { storage });
    await link(a, b); a.settings.set('skipIntro', true); await settle();
    b.sync.dispose(); b.library.dispose(); await settle(1000);
    const updated = device('Phone', net, [], { storage, defaults: { skipIntro: false } }); await settle(20_000);
    expect(a.settings.getSnapshot().skipIntro).toBe(true); expect(updated.settings.getSnapshot().skipIntro).toBe(true);
    a.sync.dispose(); updated.sync.dispose();
  });

  it('a category turned on again brings what was changed meanwhile, in both directions', async () => {
    const net = network(), a = device('PC', net, [track('x'), track('y')]), b = device('Phone', net);
    await link(a, b); b.sync.setCategory('likes', false);
    a.library.setLiked('x', true); await settle(); expect(liked(b)).toEqual([]);
    b.library.addTracks([track('z')]); b.library.setLiked('z', true); await settle(); expect(liked(a)).toEqual(['x']);
    b.sync.setCategory('likes', true); await settle();
    expect(liked(b)).toEqual(['x', 'z']); expect(liked(a)).toEqual(['x', 'z']);
    a.sync.dispose(); b.sync.dispose();
  });

  it('tells what plays while it plays, follows a seek and does not depend on the other clock', async () => {
    const net = network(); let tell = () => {};
    const a = device('PC', net, [track('x'), track('y')], { now: () => Date.now() - 3_600_000, subscribePlayer: listener => { tell = listener; return () => {}; } }), b = device('Phone', net);
    await link(a, b);
    const play = async (id: string, from: number, seconds: number) => { for (let step = 0; step < seconds * 10; step++) { a.setNow({ track: a.library.getTrack(id)!, position: from + step / 10, playing: true }); tell(); await vi.advanceTimersByTimeAsync(100); } };
    const shown = () => b.sync.getSnapshot().devices[0]?.playing;
    await play('x', 0, 3); expect(shown()?.track.id).toBe('x');
    await play('y', 0, 3); expect(shown()?.track.id).toBe('y');
    await play('y', 120, 3); expect(shown()?.position).toBeGreaterThan(118);
    b.sync.continueFrom(a.sync.getSnapshot().device.id);
    expect(b.played[0]!.position).toBeGreaterThan(120); expect(b.played[0]!.position).toBeLessThan(126);
    a.sync.dispose(); b.sync.dispose();
  });

  it('keeps what both sides did to one playlist while they were apart', async () => {
    const net = network(), ids = ['1', '2', '3', '4', '5'], a = device('PC', net, ids.map(id => track(id))), b = device('Phone', net, ids.map(id => track(id)));
    await link(a, b); const id = a.library.createPlaylist('Road'); for (const item of ['1', '2', '3']) a.library.addToPlaylist(id, item); await settle();
    net.partition(); await settle(60_000, 1000);
    a.library.addToPlaylist(id, '4'); a.library.removeFromPlaylist(id, '1'); await settle(2000); b.library.addToPlaylist(id, '5'); b.library.removeFromPlaylist(id, '2'); await settle(2000);
    net.heal(); await settle(90_000, 1000);
    expect([...playlists(a)[0]!.trackIds].sort()).toEqual(['3', '4', '5']); expect(playlists(b)).toEqual(playlists(a));
    a.library.removeFromPlaylist(id, '5'); await settle(); expect(playlists(b)[0]!.trackIds).toEqual(playlists(a)[0]!.trackIds); expect(playlists(a)[0]!.trackIds).not.toContain('5');
    a.sync.dispose(); b.sync.dispose();
  });

  it('carries a replaced track over and never puts the old version back', async () => {
    const net = network(), a = device('PC', net, [track('x')]), b = device('Phone', net);
    a.library.setLiked('x', true); await link(a, b);
    a.library.replaceTrack!('x', { ...track('y'), title: 'Better' }); await settle();
    const found = (value: typeof a) => { const item = value.library.getTrack('x')!; return [item.title, item.sources.map(source => source.externalId), item.liked]; };
    expect(found(b)).toEqual(['Better', ['y'], true]);
    b.library.recordPlay('x'); await settle(); a.library.addTracks([track('x')]); b.library.addTracks([track('x')]); await settle();
    expect(found(a)).toEqual(['Better', ['y'], true]); expect(found(b)).toEqual(found(a));
    b.library.replaceTrack!('x', { ...track('z'), title: 'Best' }); await settle(); expect(found(a)).toEqual(['Best', ['z'], true]);
    a.sync.dispose(); b.sync.dispose();
  });

  it('a device removed from the group while it was off finds out when it is back', async () => {
    const net = network(), storage = memory(), a = device('PC', net, [track('x')]), b = device('Phone', net, [], { storage });
    await link(a, b); const id = b.sync.getSnapshot().device.id; b.sync.dispose(); await settle(1000);
    a.sync.unlink(id); await settle(3000); a.library.setLiked('x', true); await settle();
    const back = device('Phone', net, [], { storage }); await settle(30_000);
    expect(back.sync.getSnapshot().linked).toBe(false); expect(liked(back)).toEqual([]);
    a.sync.dispose(); back.sync.dispose();
  });

  it('refuses a setting of another type', async () => {
    const net = network(), a = device('PC', net, [], { defaults: { mixed: 'text' } }), b = device('Phone', net, [], { defaults: { mixed: 1 } });
    await link(a, b); a.settings.set('mixed', 'other'); await settle(); expect(b.settings.getSnapshot().mixed).toBe(1);
    a.sync.dispose(); b.sync.dispose();
  });
});

describe('listening stats sync', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.setSystemTime(new Date(2026, 11, 12, 12, 0)); });
  afterEach(() => { vi.useRealTimers(); });

  function statsDevice(name: string, net: ReturnType<typeof network>, rows: unknown[]) {
    const library = createLibrary(), settings = createSettings({ language: 'ru', fontSize: 100, crossfade: 3, onboardingDone: false });
    library.addTracks([track('1'), track('2')]);
    const store = new Map<string, string>([['ss_stats_v1', JSON.stringify(['2026-12'])], ['ss_stats_v1_2026-12', JSON.stringify(rows)]]);
    let state: PlayerState = { queue: [], currentIndex: -1, trackId: null, position: 0, playing: false, shuffle: false, repeat: 'off' };
    const listeners = new Set<(value: PlayerState) => void>();
    const stats = createStats({ library, player: { getSnapshot: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } }, storage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) }, device: name === 'PC' ? 'desktop' : 'phone' });
    const sync = createSync({ library, settings, stats, syncedSettings: () => [], open: net.open, device: { name, kind: name === 'PC' ? 'desktop' : 'phone' } });
    const set = (next: Partial<PlayerState>) => { state = { ...state, ...next }; for (const listener of listeners) listener(state); };
    return { library, settings, sync, stats, set };
  }

  it('exchanges each device\'s listens and keeps sending new ones', async () => {
    const net = network(), day = new Date(2026, 11, 10, 20).getTime();
    const pc = statsDevice('PC', net, [[day, '1', 200, 200, 'sc', 'desktop', 0]]), phone = statsDevice('Phone', net, [[day + 1000, '2', 150, 200, 'ya', 'phone', 0], [day + 5000, '1', 10, 200, 'ya', 'phone', 1]]);
    await link(pc, phone); await settle();
    expect(pc.stats.inspect()).toMatchObject({ rows: 1, remoteRows: 2, remoteDays: 1 });
    expect(phone.stats.inspect()).toMatchObject({ rows: 2, remoteRows: 1 });
    expect(pc.stats.report('all').devices.map(item => item.kind).sort()).toEqual(['desktop', 'phone']);
    expect(phone.stats.report('all').plays).toBe(2);

    pc.set({ trackId: '2', playing: true, position: 0 });
    for (let second = 1; second <= 40; second++) { await vi.advanceTimersByTimeAsync(1000); pc.set({ position: second }); }
    pc.set({ trackId: null, playing: false }); await settle(5000);
    expect(phone.stats.inspect().remoteRows).toBe(2);
    expect(phone.stats.report('all').plays).toBe(3);
  });

  it('refuses a damaged chunk and never takes its own listens from elsewhere', () => {
    const net = network(), pc = statsDevice('PC', net, []);
    const self = pc.sync.getSnapshot().device.id;
    expect(pc.stats.applyRemote({ [`${self}:2026-12-10`]: [[1, '1', 5, 5, 'sc', 'phone', 0]], 'abcdefabcdefabcd:2026-12-10': [['bad']], 'abcdefabcdefabcd:2026-12-11': [[1, '1', 5, 5, 'sc', 'phone', 0]] }, self)).toEqual(['abcdefabcdefabcd:2026-12-11']);
  });
});
