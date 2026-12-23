<script lang="ts">
  import { untrack } from 'svelte';
  import type { Track } from '../../../core/types';
  import { formatTime } from '../../../core/format';
  import { useModel } from '../../state/context.svelte';
  import Cover from './Cover.svelte';
  import Icon from '../../icons/Icon.svelte';
  // Another version of the same song takes the track's place: likes, playlists, history and stats stay.
  let { track }: { track: Track } = $props();
  const ui = useModel();
  let query = $state(untrack(() => `${track.artist.name} ${track.title}`));
  let results = $state.raw<readonly Track[]>([]), loading = $state(false), failed = $state(false), busy = $state(false);
  let ownKeys = $derived(new Set(track.sources.map(source => `${source.kind}:${source.externalId}`)));
  let options = $derived(results.filter(item => item.id !== track.id && !item.sources.every(source => ownKeys.has(`${source.kind}:${source.externalId}`))).slice(0, 30));
  $effect(() => {
    const text = query.trim(); failed = false;
    if (!text) { results = []; loading = false; return; }
    const controller = new AbortController(); loading = true;
    const delay = setTimeout(() => {
      void ui.api.search.search(text, { source: 'all', type: 'tracks' }, controller.signal, value => { if (!controller.signal.aborted) results = value.tracks; })
        .then(value => { if (!controller.signal.aborted) { results = value.tracks; loading = false; } })
        .catch(() => { if (!controller.signal.aborted) { loading = false; failed = true; } });
    }, 250);
    return () => { clearTimeout(delay); controller.abort(); };
  });
  async function pick(next: Track) {
    if (busy || !ui.api.replaceTrack) return;
    busy = true;
    try { await ui.api.replaceTrack(track.id, next); ui.notify('track.replaced'); ui.nav.dismissSheet(); }
    catch { ui.notify('track.replaceFailed'); }
    finally { busy = false; }
  }
  const sourceOf = (item: Track) => ui.t(`source.${item.sources[0]?.kind ?? 'local'}`);
</script>
<p class="hint">{ui.t('track.replaceHint')}</p>
<label class="search-field"><Icon name="search" size="s" /><input bind:value={query} placeholder={ui.t('search.placeholder')} aria-label={ui.t('search.placeholder')} autocomplete="off" enterkeyhint="search" /></label>
<div class="results" aria-busy={loading}>
  {#each options as item (item.id)}
    <button class="result" disabled={busy} onclick={() => pick(item)}><span class="art"><Cover artwork={item.artwork} /></span><span class="text"><strong>{item.title}</strong><small>{item.artist.name}</small></span><span class="meta"><small>{sourceOf(item)}</small><small>{formatTime(item.duration)}</small></span></button>
  {/each}
  {#if !options.length}<p class="hint empty">{ui.t(loading ? 'common.loading' : failed ? 'search.failed' : 'search.empty')}</p>{/if}
</div>
<style>
  .hint { font-size: calc(var(--font-size-sm) * var(--font-scale)); color: var(--color-text-muted); line-height: var(--line-height-body); margin-bottom: var(--space-3); }
  .search-field { display: flex; align-items: center; gap: var(--space-2); min-height: var(--touch-size); padding: 0 var(--space-3); margin-bottom: var(--space-3); border-radius: var(--radius-m); background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); color: var(--color-text-muted); }
  .search-field input { flex: 1; min-width: 0; background: none; border: 0; outline: none; color: var(--color-text); font-size: calc(var(--font-size-m) * var(--font-scale)); }
  .results { display: grid; gap: var(--space-1); }
  .result { display: flex; align-items: center; gap: var(--space-3); width: 100%; min-height: var(--track-height); padding: 0 var(--space-2); border-radius: var(--radius-s); text-align: start; }
  .result:hover:not(:disabled) { background: var(--color-surface-2); }
  .art { display: block; width: var(--cover-row); height: var(--cover-row); border-radius: var(--radius-s); flex-shrink: 0; overflow: hidden; }
  .text { flex: 1; min-width: 0; display: grid; }
  .text strong, .text small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .text strong { font-size: calc(var(--font-size-m) * var(--font-scale)); }
  small { color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .meta { display: grid; justify-items: end; gap: var(--space-1); flex-shrink: 0; font-variant-numeric: tabular-nums; }
  .empty { text-align: center; padding: var(--space-4) 0; }
</style>
