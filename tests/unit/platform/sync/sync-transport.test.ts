import { afterEach, describe, expect, it, vi } from 'vitest';
import { combinedTransport, relayTransport, wrapChannel } from '../../../../src/platform/sync/relay-transport';
import type { OpenEndpoint, SyncConnection, SyncEndpoint } from '../../../../src/core/sync/engine';

const connection = (peer: string): SyncConnection => ({ peer, send() {}, onMessage() {}, onClose() {}, close() {} });
function fake(options: { fail?: boolean; delay?: number; reach?: string[] } = {}) {
  const listeners: ((connection: SyncConnection) => void)[] = [];
  const open: OpenEndpoint = id => new Promise((resolve, reject) => setTimeout(() => options.fail ? reject(new Error('server-timeout')) : resolve({
    connect: async target => { if (!options.reach?.includes(target)) throw new Error('peer-unavailable'); return connection(`${id}->${target}`); },
    onConnection: listener => { listeners.push(listener); }, close() {},
  } satisfies SyncEndpoint), options.delay ?? 0));
  return { open, incoming: (peer: string) => { for (const listener of listeners) listener(connection(peer)); } };
}
describe('combined sync transport', () => {
  it('opens when one transport is blocked and dials through the one that reaches the device', async () => {
    const relays = fake({ reach: ['phone'] }), peerjs = fake({ fail: true });
    const endpoint = await combinedTransport(relays.open, peerjs.open)('pc');
    expect((await endpoint.connect('phone')).peer).toBe('pc->phone');
    await expect(endpoint.connect('tablet')).rejects.toThrow('peer-unavailable');
  });
  it('falls back to the spare transport and takes connections from a late one', async () => {
    const relays = fake(), peerjs = fake({ delay: 20, reach: ['old-phone'] });
    const endpoint = await combinedTransport(relays.open, peerjs.open)('pc');
    const seen: string[] = []; endpoint.onConnection(value => seen.push(value.peer));
    await new Promise(resolve => setTimeout(resolve, 40));
    expect((await endpoint.connect('old-phone')).peer).toBe('pc->old-phone');
    peerjs.incoming('x'); relays.incoming('y'); expect(seen).toEqual(['x', 'y']);
  });
  it('opens a transport again after it failed or was lost', async () => {
    vi.useFakeTimers();
    let blocked = true, opened = 0; const lost: (() => void)[] = [];
    const spare: OpenEndpoint = async () => { if (blocked) throw new Error('server-timeout'); opened++; return { connect: async target => connection(target), onConnection() {}, onClose: listener => { lost.push(listener); }, close() {} }; };
    const endpoint = await combinedTransport(async () => ({ connect: async () => { throw new Error('peer-unavailable'); }, onConnection() {}, close() {} }), spare)('pc');
    await expect(endpoint.connect('phone')).rejects.toThrow();
    blocked = false; await vi.advanceTimersByTimeAsync(60_000); expect(opened).toBeGreaterThan(0); expect((await endpoint.connect('phone')).peer).toBe('phone');
    const before = opened; lost.at(-1)!(); await expect(endpoint.connect('phone')).rejects.toThrow(); await vi.advanceTimersByTimeAsync(60_000); expect(opened).toBe(before + 1);
    endpoint.close(); vi.useRealTimers();
  });
  it('fails only when every transport failed', async () => {
    await expect(combinedTransport(fake({ fail: true }).open, fake({ fail: true }).open)('pc')).rejects.toThrow('server-timeout');
  });
});

