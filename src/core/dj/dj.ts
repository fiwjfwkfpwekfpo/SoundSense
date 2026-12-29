import type { LibraryApi, PlayerApi, SettingsApi } from '../api';
import type { DiagnosticsApi } from '../diagnostics/diagnostics';
import type { Lyrics, Unsubscribe } from '../types';
import { compatible, MAX_COST, planMix, vocalsFromLyrics } from './mix';
import type { Mix, TrackProfile } from './mix';
/*
 * The DJ mode: looks for a beat-matched way out of the playing track. With shuffle on it also
 * chooses which of the waiting tracks comes next; in order it only uses neighbours that happen
 * to fit. Without a match the ordinary crossfade plays. The light variant does without the
 * network that finds the voice: timed lyrics tell where it is, and tracks without them are
 * mixed only at their very edges.
 */
export interface DjModels { phase: 'missing' | 'loading' | 'ready' | 'error' | 'unsupported'; bytes: number; total: number }
/** Analysis on the computer (desktop/media/dj/dj.mjs). Profiles exist only for tracks in the cache. */
export interface DjPort {
  /** `check` also makes sure the networks run on this computer. */
  state(light: boolean, check?: boolean): Promise<DjModels>; download(light: boolean): Promise<boolean>; cancel(): Promise<void>; remove(): Promise<void>;
  known(ids: readonly string[]): Promise<Record<string, TrackProfile>>;
  profile(id: string, vocals?: 'head' | 'tail'): Promise<TrackProfile | null>;
  onChange(listener: (state: DjModels) => void): () => void;
}
export interface Mixer { plan(from: string, to: string): Mix | null }
/** What the mode is doing right now, for the debug panel. */
export interface DjReport {
  activity: 'off' | 'repeat' | 'networks' | 'download' | 'analysis' | 'voice' | 'ready' | 'idle' | 'noBeat'; trackId?: string;
  /** Analysed tracks among the waiting ones it looks at. */
  known: number; waiting: number;
  /** Tracks with a steady beat it can choose from in the whole queue. */
  choice: number;
  /** Mixes of this session, newest first. */
  mixes: readonly { from: string; to: string; mix: Mix; at: number }[];
}
export interface DjApi extends Mixer {
  report(): DjReport;
  /** Plays the queue from a few seconds before a mix; false when its tracks are no longer side by side. */
  replay(from: string, to: string): boolean;
  getSnapshot(): DjModels; subscribe(listener: (state: DjModels) => void): Unsubscribe;
  download(): void; cancel(): void; remove(): void;
  attach(player: PlayerApi): void; dispose(): void;
}
/** Waiting tracks that are analysed ahead (once: profiles are kept). The choice is made from every analysed track of the queue. */
const AHEAD = 150;
/** Candidates looked at more closely, seconds left for changing the next track, and the pause while a track downloads. */
const SHORTLIST = 6, MARGIN = 15, RETRY = 6000;
/** Seconds of music before a mix that is played again, and how many mixes are remembered. */
const LEAD = 6, HISTORY = 20;

