<script lang="ts">
  import { useModel } from '../context.svelte';
  import TrackRow from '../components/library/TrackRow.svelte';
  import VirtualList from '../components/library/VirtualList.svelte';
  import Cover from '../components/library/Cover.svelte';
  import EmptyState from '../components/common/EmptyState.svelte';
  import Button from '../components/common/Button.svelte';
  import Icon from '../icons/Icon.svelte';
  import AlbumCard from '../components/library/AlbumCard.svelte';
  import { albumOrder, albums } from '../library-groups';
  import { artistTracks, primaryArtist, type ArtistProfile, type ReleaseTracks } from '../../core/library/artists';
  import type { Track } from '../../core/types';
  const ui = useModel();
  let { id, artist = false, album = false }: { id: string; artist?: boolean; album?: boolean } = $props();
  let artistData = $derived(ui.library?.tracks.find(t => t.artist.id === id)?.artist);
  let artistName = $derived(artistData ? primaryArtist(artistData.name) : '');
  let releaseId = $derived(album && id.startsWith('dz-release:') ? id.slice('dz-release:'.length) : '');
  let profile = $state.raw<ArtistProfile | null>(null), popularIds = $state.raw<readonly string[]>([]), release = $state.raw<ReleaseTracks>();
  let loading = $state(false), allReleases = $state(false);
  $effect(() => {
    const api = ui.api.artists, name = artist ? artistName : '', wanted = releaseId;
    if (!api || (!name && !wanted)) return;
    const controller = new AbortController(), signal = controller.signal;
    loading = true;
    const done = () => { if (!signal.aborted) loading = false; };
    if (wanted) void api.release(wanted, signal).then(value => { if (!signal.aborted) release = value; }).catch(() => {}).finally(done);
    else void api.profile(name, signal).then(async value => {
      if (signal.aborted || !value) return;
      profile = value;
      const tracks = await api.popular(value.id, signal);
      if (!signal.aborted) popularIds = tracks.map(t => t.id);
    }).catch(() => {}).finally(done);
    return () => controller.abort();
  });
  const byIds = (ids: readonly string[]) => ids.flatMap(id => { const track = ui.api.library.getTrack(id); return track ? [track] : []; });
  // An album is listed in its own order (disc, track number); an artist page groups its albums first.
  let albumTracks = $derived(album && !releaseId ? (ui.library?.tracks ?? []).filter(t => t.albumId === id).sort(albumOrder) : []);
  let albumInfo = $derived(albumTracks.find(t => t.album)?.album);
  let popular = $derived(ui.library ? byIds(popularIds) : []);
  // Everything ever seen in search is in the library store; with a full profile only the user's own tracks are listed.
  let known = $derived(artist ? artistTracks(ui.library?.tracks ?? [], artistName) : []);
  let listed = $derived(new Set(ui.library?.playlists.flatMap(item => item.trackIds)));
  const saved = (t: Track) => t.liked || t.downloaded || listed.has(t.id) || t.sources.some(source => source.kind === 'local');
  let tracks = $derived(releaseId ? (ui.library ? byIds(release?.tracks.map(t => t.id) ?? []) : []) : album ? albumTracks : artist ? (profile || loading ? known.filter(saved) : known) : byIds((id === 'history' ? ui.library?.history : ui.library?.recommendations) ?? []));
  let artistAlbums = $derived(artist ? albums(tracks) : []);
  let releases = $derived(allReleases ? profile?.releases ?? [] : profile?.releases.slice(0, 12) ?? []);
  let playing = $derived(popular.length ? popular : tracks);
  let title = $derived(releaseId ? release?.title ?? '' : album ? albumInfo?.title ?? '' : artist ? profile?.name ?? artistName : ui.t(id === 'history' ? 'library.history' : 'home.recommendations'));
  const artwork = (url: string | undefined) => ({ seed: 1, variant: 'orbit' as const, ...(url ? { url } : {}) });
