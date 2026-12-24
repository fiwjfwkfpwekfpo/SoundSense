import type { LibraryApi, PlayerApi, SettingsApi } from '../api';
import type { DiagnosticsApi } from '../diagnostics/diagnostics';
import type { Unsubscribe } from '../types';
import { compatible, MAX_COST, planMix } from './mix';
import type { Mix, TrackProfile } from './mix';
/*
 * The DJ mode: looks for a beat-matched way out of the playing track. With shuffle on it also
 * chooses which of the waiting tracks comes next; in order it only uses neighbours that happen
 * to fit. Without a match the ordinary crossfade plays.
 */
export interface DjModels { phase: 'missing' | 'loading' | 'ready' | 'error' | 'unsupported'; bytes: number; total: number }
/** Analysis on the computer (desktop/media/dj/dj.mjs). Profiles exist only for tracks in the cache. */
export interface DjPort {
  /** `check` also makes sure the networks run on this computer. */
  state(check?: boolean): Promise<DjModels>; download(): Promise<boolean>; cancel(): Promise<void>; remove(): Promise<void>;
  known(ids: readonly string[]): Promise<Record<string, TrackProfile>>;
  profile(id: string, vocals?: 'head' | 'tail'): Promise<TrackProfile | null>;
  onChange(listener: (state: DjModels) => void): () => void;
}
export interface Mixer { plan(from: string, to: string): Mix | null }
export interface DjApi extends Mixer {
  getSnapshot(): DjModels; subscribe(listener: (state: DjModels) => void): Unsubscribe;
  download(): void; cancel(): void; remove(): void;
  attach(player: PlayerApi): void; dispose(): void;
}
/** Candidates looked at more closely, tracks analysed ahead for later choices, and the time left for changing the next track. */
const SHORTLIST = 6, AHEAD = 120, STOCK = 30, MARGIN = 15, RETRY = 6000;