export function createDj({ port, library, settings, lyrics, diagnostics, trimmed }: { port: DjPort; /** Something is cut out between these seconds of a track. */ trimmed?: (id: string, from: number, to: number) => boolean; lyrics?: (id: string) => Promise<Lyrics | null>; library: LibraryApi; settings: SettingsApi; diagnostics?: DiagnosticsApi }): DjApi {
  let models: DjModels = { phase: 'missing', bytes: 0, total: 0 }, player: PlayerApi | undefined, key = '', run = 0, timer: ReturnType<typeof setTimeout> | undefined, unsubscribePlayer = () => {};
  const listeners = new Set<(state: DjModels) => void>(), profiles = new Map<string, TrackProfile>(), plans = new Map<string, Mix | null>();
  const enabled = () => settings.getSnapshot().dj === true, light = () => settings.getSnapshot().djMode === 'light';
  /** Tracks without timed lyrics in the light variant. */
  const unheard = new Set<string>();
  const remember = (id: string, value: TrackProfile | null) => { if (!value) return; profiles.delete(id); profiles.set(id, value); for (const pair of plans.keys()) if (pair.split('\n').includes(id)) plans.delete(pair); if (profiles.size > 3000) profiles.delete(profiles.keys().next().value!); };
  const look = async (id: string, vocals?: 'head' | 'tail') => {
    const known = profiles.get(id); if (known && (!vocals || known[vocals].vocal || light() && unheard.has(id))) return known;
    doing(vocals ? 'voice' : 'analysis', id);
    let value = await port.profile(id, light() ? undefined : vocals); doing('idle');
    if (value?.beat && vocals && light() && !value[vocals].vocal) {
      const text = await lyrics?.(id).catch(() => null), { beat } = value;
      if (text?.synced !== false && text?.lines.some(line => line.time > 0)) value = { ...value, ...Object.fromEntries((['head', 'tail'] as const).map(side => [side, { ...value![side], vocal: value![side].vocal ?? vocalsFromLyrics(text.lines, value![side], beat * 4) }])) };
      else unheard.add(id);
    }
    remember(id, value); return value;
  };
  let activity: { kind: DjReport['activity']; trackId?: string } = { kind: 'idle' }, mixes: DjReport['mixes'] = [], mixing = '';
  const doing = (kind: DjReport['activity'], trackId?: string) => { activity = { kind, trackId }; };
  const usable = (mix: Mix | null) => mix && mix.cost <= MAX_COST ? mix : null;
  const whole = (from: string, to: string, mix: Mix | null) => mix && !trimmed?.(from, mix.at, mix.at + mix.seconds) && !trimmed?.(to, mix.from, mix.from + mix.seconds * 1.2) ? mix : null;
  function plan(from: string, to: string): Mix | null {
    if (!enabled() || models.phase !== 'ready') return null;
    const pair = `${from}\n${to}`; if (plans.has(pair)) return whole(from, to, plans.get(pair)!);
    const a = profiles.get(from), b = profiles.get(to);
    // The voice has to be known on both sides: two singers at once are worse than a plain crossfade.
    const heard = (id: string, vocal: unknown) => !!vocal || unheard.has(id);
    const value = a && b && heard(from, a.tail.vocal) && heard(to, b.head.vocal) ? usable(planMix(a, b, !a.tail.vocal || !b.head.vocal)) : null;
    if (a && b) { plans.set(pair, value); if (plans.size > 300) plans.delete(plans.keys().next().value!); }
    return whole(from, to, value);
  }
  const artist = (id: string) => library.getTrack(id)?.artist.name.split(/,|&/)[0]!.trim().toLowerCase();

  const upcoming = () => { const state = player!.getSnapshot(); return state.queue.slice(state.currentIndex + 1); };
  const position = () => player!.livePosition?.().position ?? player!.getSnapshot().position;
  /** Profiles of the whole queue that were made earlier, also in past sessions. */
  const asked = new Set<string>();
  async function recall() {
    const ids = [...new Set(player!.getSnapshot().queue.map(item => item.trackId))].filter(id => !asked.has(id)); if (!ids.length) return;
    const found = await port.known(ids); for (const id of ids) asked.add(id);
    for (const [id, value] of Object.entries(found)) if (!profiles.has(id)) remember(id, value);
  }
  /** Waiting tracks that may follow a track, the best first. */
  function partners(id: string, rejected: ReadonlySet<string> = new Set()) {
    const ending = profiles.get(id); if (!ending?.beat) return [];
    return upcoming().flatMap(item => {
      const value = profiles.get(item.trackId); if (!value || item.trackId === id || rejected.has(item.trackId) || artist(item.trackId) === artist(id) || !compatible(ending, value)) return [];
      const mix = whole(id, item.trackId, usable(planMix(ending, value))); return mix ? [{ item, mix }] : [];
    }).sort((a, b) => a.mix.cost - b.mix.cost);
  }
  function place(entryId: string) { key = keyOf(entryId); player!.placeNext?.(entryId); }
  /** Nothing fits the playing track: a track that others fit goes next, so that mixing starts from there. */
  function bridge() {
    const next = upcoming()[0]; if (!next || next.chosen || partners(next.trackId).length) return;
    const steady = upcoming().filter(item => profiles.get(item.trackId)?.beat);
    for (let tries = 0; tries < 12 && steady.length; tries++) { const [item] = steady.splice(Math.floor(Math.random() * steady.length), 1); if (partners(item!.trackId).length) { place(item!.id); return; } }
  }

  async function prepare(token: number) {
    const stale = () => token !== run || !player, state = player!.getSnapshot(), current = state.trackId!, values = settings.getSnapshot();
    const again = () => { if (!stale()) timer = setTimeout(() => { if (!stale()) void prepare(token); }, RETRY); };
    await recall(); if (stale()) return;
    const choose = state.shuffle && values.djShuffle !== false && !upcoming()[0]?.chosen;
    // Unknown so far: its analysis takes a while, and the listener may skip it meanwhile.
    if (choose && !profiles.has(current)) bridge();
    let ending = await look(current); if (stale()) return;
    // Not in the cache yet: it is being downloaded while it plays.
    if (!ending) { doing('download', current); again(); return; }
    // The voice takes the longest to find: it is looked for only when there is something to mix with.
    const listen = async () => { ending = await look(current, 'tail') ?? ending; };
    const neighbour = player!.adjacentTrackId(1);
    if (neighbour && ending.beat && (state.shuffle ? values.djShuffle : values.djOrdered) !== false) {
      const beginning = await look(neighbour); if (stale()) return;
      if (!beginning && !choose) { doing('download', neighbour); again(); return; }
      if (beginning && usable(planMix(ending, beginning))) {
        await listen(); if (stale()) return; await look(neighbour, 'head'); if (stale()) return;
        if (plan(current, neighbour)) { diagnostics?.record('dj', 'match', { from: current, to: neighbour, chosen: false }); if (choose) await stock(token); return; }
      }
    }
    if (!choose) return;
    const rejected = new Set<string>();
    for (;;) {
      const options = partners(current, rejected).slice(0, SHORTLIST);
      if (options.length) { await listen(); if (stale()) return; }
      for (const { item } of options) {
        await look(item.trackId, 'head'); if (stale()) return;
        const mix = plan(current, item.trackId);
        if (!mix) { rejected.add(item.trackId); continue; }
        if (mix.at - position() < MARGIN) { bridge(); await stock(token); return; }
        diagnostics?.record('dj', 'match', { from: current, to: item.trackId, chosen: true, cost: mix.cost });
        place(item.id); await stock(token); return;
      }
      if (options.length) continue;
      bridge();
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
  /** Analyses the waiting tracks one by one, so that the next choice is instant. */
  async function stock(token: number) {
    // The next track first, with what may follow it: skipping to it finds the following transition ready.
    const next = upcoming()[0]?.trackId;
    if (next && player!.getSnapshot().shuffle) { const [first] = partners(next); if (first) { await look(next, 'tail'); if (token !== run) return; await look(first.item.trackId, 'head'); } }
    while (token === run && await learn(token));
  }
  const keyOf = (nextId?: string) => { const state = player!.getSnapshot(), values = settings.getSnapshot(); return [state.trackId, state.shuffle, nextId ?? state.queue[state.currentIndex + 1]?.id, state.repeat === 'one', values.dj, values.djShuffle, values.djOrdered, values.djMode, models.phase].join('|'); };
  function update() {
    if (!player) return;
    const state = player.getSnapshot(); if (state.resolving) return;
    const next = keyOf(); if (next === key && state.playing) return;
    if (!state.playing) return;
    key = next; run++; clearTimeout(timer); unavailable.clear();
    if (enabled() && models.phase === 'ready' && state.trackId && state.repeat !== 'one') void prepare(run).catch(error => diagnostics?.record('dj', 'failed', { message: String(error) }, 'warn'));
  }
  /** Remembers every mix as it starts. */
  function watch() {
    const overlap = player?.getSnapshot().crossfade, pair = overlap?.beats ? `${overlap.from}\n${overlap.to}` : '';
    if (pair === mixing) return; mixing = pair;
    const mix = pair && overlap ? plan(overlap.from, overlap.to) : null;
    if (mix && overlap) mixes = [{ from: overlap.from, to: overlap.to, mix, at: Date.now() }, ...mixes].slice(0, HISTORY);
  }
  const accept = (value: DjModels) => { models = value; for (const listener of listeners) listener(models); update(); };
  const unsubscribeModels = port.onChange(accept);
  let wanted = '';
  const forget = () => { profiles.clear(); plans.clear(); unheard.clear(); asked.clear(); };
  // Turning the mode on downloads what it needs.
  const follow = () => {
    const next = enabled() ? light() ? 'light' : 'full' : '';
    if (next !== wanted) {
      wanted = next; forget();
      if (next) void port.state(light(), true).then(value => { if (wanted !== next) return; accept(value); if (value.phase === 'missing') void port.download(light()); }).catch(() => {});
    }
    update();
  };
  const unsubscribeSettings = settings.subscribe(follow);
  void port.state(light()).then(accept).catch(() => {}); follow();
  return {
    plan, getSnapshot: () => models, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    download() { void port.download(light()); }, cancel() { void port.cancel(); },
    remove() { settings.set('dj', false); void port.remove(); },
    report() {
      const state = player?.getSnapshot(), upcoming = state?.queue.slice(state.currentIndex + 1, state.currentIndex + 1 + AHEAD) ?? [], next = upcoming[0]?.trackId;
      const kind = !enabled() ? 'off' : state?.repeat === 'one' ? 'repeat' : models.phase !== 'ready' ? 'networks' : state?.trackId && next && plan(state.trackId, next) ? 'ready' : activity.kind === 'idle' && state?.trackId && profiles.get(state.trackId)?.beat === 0 ? 'noBeat' : activity.kind;
      return { activity: kind, trackId: activity.trackId, known: upcoming.filter(item => profiles.has(item.trackId)).length, waiting: upcoming.length, choice: state?.queue.slice(state.currentIndex + 1).filter(item => profiles.get(item.trackId)?.beat).length ?? 0, mixes };
    },
    replay(from, to) {
      const state = player?.getSnapshot(), index = state?.queue.findIndex((item, at) => item.trackId === from && state.queue[at + 1]?.trackId === to) ?? -1, mix = mixes.find(item => item.from === from && item.to === to)?.mix ?? plan(from, to);
      if (!state || !player || index < 0 || !mix) return false;
      if (index !== state.currentIndex) player.skipTo(state.queue[index]!.id);
      player.seek(Math.max(0, mix.at - LEAD)); return true;
    },
    attach(value) { player = value; unsubscribePlayer = value.subscribe(() => { watch(); update(); }); update(); },
    dispose() { run++; clearTimeout(timer); unsubscribeModels(); unsubscribeSettings(); unsubscribePlayer(); listeners.clear(); },
  };
}
