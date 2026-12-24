<script lang="ts">
  import { flyToMini } from '../../appearance/motion/runtime';
  import type { TrackSort } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import IconButton from '../../components/common/IconButton.svelte';
  import Cover from '../../components/library/Cover.svelte';
  import Button from '../../components/common/Button.svelte';
  import Select from '../../components/common/Select.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import Icon from '../../icons/Icon.svelte';
  import ScreenHeader from '../../components/common/ScreenHeader.svelte';
  import TrackList from '../../components/library/TrackList.svelte';
  const ui = useModel();
  let { id }: { id: string } = $props();
  const view = ui.nav.view;
  let query = $state(String(view.query ?? '')); let sort = $state<TrackSort>((view.sort as TrackSort) ?? 'added');
  $effect(() => { view.query = query; view.sort = sort; });
  let playlist = $derived(ui.library?.playlists.find(p => p.id === id));
  let tracks = $derived.by(() => { void ui.library; return ui.api.library.getPlaylistTracks(id, query, sort); });
  function listen(shuffle = false) {
    const ids = tracks.map(t => t.id);
    if (shuffle) for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j]!, ids[i]!]; }
    ui.play(ids); if (shuffle) ui.api.player.setShuffle(true);
  }
  // The shuffle button shows the player's shuffle while this list is playing; there it switches shuffle, elsewhere it starts the list shuffled.
  let playingHere = $derived(!!ui.track && tracks.some(track => track.id === ui.track!.id));
  let shuffled = $derived(playingHere && !!ui.player?.shuffle);
</script>
<section class="screen playlist" aria-label={playlist ? ui.playlistTitle(playlist) : ui.t('nav.liked')}>
  <ScreenHeader eyebrow={ui.t('home.collection')}><IconButton icon="more-vertical" size="s" label={ui.t('playlist.menu')} onclick={() => ui.nav.sheet({ kind: 'playlistMenu', playlistId: id })} /></ScreenHeader>
  {#if playlist}<div class="playlist-hero"><span class="cover"><Cover artwork={playlist.artwork} heart={playlist.kind === 'liked'} /></span><div class="heading"><h1>{ui.playlistTitle(playlist)}</h1><p>{ui.count(playlist.trackIds.length)}</p>{#if playlist.descriptionKey}<span>{ui.t(playlist.descriptionKey)}</span>{/if}</div></div>{/if}
  <div class="controls"><div class="actions"><Button wide onclick={event => { listen(); flyToMini(event.currentTarget as HTMLElement); }} disabled={!tracks.length}><Icon name="play" size="s" />{ui.t('playlist.listen')}</Button><IconButton icon="shuffle" surface class="shuffle" label={ui.t('playlist.shuffle')} pressed={shuffled} disabled={!tracks.length} onclick={() => { if (playingHere) ui.api.player.setShuffle(!shuffled); else listen(true); }} /></div>
  <div class="filters"><label class="search-field"><Icon name="search" size="s" /><input bind:value={query} placeholder={ui.t('playlist.search')} aria-label={ui.t('playlist.search')} /></label><Select compact icon="sort" label={ui.t('playlist.sort')} value={sort} options={['added', 'title', 'artist', 'duration'].map(value => ({ value, label: ui.t(`sort.${value}`) }))} onchange={value => sort = value as TrackSort} /></div></div>
  {#if query}<p class="result-count">{ui.t('playlist.filtered', { count: tracks.length })}</p>{/if}
  <TrackList animateChanges {tracks} />{#if !tracks.length}<EmptyState title={ui.t(query ? 'playlist.noResults' : 'playlist.empty')} description={ui.t(query ? 'playlist.noResultsSub' : 'playlist.emptySub')} icon={query ? 'search' : 'heart'} action={query ? undefined : ui.t('playlist.addTracks')} onaction={() => ui.nav.go({ name: 'search' }, true)} />{/if}
</section>
<style>
  .playlist-hero { display: flex; align-items: center; gap: var(--space-4); margin-bottom: var(--space-5); }
  .cover { width: var(--cover-playlist); height: var(--cover-playlist); border-radius: var(--radius-l); flex-shrink: 0; }
  .heading { min-width: 0; }
  h1 { font-size: calc(var(--font-size-2xl) * var(--font-scale)); line-height: var(--line-height-tight); letter-spacing: var(--letter-spacing-tight); }
  .heading p { font-size: calc(var(--font-size-m) * var(--font-scale)); color: var(--color-text-muted); margin-top: var(--space-2); }
  .heading > span { display: block; margin-top: var(--space-2); font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); }
  .actions { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-4); }
  .actions :global(.shuffle) { min-width: calc(var(--touch-size) + var(--space-5)); position: relative; }
  /* On: accent icon, tinted round, accent outline and a dot, so it reads at a glance. */
  .actions :global(.shuffle[aria-pressed='true']) { color: var(--color-accent); border-color: var(--color-accent); background: color-mix(in srgb, var(--color-accent) 22%, var(--color-surface-2)); }
  .actions :global(.shuffle[aria-pressed='true'])::after { content: ''; position: absolute; bottom: calc(var(--space-1) / 2); left: 50%; transform: translateX(-50%); width: var(--space-1); height: var(--space-1); border-radius: var(--radius-full); background: var(--color-accent); }
  .filters { display: flex; gap: var(--space-2); align-items: center; margin-bottom: var(--space-3); }
  .filters .search-field { min-height: var(--touch-size); background: var(--color-surface-1); }
  @media (min-width: 700px) { .actions { max-width: 420px; } }
  @media (min-width: 900px) {
    .cover { width: calc(var(--cover-playlist) * 1.5); height: calc(var(--cover-playlist) * 1.5); }
    .controls { display: flex; align-items: center; gap: var(--space-4); margin-bottom: var(--space-4); }
    .controls > div { margin: 0; }
    .actions { flex: 0 1 300px; }
    .filters { flex: 1; }
  }
  .result-count { font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); margin: var(--space-3) 0; }
</style>