export function createDj({ port, library, settings, diagnostics }: { port: DjPort; library: LibraryApi; settings: SettingsApi; diagnostics?: DiagnosticsApi }): DjApi {
  let models: DjModels = { phase: 'missing', bytes: 0, total: 0 }, player: PlayerApi | undefined, key = '', run = 0, timer: ReturnType<typeof setTimeout> | undefined, unsubscribePlayer = () => {};
  const listeners = new Set<(state: DjModels) => void>(), profiles = new Map<string, TrackProfile>(), plans = new Map<string, Mix | null>();
  const enabled = () => settings.getSnapshot().dj === true;
  const remember = (id: string, value: TrackProfile | null) => { if (!value) return; profiles.delete(id); profiles.set(id, value); for (const pair of plans.keys()) if (pair.split('\n').includes(id)) plans.delete(pair); if (profiles.size > 300) profiles.delete(profiles.keys().next().value!); };
  const look = async (id: string, vocals?: 'head' | 'tail') => { const value = await port.profile(id, vocals); remember(id, value); return value; };
  const usable = (mix: Mix | null) => mix && mix.cost <= MAX_COST ? mix : null;
  function plan(from: string, to: string): Mix | null {
    if (!enabled() || models.phase !== 'ready') return null;
    const pair = `${from}\n${to}`; if (plans.has(pair)) return plans.get(pair)!;
    const a = profiles.get(from), b = profiles.get(to);
    // The voice has to be known on both sides: two singers at once are worse than a plain crossfade.
    const value = a?.tail.vocal && b?.head.vocal ? usable(planMix(a, b)) : null;
    if (a && b) { plans.set(pair, value); if (plans.size > 300) plans.delete(plans.keys().next().value!); }
    return value;
  }
  const artist = (id: string) => library.getTrack(id)?.artist.name.split(/,|&/)[0]!.trim().toLowerCase();

  async function prepare(token: number) {
    const stale = () => token !== run || !player, state = player!.getSnapshot(), current = state.trackId!;
    const again = () => { if (!stale()) timer = setTimeout(() => { if (!stale()) void prepare(token); }, RETRY); };
    let ending = await look(current); if (stale()) return;
    // Not in the cache yet: it is being downloaded while it plays.
    if (!ending) { again(); return; }
    // The voice takes the longest to find: it is looked for only when there is something to mix with.
    const listen = async () => { ending = await look(current, 'tail') ?? ending; };
    const upcoming = state.queue.slice(state.currentIndex + 1), next = upcoming[0];
    const choose = state.shuffle && settings.getSnapshot().djShuffle !== false && !next?.chosen;
    const neighbour = player!.adjacentTrackId(1);
    if (neighbour && ending.beat && (state.shuffle ? settings.getSnapshot().djShuffle : settings.getSnapshot().djOrdered) !== false) {
      const beginning = await look(neighbour); if (stale()) return;
      if (!beginning && !choose) { again(); return; }
      if (beginning && compatible(ending, beginning) && usable(planMix(ending, beginning))) { await listen(); if (stale()) return; await look(neighbour, 'head'); if (stale()) return; if (plan(current, neighbour)) { diagnostics?.record('dj', 'match', { from: current, to: neighbour, chosen: false }); if (choose) await stock(token); return; } }
    }
    if (!choose) return;
    const rejected = new Set<string>([current]);
    for (;;) {
      const waiting = player!.getSnapshot().queue.slice(player!.getSnapshot().currentIndex + 1, player!.getSnapshot().currentIndex + 1 + AHEAD);
      if (ending.beat) {
        for (const [id, value] of Object.entries(await port.known([...new Set(waiting.map(item => item.trackId))]))) if (!profiles.has(id)) remember(id, value);
        if (stale()) return;
        if (!ending.tail.vocal && waiting.some(item => { const value = profiles.get(item.trackId); return value && !rejected.has(item.trackId) && compatible(ending!, value); })) { await listen(); if (stale()) return; }
        const options = waiting.flatMap(item => {
          const value = profiles.get(item.trackId); if (!value || rejected.has(item.trackId) || artist(item.trackId) === artist(current) || !compatible(ending!, value)) return [];
          const mix = usable(planMix(ending!, value)); return mix ? [{ item, mix }] : [];
        }).sort((a, b) => a.mix.cost - b.mix.cost).slice(0, SHORTLIST);
        for (const { item } of options) {
          await look(item.trackId, 'head'); if (stale()) return;
          const mix = plan(current, item.trackId);
          if (!mix) { rejected.add(item.trackId); continue; }
          if (mix.at - (player!.livePosition?.().position ?? player!.getSnapshot().position) < MARGIN) { await stock(token); return; }
          diagnostics?.record('dj', 'match', { from: current, to: item.trackId, chosen: true, cost: mix.cost });
          key = keyOf(item.id); player!.placeNext?.(item.id); await stock(token); return;
        }
      }
      // Nothing fits among the known tracks: learn one more and look again.
      if (!await learn(token)) return;
    }
  }
  /** Analyses one more waiting track; false when there is nothing left to learn. */
  const unavailable = new Set<string>();
  async function learn(token: number): Promise<boolean> {
    const state = player!.getSnapshot();
    for (const item of state.queue.slice(state.currentIndex + 1, state.currentIndex + 1 + AHEAD)) {
      if (profiles.has(item.trackId) || unavailable.has(item.trackId)) continue;
      const value = await look(item.trackId); if (token !== run) return false;
      if (value) return true; unavailable.add(item.trackId);
    }
    return false;
  }
  /** Keeps enough analysed tracks waiting, so that the next choice is instant. */
  async function stock(token: number) {
    for (;;) {
      const state = player!.getSnapshot(), ready = state.queue.slice(state.currentIndex + 1, state.currentIndex + 1 + AHEAD).filter(item => profiles.has(item.trackId)).length;
      if (ready >= STOCK || token !== run || !await learn(token)) return;
    }
  }
  const keyOf = (nextId?: string) => { const state = player!.getSnapshot(), values = settings.getSnapshot(); return [state.trackId, state.shuffle, nextId ?? state.queue[state.currentIndex + 1]?.id, state.repeat === 'one', values.dj, values.djShuffle, values.djOrdered, models.phase].join('|'); };
  function update() {
    if (!player) return;
    const state = player.getSnapshot(); if (state.resolving) return;
    const next = keyOf(); if (next === key && state.playing) return;
    if (!state.playing) return;
    key = next; run++; clearTimeout(timer); unavailable.clear();
    if (enabled() && models.phase === 'ready' && state.trackId && state.repeat !== 'one') void prepare(run).catch(error => diagnostics?.record('dj', 'failed', { message: String(error) }, 'warn'));
  }
  const accept = (value: DjModels) => { models = value; for (const listener of listeners) listener(models); update(); };
  const unsubscribeModels = port.onChange(accept);
  let wanted = false;
  // Turning the mode on downloads what it needs.
  const follow = () => { const on = enabled(); if (on !== wanted) { wanted = on; if (on) void port.state(true).then(value => { accept(value); if (value.phase === 'missing') void port.download(); }).catch(() => {}); } update(); };
  const unsubscribeSettings = settings.subscribe(follow);
  void port.state().then(accept).catch(() => {}); follow();
  return {
    plan, getSnapshot: () => models, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    download() { void port.download(); }, cancel() { void port.cancel(); },
    remove() { settings.set('dj', false); void port.remove(); },
    attach(value) { player = value; unsubscribePlayer = value.subscribe(update); update(); },
    dispose() { run++; clearTimeout(timer); unsubscribeModels(); unsubscribeSettings(); unsubscribePlayer(); listeners.clear(); },
  };
}
