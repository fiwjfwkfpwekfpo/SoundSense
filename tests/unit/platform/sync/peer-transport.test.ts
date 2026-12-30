import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { peerTransport } from '../../../../src/platform/sync/sync-transport';

type Listener = (value?: unknown) => void;
class Emitter {
  private listeners = new Map<string, Listener[]>();
  on(event: string, listener: Listener) { this.listeners.set(event, [...this.listeners.get(event) ?? [], listener]); return this; }
  once(event: string, listener: Listener) { const once: Listener = value => { this.listeners.set(event, this.listeners.get(event)!.filter(item => item !== once)); listener(value); }; return this.on(event, once); }
  emit(event: string, value?: unknown) { for (const listener of this.listeners.get(event) ?? []) listener(value); }
}
class Connection extends Emitter { sent: unknown[] = []; closed = false; constructor(public peer: string) { super(); } send(value: unknown) { this.sent.push(value); } close() { if (!this.closed) { this.closed = true; this.emit('close'); } } }
class Peer extends Emitter {
  static all: Peer[] = []; destroyed = false; disconnected = false; reconnects = 0; connections: Connection[] = [];
  constructor(public id: string) { super(); Peer.all.push(this); }
  connect(target: string) { const connection = new Connection(target); this.connections.push(connection); return connection; }
  reconnect() { this.reconnects++; } destroy() { this.destroyed = true; this.emit('close'); }
}
vi.mock('peerjs', () => ({ Peer }));
beforeEach(() => { vi.useFakeTimers(); Peer.all = []; });
afterEach(() => { vi.useRealTimers(); });
const settle = () => vi.advanceTimersByTimeAsync(0);
async function opened() { const opening = peerTransport()('pc'); await vi.waitFor(() => expect(Peer.all).toHaveLength(1)); const peer = Peer.all[0]!; peer.emit('open'); return { endpoint: await opening, peer }; }

it('gives the id back when the server did not answer in time or refused', async () => {
  const slow = peerTransport()('pc'); void slow.catch(() => {}); await vi.waitFor(() => expect(Peer.all).toHaveLength(1));
  await vi.advanceTimersByTimeAsync(15_000); await expect(slow).rejects.toThrow('server-timeout'); expect(Peer.all[0]!.destroyed).toBe(true);
  const refused = peerTransport()('pc'); void refused.catch(() => {}); await vi.waitFor(() => expect(Peer.all).toHaveLength(2));
  Peer.all[1]!.emit('error', { type: 'unavailable-id' }); await expect(refused).rejects.toThrow('unavailable-id'); expect(Peer.all[1]!.destroyed).toBe(true);
});
it('comes back to the server after a break, less and less often, and stops when closed', async () => {
  const { endpoint, peer } = await opened(); expect(endpoint.inspect!()[0]!.connected).toBe(true);
  peer.disconnected = true; peer.emit('disconnected'); await vi.advanceTimersByTimeAsync(3000); expect(peer.reconnects).toBe(1);
  await vi.advanceTimersByTimeAsync(60_000); expect(peer.reconnects).toBeGreaterThan(2); expect(peer.reconnects).toBeLessThan(8);
  peer.disconnected = false; peer.emit('open'); const before = peer.reconnects; await vi.advanceTimersByTimeAsync(60_000); expect(peer.reconnects).toBe(before);
  peer.disconnected = true; peer.emit('disconnected'); endpoint.close(); await vi.advanceTimersByTimeAsync(60_000); expect(peer.reconnects).toBe(before);
});
it('keeps what arrives before anyone listens and closes a connection that failed', async () => {
  const { endpoint, peer } = await opened(), seen: unknown[] = []; let closed = 0;
  endpoint.onConnection(value => { setTimeout(() => { value.onMessage(message => seen.push(message)); value.onClose(() => { closed++; }); }, 50); });
  const incoming = new Connection('phone'); peer.emit('connection', incoming); incoming.emit('open'); incoming.emit('data', 'hello'); incoming.emit('data', 'state');
  await vi.advanceTimersByTimeAsync(50); incoming.emit('data', 'later'); expect(seen).toEqual(['hello', 'state', 'later']);
  incoming.emit('iceStateChanged', 'disconnected'); expect(closed).toBe(0); incoming.emit('iceStateChanged', 'failed'); expect(closed).toBe(1);
});
it('tells at once that a device is away and gives up on a silent one', async () => {
  const { endpoint, peer } = await opened();
  const away = endpoint.connect('phone'), silent = endpoint.connect('tablet'); void away.catch(() => {}); void silent.catch(() => {});
  peer.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer phone' }); await expect(away).rejects.toThrow('peer-unavailable'); await settle();
  expect(peer.connections.map(item => item.closed)).toEqual([true, false]); await vi.advanceTimersByTimeAsync(20_000); await expect(silent).rejects.toThrow('timeout'); expect(peer.connections[1]!.closed).toBe(true);
});