</script>
<section class="screen"><header class="toolbar"><button class="icon-button" aria-label={ui.t('nav.back')} onclick={() => ui.nav.back()}><Icon name="chevron-left" /></button><span class="eyebrow">{ui.t(album ? 'common.album' : artist ? 'common.artist' : 'app.name')}</span><span class="spacer"></span></header>
  {#if artist && (profile?.picture || artistData)}<div class="artist-cover"><Cover artwork={profile?.picture ? artwork(profile.picture) : artistData!.artwork} round /></div>{/if}{#if releaseId && release}<div class="album-cover"><Cover artwork={artwork(release.cover)} /></div>{:else if album && albumTracks[0]}<div class="album-cover"><Cover artwork={albumTracks.find(t => t.artwork.url)?.artwork ?? albumTracks[0].artwork} /></div>{/if}<h1 class="screen-title">{title}</h1>
  {#if releaseId}<p class="count">{release ? `${release.artist}${release.year ? ` · ${release.year}` : ''} · ${ui.count(tracks.length)}` : ui.t(loading ? 'common.loading' : 'state.error')}</p>{:else if album && albumInfo}<p class="count">{#if albumTracks[0]}<button class="link" onclick={() => ui.nav.go({ name: 'artist', id: albumTracks[0]!.artist.id })}>{albumInfo.artist}</button>{/if}{albumInfo.year ? ` · ${albumInfo.year}` : ''} · {ui.count(tracks.length)}</p>{:else if artist}<p class="count">{loading && !popular.length ? ui.t('artist.loading') : ''}</p>{:else}<p class="count">{ui.count(tracks.length)}</p>{/if}
  <Button wide disabled={!playing.length} onclick={() => ui.play(playing.map(t => t.id))}><Icon name="play" size="s" />{ui.t('playlist.listen')}</Button>
  {#if popular.length}<h2 class="section-title">{ui.t('artist.popular')}</h2>{#each popular as track, index (track.id)}<TrackRow {track} active={ui.player?.trackId === track.id} onplay={() => ui.play(popular.map(t => t.id), index)} />{/each}{/if}
  {#if releases.length}<h2 class="section-title">{ui.t('artist.releases')}</h2><div class="albums">{#each releases as item (item.id)}<button class="release" onclick={() => ui.nav.go({ name: 'album', id: `dz-release:${item.id}` })}><span><Cover artwork={artwork(item.cover)} /></span><strong>{item.title}</strong><small>{ui.t(`artist.${item.kind}`)}{item.date ? ` · ${item.date.slice(0, 4)}` : ''}</small></button>{/each}</div>{#if !allReleases && (profile?.releases.length ?? 0) > 12}<button class="text-action" onclick={() => allReleases = true}>{ui.t('artist.showAll')}</button>{/if}{/if}
  {#if artist && tracks.length}<h2 class="section-title">{ui.t('artist.inLibrary')} · {ui.count(tracks.length)}</h2>{/if}
  {#if artistAlbums.length}<div class="albums">{#each artistAlbums as item (item.id)}<AlbumCard album={item} />{/each}</div>{/if}
  <div class="tracks">{#if !tracks.length && !popular.length && !loading}<EmptyState title={ui.t('library.empty')} description={ui.t('library.emptySub')} /><Button wide onclick={() => ui.nav.go({ name: 'search' }, true)}>{ui.t('state.findMusic')}</Button>{/if}<VirtualList items={tracks} itemKey={t => t.id}>{#snippet children(track, index)}<TrackRow {track} active={ui.player?.trackId === track.id} onplay={() => ui.play(tracks.map(t => t.id), index)} />{/snippet}</VirtualList></div>
</section>
<style>
  .toolbar { display: flex; align-items: center; justify-content: space-between; margin: calc(-1 * var(--space-3)) calc(-1 * var(--space-3)) var(--space-6); }
  .spacer { width: var(--touch-size); }
  .count { color: var(--color-text-muted); font-size: calc(var(--font-size-m) * var(--font-scale)); margin: var(--space-3) 0 var(--space-6); }
  .tracks { margin-top: var(--space-5); }
  .album-cover { width: calc(var(--cover-card) * 1.5); aspect-ratio: 1; border-radius: var(--radius-m); overflow: hidden; margin-bottom: var(--space-5); box-shadow: var(--shadow-cover, none); }
  .link { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .section-title { margin-top: var(--space-6); font-size: calc(var(--font-size-l) * var(--font-scale)); font-weight: var(--font-weight-semibold); margin-bottom: var(--space-3); }
  .release { display: flex; flex-direction: column; min-width: 0; text-align: start; }
  .release span { width: 100%; aspect-ratio: 1; border-radius: var(--radius-m); margin-bottom: var(--space-2); overflow: hidden; }
  .release strong { width: 100%; font-size: calc(var(--font-size-m) * var(--font-scale)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .release small { color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); margin-top: var(--space-1); }
  .albums { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--cover-card), 1fr)); gap: var(--space-4); margin-bottom: var(--space-6); }
  .artist-cover { width: var(--cover-card); height: var(--cover-card); border-radius: var(--radius-full); margin-bottom: var(--space-5); }
</style>
