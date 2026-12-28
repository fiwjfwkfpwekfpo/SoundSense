<script lang="ts">
  import type { TrackSort } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import IconButton from '../../components/common/IconButton.svelte';
  import Select from '../../components/common/Select.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import Icon from '../../icons/Icon.svelte';
  import ScreenHeader from '../../components/common/ScreenHeader.svelte';
  import PageHero from '../../components/library/PageHero.svelte';
  import PlayActions from '../../components/library/PlayActions.svelte';
  import TrackList from '../../components/library/TrackList.svelte';
  const ui = useModel();
  let { id }: { id: string } = $props();
  const view = ui.nav.view;
  let query = $state(String(view.query ?? '')); let sort = $state<TrackSort>((view.sort as TrackSort) ?? 'added');
  $effect(() => { view.query = query; view.sort = sort; });
  let playlist = $derived(ui.library?.playlists.find(p => p.id === id));
  let tracks = $derived.by(() => { void ui.library; return ui.api.library.getPlaylistTracks(id, query, sort); });
</script>
<section class="screen playlist" aria-label={playlist ? ui.playlistTitle(playlist) : ui.t('nav.liked')}>
  <ScreenHeader eyebrow={ui.t('home.collection')}><IconButton icon="more-vertical" size="s" label={ui.t('playlist.menu')} onclick={() => ui.nav.sheet({ kind: 'playlistMenu', playlistId: id })} /></ScreenHeader>
  {#if playlist}<PageHero artwork={playlist.artwork} heart={playlist.kind === 'liked'} title={ui.playlistTitle(playlist)} detail={ui.count(playlist.trackIds.length)} note={playlist.descriptionKey && ui.t(playlist.descriptionKey)} />{/if}
  <div class="controls"><PlayActions {tracks} />
  <div class="filters"><label class="search-field"><Icon name="search" size="s" /><input bind:value={query} placeholder={ui.t('playlist.search')} aria-label={ui.t('playlist.search')} /></label><Select compact icon="sort" label={ui.t('playlist.sort')} value={sort} options={['added', 'title', 'artist', 'duration'].map(value => ({ value, label: ui.t(`sort.${value}`) }))} onchange={value => sort = value as TrackSort} /></div></div>
  {#if query}<p class="result-count">{ui.t('playlist.filtered', { count: tracks.length })}</p>{/if}
  <TrackList animateChanges {tracks} />{#if !tracks.length}<EmptyState title={ui.t(query ? 'playlist.noResults' : 'playlist.empty')} description={ui.t(query ? 'playlist.noResultsSub' : 'playlist.emptySub')} icon={query ? 'search' : 'heart'} action={query ? undefined : ui.t('playlist.addTracks')} onaction={() => ui.nav.go({ name: 'search' }, true)} />{/if}
</section>
<style>
  .controls { display: grid; gap: var(--space-4); margin-bottom: var(--space-3); }
  .filters { display: flex; gap: var(--space-2); align-items: center; }
  .filters .search-field { min-height: var(--touch-size); background: var(--color-surface-1); }
  @media (min-width: 900px) {
    .controls { display: flex; align-items: center; margin-bottom: var(--space-4); }
    .filters { flex: 1; }
  }
  .result-count { font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); margin: var(--space-3) 0; }
</style>
