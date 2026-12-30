<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import Cover from '../../components/library/Cover.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import Button from '../../components/common/Button.svelte';
  import Icon from '../../icons/Icon.svelte';
  import { albumOrder } from '../../components/library/library-groups';
  import type { ReleaseTracks } from '../../../core/library/artists';
  import type { Playlist } from '../../../core/types';
  import ScreenHeader from '../../components/common/ScreenHeader.svelte';
  import TrackList from '../../components/library/TrackList.svelte';
  const ui = useModel();
  let { id, album = false, playlist }: { id: string; album?: boolean; playlist?: Playlist } = $props();
  let releaseId = $derived(album && id.startsWith('dz-release:') ? id.slice('dz-release:'.length) : '');
  let release = $state.raw<ReleaseTracks>(), loading = $state(false), failed = $state(false), retry = $state(0);
  $effect(() => {
    void retry; const api = ui.api.artists, wanted = releaseId;
    if (!api || !wanted) return;
    const controller = new AbortController(), signal = controller.signal;
    loading = true; failed = false;
    void api.release(wanted, signal).then(value => { if (!signal.aborted) release = value; }).catch(() => { if (!signal.aborted) failed = true; }).finally(() => { if (!signal.aborted) loading = false; });
    return () => controller.abort();
  });
  // A playlist found by search: the same loading as in import, nothing is saved to the library's playlists.
  let playlistIds = $state.raw<readonly string[]>([]);
  $effect(() => {
    void retry; const link = playlist?.link; if (!link) return;
    const controller = new AbortController(), signal = controller.signal;
    loading = true; failed = false;
    void ui.api.extensions.imports.load(link, signal).then(value => {
      if (signal.aborted) return;
      const found = value.tracks.flatMap(item => item.track ?? []);
      ui.api.library.addTracks(found); playlistIds = [...new Set(found.map(t => t.id))];
    }).catch(() => { if (!signal.aborted) failed = true; }).finally(() => { if (!signal.aborted) loading = false; });
    return () => controller.abort();
  });
  const byIds = (ids: readonly string[]) => ids.flatMap(id => { const track = ui.api.library.getTrack(id); return track ? [track] : []; });
  // An album is listed in its own order (disc, track number).
  let albumTracks = $derived(album && !releaseId ? (ui.library?.tracks ?? []).filter(t => t.albumId === id).sort(albumOrder) : []);
  let albumInfo = $derived(albumTracks.find(t => t.album)?.album);
  let tracks = $derived(playlist ? (ui.library ? byIds(playlistIds) : []) : releaseId ? (ui.library ? byIds(release?.tracks.map(t => t.id) ?? []) : []) : album ? albumTracks : byIds((id === 'history' ? ui.library?.history : ui.library?.recommendations) ?? []));
  let title = $derived(playlist ? playlist.title : releaseId ? release?.title ?? '' : album ? albumInfo?.title ?? '' : ui.t(id === 'history' ? 'library.history' : 'home.recommendations'));
  const artwork = (url: string | undefined) => ({ seed: 1, variant: 'orbit' as const, ...(url ? { url } : {}) });
</script>
<section class="screen"><ScreenHeader eyebrow={ui.t(playlist ? 'common.playlist' : album ? 'common.album' : 'app.name')} />
  <div class="hero">{#if playlist}<div class="album-cover"><Cover artwork={playlist.artwork} /></div>{/if}{#if releaseId && release}<div class="album-cover"><Cover artwork={artwork(release.cover)} /></div>{:else if album && albumTracks[0]}<div class="album-cover"><Cover artwork={albumTracks.find(t => t.artwork.url)?.artwork ?? albumTracks[0].artwork} /></div>{/if}<div class="about"><h1 class="screen-title">{title}</h1>
  {#if playlist}<p class="count">{[playlist.author, loading ? ui.t('common.loading') : failed ? '' : ui.count(tracks.length)].filter(Boolean).join(' · ')}</p>{:else if releaseId}<p class="count">{release ? `${release.artist}${release.year ? ` · ${release.year}` : ''} · ${ui.count(tracks.length)}` : loading ? ui.t('common.loading') : ''}</p>{:else if album && albumInfo}<p class="count">{#if albumTracks[0]}<button class="link" onclick={() => ui.nav.go({ name: 'artist', id: albumTracks[0]!.artist.id })}>{albumInfo.artist}</button>{/if}{albumInfo.year ? ` · ${albumInfo.year}` : ''} · {ui.count(tracks.length)}</p>{:else}<p class="count">{ui.count(tracks.length)}</p>{/if}
  <Button wide disabled={!tracks.length} onclick={() => ui.play(tracks.map(t => t.id))}><Icon name="play" size="s" />{ui.t('playlist.listen')}</Button></div></div>
  <div class="tracks">{#if failed}<EmptyState title={ui.t('state.error')} description={ui.t('state.errorHint')} action={ui.t('state.retry')} onaction={() => retry++} />{:else if !tracks.length && !loading}<EmptyState title={ui.t('library.empty')} description={ui.t('library.emptySub')} action={ui.t('state.findMusic')} onaction={() => ui.nav.go({ name: 'search' }, true)} />{/if}<TrackList {tracks} /></div>
</section>
<style>
  .count { color: var(--color-text-muted); font-size: calc(var(--font-size-m) * var(--font-scale)); margin: var(--space-3) 0 var(--space-6); }
  .tracks { margin-top: var(--space-5); }
  .album-cover { width: calc(var(--cover-card) * 1.5); aspect-ratio: 1; border-radius: var(--radius-m); overflow: hidden; margin-bottom: var(--space-5); box-shadow: var(--shadow-cover, none); }
  .about { min-width: 0; flex: 1; }
  .about :global(button.wide) { max-width: 340px; }
  .about h1 { overflow-wrap: anywhere; }
  @media (min-width: 700px) { .hero { display: flex; align-items: center; gap: var(--space-6); } .album-cover { flex-shrink: 0; width: calc(var(--cover-card) * 1.5); height: auto; aspect-ratio: 1; margin-bottom: 0; } .count { margin-bottom: var(--space-4); } }
  .link { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
</style>
