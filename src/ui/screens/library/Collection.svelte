<script lang="ts">
  import { onDestroy } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import TrackRow from '../../components/library/TrackRow.svelte';
  import VirtualList from '../../components/library/VirtualList.svelte';
  import Cover from '../../components/library/Cover.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import Button from '../../components/common/Button.svelte';
  import Icon from '../../icons/Icon.svelte';
  import AlbumCard from '../../components/library/AlbumCard.svelte';
  import { albumOrder, albums } from '../../components/library/library-groups';
  import { artistTracks, primaryArtist, type ArtistProfile, type ArtistRelease, type ReleaseTracks } from '../../../core/library/artists';
  import type { Playlist, Track } from '../../../core/types';
  const ui = useModel();
  let { id, artist = false, album = false, playlist }: { id: string; artist?: boolean; album?: boolean; playlist?: Playlist } = $props();
  let artistData = $derived(ui.library?.tracks.find(t => t.artist.id === id)?.artist);
  let artistName = $derived(artistData ? primaryArtist(artistData.name) : '');
  let releaseId = $derived(album && id.startsWith('dz-release:') ? id.slice('dz-release:'.length) : '');
  let profile = $state.raw<ArtistProfile | null>(null), popularIds = $state.raw<readonly string[]>([]), release = $state.raw<ReleaseTracks>();
  let loading = $state(false), allAlbums = $state(false), allSingles = $state(false), starting = $state(''), alive = true;
  onDestroy(() => { alive = false; });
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
  // A playlist found by search: the same loading as in import, nothing is saved to the library's playlists.
  let playlistIds = $state.raw<readonly string[]>([]), failed = $state(false), retry = $state(0);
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
  // An album is listed in its own order (disc, track number); an artist page groups its albums first.
  let albumTracks = $derived(album && !releaseId ? (ui.library?.tracks ?? []).filter(t => t.albumId === id).sort(albumOrder) : []);
  let albumInfo = $derived(albumTracks.find(t => t.album)?.album);
  let popular = $derived(ui.library ? byIds(popularIds) : []);
  // Everything ever seen in search is in the library store; with a full profile only the user's own tracks are listed.
  let known = $derived(artist ? artistTracks(ui.library?.tracks ?? [], artistName) : []);
  let listed = $derived(new Set(ui.library?.playlists.flatMap(item => item.trackIds)));
  const saved = (t: Track) => t.liked || t.downloaded || listed.has(t.id) || t.sources.some(source => source.kind === 'local');
  let tracks = $derived(playlist ? (ui.library ? byIds(playlistIds) : []) : releaseId ? (ui.library ? byIds(release?.tracks.map(t => t.id) ?? []) : []) : album ? albumTracks : artist ? (profile || loading ? known.filter(saved) : known) : byIds((id === 'history' ? ui.library?.history : ui.library?.recommendations) ?? []));
  let artistAlbums = $derived(artist ? albums(tracks) : []);
  let sections = $derived([
    { title: 'library.albums', items: profile?.releases.filter(item => item.kind !== 'single') ?? [], all: allAlbums, more: () => allAlbums = true },
    { title: 'artist.singles', items: profile?.releases.filter(item => item.kind === 'single') ?? [], all: allSingles, more: () => allSingles = true },
  ]);
  // A single plays right away; only albums and EPs open as a page.
  async function open(item: ArtistRelease) {
    if (item.kind !== 'single') { ui.nav.go({ name: 'album', id: `dz-release:${item.id}` }); return; }
    starting = item.id;
    const found = await ui.api.artists!.release(item.id).then(value => value.tracks, () => []);
    if (!alive || starting !== item.id) return;
    starting = '';
    if (found.length) ui.play(found.map(t => t.id)); else ui.notify('artist.notFound');
  }
  let playing = $derived(popular.length ? popular : tracks);
  let title = $derived(playlist ? playlist.title : releaseId ? release?.title ?? '' : album ? albumInfo?.title ?? '' : artist ? profile?.name ?? artistName : ui.t(id === 'history' ? 'library.history' : 'home.recommendations'));
  const artwork = (url: string | undefined) => ({ seed: 1, variant: 'orbit' as const, ...(url ? { url } : {}) });
