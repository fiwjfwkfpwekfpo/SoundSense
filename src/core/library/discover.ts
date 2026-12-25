import type { LibraryApi, PlayerApi, SettingsApi } from '../api';
import type { DiagnosticsApi } from '../diagnostics/diagnostics';
import type { PlayerState, QueueEntry } from '../types';
import type { RecommendationsApi } from './recommendations';

/** Decided this many tracks ahead: a phone with its screen off plays the queue without this code. */
const AHEAD = 10, LOW = 5, REFILL_MS = 30 * 60_000;

/**
 * Puts recommendations among shuffled likes: after every track the next one is new with the chosen chance.
 * Works on queues made of likes, so playlists and albums play as they are.
 */
export function createDiscover(options: {
  player: PlayerApi; library: Pick<LibraryApi, 'getSnapshot' | 'getTrack'>; settings: SettingsApi; recommendations: Pick<RecommendationsApi, 'refresh' | 'subscribe'>;
  heard(): ReadonlyMap<string, unknown>; diagnostics?: DiagnosticsApi; random?: () => number;
}) {
  const { player, library, settings, random = Math.random } = options, settled = new Set<string>();
  const chance = () => Math.max(0, Math.min(50, Number(settings.getSnapshot().discover ?? 0))) / 100;
  let used = '', changing = false, refilledAt = 0;
  const upcoming = (state: PlayerState) => state.queue.slice(state.currentIndex + 1);
  function likesOnly(state: PlayerState) {
    const own = state.queue.filter(item => !item.fresh); let liked = 0;
    for (const item of own) if (library.getTrack(item.trackId)?.liked) liked++;
    return own.length >= 20 && liked >= own.length * .9;
  }
  function stock(state: PlayerState) {
    const queued = new Set(state.queue.map(item => item.trackId)), heard = options.heard();
    return library.getSnapshot().recommendations.filter(id => { const track = library.getTrack(id); return track && !track.liked && !queued.has(id) && !heard.has(id); });
  }
  function apply(next: readonly (QueueEntry | { trackId: string; fresh: true; chosen: true })[]) { changing = true; try { player.setUpcoming?.(next); } finally { changing = false; } }
  function update() {
    if (changing) return;
    const state = player.getSnapshot(), share = chance(), playing = state.queue[state.currentIndex];
    const active = share > 0 && state.shuffle && !!playing, mode = active ? String(share) : '', key = `${mode}|${playing?.id ?? ''}`;
    if (key === used) return;
    const reset = used !== '' && !used.startsWith(`${mode}|`); used = key;
    if (reset || !active) { settled.clear(); const next = upcoming(state); if (next.some(item => item.fresh)) { apply(next.filter(item => !item.fresh)); } if (!active) return; }
    const current = player.getSnapshot(); if (!likesOnly(current)) return;
    // The DJ mode picks what follows as it goes: only the very next place is decided for it.
    const ahead = settings.getSnapshot().dj === true ? 1 : AHEAD, next = upcoming(current);
    // Places decided before a restart stay as they are.
    if (!settled.size) { const last = next.map(item => !!item.fresh).lastIndexOf(true); if (last >= 0) for (const item of [playing!, ...next.slice(0, last + 1)]) settled.add(item.id); }
    const pool = stock(current), result: (QueueEntry | { trackId: string; fresh: true; chosen: true })[] = []; let changed = false;
    const decide = () => { while (pool.length && random() < share) { result.push({ trackId: pool.shift()!, fresh: true, chosen: true }); changed = true; } };
    [playing!, ...next].forEach((item, index) => {
      if (index) result.push(item);
      // Something the listener put next stays next.
      if (index < ahead && !settled.has(item.id) && pool.length) { settled.add(item.id); if (!next[index]?.chosen) decide(); }
    });
    if (changed) { const added = result.filter(item => !('id' in item)).length; apply(result); for (const item of upcoming(player.getSnapshot())) if (item.fresh) settled.add(item.id); options.diagnostics?.record('discover', 'mixed', { added, left: pool.length }); }
    if (pool.length < LOW && Date.now() - refilledAt > REFILL_MS) { refilledAt = Date.now(); void options.recommendations.refresh({ force: true }).catch(() => {}); }
  }
  // With nothing new at hand the places stay open and are decided once the list is made.
  const stops = [player.subscribe(update), settings.subscribe(update), options.recommendations.subscribe(({ phase }) => { if (phase === 'ready' && used.length > 1) { used = used.replace(/\|.*/, '|'); update(); } })]; update();
  return { dispose() { for (const stop of stops) stop(); } };
}
