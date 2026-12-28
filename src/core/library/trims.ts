import type { LibraryApi, PlayerApi } from '../api';
import type { PlayerState, Unsubscribe } from '../types';
import { NO_CUTS, normalizeCuts, originalTime, playedLength, shownTime } from '../audio/cuts';
import type { Cuts } from '../audio/cuts';
const KEY = 'ss_trims_v1';
type Trims = Readonly<Record<string, Cuts>>;
/** What the listener cut out of tracks: track id → cuts. */
export interface TrimsApi {
  getSnapshot(): Trims;
  get(trackId: string): Cuts;
  /** No cuts give the whole track back. */
  set(trackId: string, cuts: Cuts): void;
  /** Values from another device; `null` means the cuts were removed there. */
  applyRemote(values: Readonly<Record<string, unknown>>): void;
  subscribe(listener: (state: Trims) => void): Unsubscribe;
}
export function createTrims(library: Pick<LibraryApi, 'getTrack'>, storage?: Pick<Storage, 'getItem' | 'setItem'>): TrimsApi {
  let state: Trims = {};
  const listeners = new Set<(state: Trims) => void>();
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (saved && typeof saved === 'object') state = Object.fromEntries(Object.entries(saved).map(([id, cuts]) => [id, normalizeCuts(cuts)] as const).filter(([, cuts]) => cuts.length));
  } catch { /* Damaged data leaves the tracks whole. */ }
  function change(values: Readonly<Record<string, unknown>>) {
    const next: Record<string, Cuts> = { ...state };
    for (const [id, value] of Object.entries(values)) {
      const cuts = normalizeCuts(value, library.getTrack(id)?.duration);
      if (cuts.length) next[id] = cuts; else delete next[id];
    }
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    try { storage?.setItem(KEY, JSON.stringify(state)); } catch { /* Kept in memory. */ }
    for (const listener of listeners) listener(state);
  }
  return {
    getSnapshot: () => state, get: id => Object.hasOwn(state, id) ? state[id]! : NO_CUTS,
    set: (id, cuts) => change({ [id]: cuts }), applyRemote: change,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
/** The library and the player as the listener sees them: lengths and positions without the cut parts. */
export function playedView(library: LibraryApi, player: PlayerApi, trims: TrimsApi) {
  const cutsNow = () => trims.get(player.getSnapshot().trackId ?? '');
  const shown = (state: PlayerState): PlayerState => { const cuts = trims.get(state.trackId ?? ''); return cuts.length ? { ...state, position: shownTime(cuts, state.position) } : state; };
  return {
    library: {
      getSnapshot: () => library.getSnapshot(), subscribe: (listener: Parameters<LibraryApi['subscribe']>[0]) => library.subscribe(listener),
      getTrack(id: string) { const track = library.getTrack(id), cuts = trims.get(id); return track && cuts.length ? { ...track, duration: playedLength(cuts, track.duration) } : track; },
    },
    player: {
      getSnapshot: () => shown(player.getSnapshot()), subscribe: (listener: (state: PlayerState) => void) => player.subscribe(state => listener(shown(state))),
      toggle: () => player.toggle(), next: () => player.next(), previous: () => player.previous(),
      seek: (seconds: number) => player.seek(originalTime(cutsNow(), seconds)),
      livePosition() { const live = player.livePosition?.() ?? { position: player.getSnapshot().position, rate: 1, playing: player.getSnapshot().playing }; return { ...live, position: shownTime(cutsNow(), live.position) }; },
    },
  };
}