</script>
<section class="screen"><header class="toolbar"><button class="icon-button" aria-label={ui.t('nav.back')} onclick={() => ui.nav.back()}><Icon name="chevron-left" /></button><span class="eyebrow">{ui.t(playlist ? 'common.playlist' : album ? 'common.album' : artist ? 'common.artist' : 'app.name')}</span><span class="spacer"></span></header>
  <div class="hero">{#if playlist}<div class="album-cover"><Cover artwork={playlist.artwork} /></div>{/if}{#if artist && (profile?.picture || artistData)}<div class="artist-cover"><Cover artwork={profile?.picture ? artwork(profile.picture) : artistData!.artwork} round /></div>{/if}{#if releaseId && release}<div class="album-cover"><Cover artwork={artwork(release.cover)} /></div>{:else if album && albumTracks[0]}<div class="album-cover"><Cover artwork={albumTracks.find(t => t.artwork.url)?.artwork ?? albumTracks[0].artwork} /></div>{/if}<div class="about"><h1 class="screen-title">{title}</h1>
  {#if playlist}<p class="count">{[playlist.author, loading ? ui.t('common.loading') : failed ? '' : ui.count(tracks.length)].filter(Boolean).join(' · ')}</p>{:else if releaseId}<p class="count">{release ? `${release.artist}${release.year ? ` · ${release.year}` : ''} · ${ui.count(tracks.length)}` : ui.t(loading ? 'common.loading' : 'state.error')}</p>{:else if album && albumInfo}<p class="count">{#if albumTracks[0]}<button class="link" onclick={() => ui.nav.go({ name: 'artist', id: albumTracks[0]!.artist.id })}>{albumInfo.artist}</button>{/if}{albumInfo.year ? ` · ${albumInfo.year}` : ''} · {ui.count(tracks.length)}</p>{:else if artist}<p class="count">{loading && !popular.length ? ui.t('artist.loading') : ''}</p>{:else}<p class="count">{ui.count(tracks.length)}</p>{/if}
  <Button wide disabled={!playing.length} onclick={() => ui.play(playing.map(t => t.id))}><Icon name="play" size="s" />{ui.t('playlist.listen')}</Button></div></div>
  {#if popular.length}<h2 class="section-title">{ui.t('artist.popular')}</h2>{#each popular as track, index (track.id)}<TrackRow {track} active={ui.player?.trackId === track.id} onplay={() => ui.play(popular.map(t => t.id), index)} />{/each}{/if}
  {#each sections as section (section.title)}{#if section.items.length}<h2 class="section-title">{ui.t(section.title)}</h2><div class="card-grid">{#each section.all ? section.items : section.items.slice(0, 12) as item (item.id)}<button class="release" aria-busy={starting === item.id} onclick={() => open(item)}><span><Cover artwork={artwork(item.cover)} />{#if item.kind === 'single'}<i><Icon name="play" size="s" /></i>{/if}</span><strong>{item.title}</strong><small>{item.kind === 'ep' ? 'EP · ' : ''}{item.date.slice(0, 4)}</small></button>{/each}</div>{#if !section.all && section.items.length > 12}<button class="text-action" onclick={section.more}>{ui.t('artist.showAll')}</button>{/if}{/if}{/each}
  {#if artist && tracks.length}<h2 class="section-title">{ui.t('artist.inLibrary')} · {ui.count(tracks.length)}</h2>{/if}
  {#if artistAlbums.length}<div class="card-grid">{#each artistAlbums as item (item.id)}<AlbumCard album={item} />{/each}</div>{/if}
  <div class="tracks">{#if failed}<EmptyState title={ui.t('state.error')} description={ui.t('state.errorHint')} /><button class="text-action" onclick={() => retry++}>{ui.t('state.retry')}</button>{:else if !tracks.length && !popular.length && !loading}<EmptyState title={ui.t('library.empty')} description={ui.t('library.emptySub')} /><Button wide onclick={() => ui.nav.go({ name: 'search' }, true)}>{ui.t('state.findMusic')}</Button>{/if}<VirtualList items={tracks} itemKey={t => t.id}>{#snippet children(track, index)}<TrackRow {track} active={ui.player?.trackId === track.id} onplay={() => ui.play(tracks.map(t => t.id), index)} />{/snippet}</VirtualList></div>
</section>
<style>
  .toolbar { display: flex; align-items: center; justify-content: space-between; margin: calc(-1 * var(--space-3)) calc(-1 * var(--space-3)) var(--space-6); }
  .spacer { width: var(--touch-size); }
  .count { color: var(--color-text-muted); font-size: calc(var(--font-size-m) * var(--font-scale)); margin: var(--space-3) 0 var(--space-6); }
  .tracks { margin-top: var(--space-5); }
  .album-cover { width: calc(var(--cover-card) * 1.5); aspect-ratio: 1; border-radius: var(--radius-m); overflow: hidden; margin-bottom: var(--space-5); box-shadow: var(--shadow-cover, none); }
  .about { min-width: 0; flex: 1; }
  .about :global(button.wide) { max-width: 340px; }
  .about h1 { overflow-wrap: anywhere; }
  @media (min-width: 700px) { .hero { display: flex; align-items: center; gap: var(--space-6); } .album-cover, .artist-cover { flex-shrink: 0; width: calc(var(--cover-card) * 1.5); height: auto; aspect-ratio: 1; margin-bottom: 0; } .count { margin-bottom: var(--space-4); } }
  .link { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .section-title { margin-top: var(--space-6); font-size: calc(var(--font-size-l) * var(--font-scale)); font-weight: var(--font-weight-semibold); margin-bottom: var(--space-3); }
  .release { display: flex; flex-direction: column; min-width: 0; text-align: start; }
  .release span { position: relative; width: 100%; aspect-ratio: 1; border-radius: var(--radius-m); margin-bottom: var(--space-2); overflow: hidden; }
  .release i { position: absolute; right: var(--space-2); bottom: var(--space-2); display: grid; place-items: center; width: calc(var(--touch-size) * .75); aspect-ratio: 1; border-radius: var(--radius-full); background: var(--color-surface-1); }
  .release[aria-busy='true'] span { opacity: .5; }
  .release strong { width: 100%; font-size: calc(var(--font-size-m) * var(--font-scale)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .release small { color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); margin-top: var(--space-1); }
  .card-grid { margin-bottom: var(--space-6); }
  .artist-cover { width: var(--cover-card); height: var(--cover-card); border-radius: var(--radius-full); margin-bottom: var(--space-5); }
</style>