/** A data channel that holds 16 MB at most, like the browser's, and sends only when told to. */
function channelPair() {
  const make = () => ({ readyState: 'open', bufferedAmount: 0, bufferedAmountLowThreshold: 0, sent: [] as string[], onmessage: null as ((event: { data: string }) => void) | null, onbufferedamountlow: null as (() => void) | null, onclose: null, onerror: null,
    send(text: string) { if (this.bufferedAmount + text.length > 16 * 1024 * 1024) throw new Error('send queue is full'); this.bufferedAmount += text.length; this.sent.push(text); }, close() { this.readyState = 'closed'; } });
  const left = make(), right = make(), pc = { connectionState: 'connected' as const, addEventListener() {}, close() {} };
  const drain = () => { while (left.sent.length) { const text = left.sent.shift()!; left.bufferedAmount -= text.length; right.onmessage!({ data: text }); if (left.bufferedAmount <= left.bufferedAmountLowThreshold) left.onbufferedamountlow?.(); } };
  return { left, right, drain, from: wrapChannel('b', pc, left as unknown as RTCDataChannel), to: wrapChannel('a', pc, right as unknown as RTCDataChannel) };
}
describe('sync data channel', () => {
  it('delivers more than the channel can hold, in order and without filling it', () => {
    const { from, to, left, drain } = channelPair(), received: number[] = [], body = 'x'.repeat(1024 * 1024);
    to.onMessage(message => { const value = message as { n: number; body: string }; expect(value.body).toHaveLength(body.length); received.push(value.n); });
    for (let n = 0; n < 24; n++) from.send({ n, body });
    expect(left.bufferedAmount).toBeLessThan(2 * 1024 * 1024);
    drain(); expect(received).toEqual(Array.from({ length: 24 }, (_, n) => n));
  });
  it('keeps an emoji whole when a message is cut in the middle of it', () => {
    const { from, to, drain, left } = channelPair(), received: unknown[] = []; to.onMessage(message => received.push(message));
    const send = left.send; left.send = function (text) { send.call(this, new TextDecoder().decode(new TextEncoder().encode(text))); };
    for (const shift of ['', 'x']) { const title = shift + '🎵'.repeat(20_000); from.send({ title }); drain(); expect(received.pop()).toEqual({ title }); }
  });
  it('ignores pieces with impossible numbers', () => {
    const { to, right } = channelPair(), received: unknown[] = []; to.onMessage(message => received.push(message));
    for (const head of ['1:0:4294967295', '2:5:2', '3:-1:1', '4:0:0', '5:a:b', '']) right.onmessage!({ data: `${head}\n{}` });
    expect(received).toEqual([]); right.onmessage!({ data: '6:0:1\n{"ok":1}' }); expect(received).toEqual([{ ok: 1 }]);
  });
});
describe('relay sockets', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('reconnects soon after a long session and slows down when the relay hangs up at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const sockets: { onopen(): void; onclose(): void }[] = []; let hangsUp = false;
    vi.stubGlobal('RTCPeerConnection', class {}); vi.stubGlobal('WebSocket', class { onopen() {} onclose() {} send() {} close() {} constructor() { sockets.push(this); setTimeout(() => { this.onopen(); if (hangsUp) this.onclose(); }, 1); } });
    const opening = relayTransport(['wss://relay.test'])('me');
    await vi.waitFor(() => { vi.advanceTimersByTime(10); expect(sockets).toHaveLength(1); }); const endpoint = await opening;
    for (let session = 0; session < 6; session++) { vi.advanceTimersByTime(120_000); sockets.at(-1)!.onclose(); vi.advanceTimersByTime(2100); expect(sockets).toHaveLength(session + 2); }
    hangsUp = true; vi.advanceTimersByTime(120_000); const before = sockets.length; sockets.at(-1)!.onclose(); vi.advanceTimersByTime(600_000);
    expect(sockets.length - before).toBeLessThanOrEqual(15); endpoint.close();
  });
  it('replaces a socket that looks open but no longer answers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    type Socket = { onopen(): void; onmessage(event: { data: string }): void; dead: boolean }; const sockets: Socket[] = [];
    vi.stubGlobal('RTCPeerConnection', class {}); vi.stubGlobal('WebSocket', class { dead = false; onopen() {} onmessage(_event: { data: string }) {} close() {} constructor() { sockets.push(this); setTimeout(() => this.onopen(), 1); }
      send(text: string) { const [type, id] = JSON.parse(text); if (type === 'REQ' && !this.dead) setTimeout(() => this.onmessage({ data: JSON.stringify(['EOSE', id]) }), 5); } });
    const opening = relayTransport(['wss://relay.test'])('me');
    await vi.waitFor(() => { vi.advanceTimersByTime(10); expect(sockets).toHaveLength(1); }); const endpoint = await opening;
    vi.advanceTimersByTime(600_000); expect(sockets).toHaveLength(1); expect(endpoint.inspect!()).toMatchObject([{ name: 'relay.test', connected: true }]);
    sockets[0]!.dead = true; vi.advanceTimersByTime(30_000); endpoint.check!(); vi.advanceTimersByTime(11_000);
    expect(sockets).toHaveLength(2); expect(endpoint.inspect!()[0]!.connected).toBe(true); endpoint.close();
    vi.advanceTimersByTime(600_000); expect(sockets).toHaveLength(2);
  });
});
