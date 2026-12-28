<script lang="ts">
  import { onDestroy } from 'svelte';
  import { artistTracks, primaryArtist, type ArtistProfile, type ArtistRelease } from '../../../core/library/artists';
  import type { Track } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import { layout } from '../../state/layout.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import ScreenHeader from '../../components/common/ScreenHeader.svelte';
  import SectionLink from '../../components/common/SectionLink.svelte';
  import SkeletonRows from '../../components/common/SkeletonRows.svelte';
  import AlbumCard from '../../components/library/AlbumCard.svelte';
  import CardSection from '../../components/library/CardSection.svelte';
  import MediaCard from '../../components/library/MediaCard.svelte';
  import PageHero from '../../components/library/PageHero.svelte';
  import PlayActions from '../../components/library/PlayActions.svelte';
  import TrackList from '../../components/library/TrackList.svelte';
  import { albums } from '../../components/library/library-groups';
  import Icon from '../../icons/Icon.svelte';
  const ui = useModel();
  const view = ui.nav.view;
  let { id }: { id: string } = $props();
  let artist = $derived(ui.library?.tracks.find(t => t.artist.id === id)?.artist);
  let name = $derived(artist ? primaryArtist(artist.name) : '');
  let profile = $state.raw<ArtistProfile | null>(null), popularIds = $state.raw<readonly string[]>([]);
  let loading = $state(false), allPopular = $state(!!view.allPopular), starting = $state(''), alive = true;
  onDestroy(() => { alive = false; });
  $effect(() => {
    const api = ui.api.artists;
    if (!api || !name) return;
    const controller = new AbortController(), signal = controller.signal;
    loading = true;
    void api.profile(name, signal).then(async value => {
      if (signal.aborted || !value) return;
      profile = value;
      const tracks = await api.popular(value.id, signal);
      if (!signal.aborted) popularIds = tracks.map(t => t.id);
    }).catch(() => {}).finally(() => { if (!signal.aborted) loading = false; });
    return () => controller.abort();
  });
  let popular = $derived(ui.library ? popularIds.flatMap(item => ui.api.library.getTrack(item) ?? []) : []);
  let brief = $derived(layout.wide ? 6 : 5);
  // Everything ever seen in search is in the library store; with a full profile only the user's own tracks are listed.
  let known = $derived(artistTracks(ui.library?.tracks ?? [], name));
  let listed = $derived(new Set(ui.library?.playlists.flatMap(item => item.trackIds)));
  const saved = (t: Track) => t.liked || t.downloaded || listed.has(t.id) || t.sources.some(source => source.kind === 'local');
  let tracks = $derived(profile || loading ? known.filter(saved) : known);
  let ownAlbums = $derived(albums(tracks));
  let sections = $derived([
    { id: 'albums', title: 'library.albums', items: profile?.releases.filter(item => item.kind !== 'single') ?? [] },
    { id: 'singles', title: 'artist.singles', items: profile?.releases.filter(item => item.kind === 'single') ?? [] },
  ].filter(section => section.items.length));
  // A single plays right away; only albums and EPs open as a page.
  async function open(item: ArtistRelease) {
    if (item.kind !== 'single') { ui.nav.go({ name: 'album', id: `dz-release:${item.id}` }); return; }
    starting = item.id;
    const found = await ui.api.artists!.release(item.id).then(value => value.tracks, () => []);
    if (!alive || starting !== item.id) return;
    starting = '';
    if (found.length) ui.play(found.map(t => t.id)); else ui.notify('artist.notFound');
  }
  const artwork = (url?: string) => ({ seed: 1, variant: 'orbit' as const, ...(url ? { url } : {}) });
</script>
{#snippet playMark()}<i class="play-mark"><Icon name="play" size="s" /></i>{/snippet}
{#snippet release(item: ArtistRelease)}<MediaCard artwork={artwork(item.cover)} title={item.title} detail={`${item.kind === 'ep' ? 'EP · ' : ''}${item.date.slice(0, 4)}`} busy={starting === item.id} overlay={item.kind === 'single' ? playMark : undefined} onclick={() => open(item)} />{/snippet}
<section class="screen" aria-busy={loading}>
  <ScreenHeader eyebrow={ui.t('common.artist')} />
  <PageHero round artwork={profile?.picture ? artwork(profile.picture) : artist?.artwork ?? artwork()} title={profile?.name ?? name}><PlayActions tracks={popular.length ? popular : tracks} /></PageHero>
  {#if popular.length || loading}
    <SectionLink title={ui.t('artist.popular')} open={allPopular} onclick={popular.length > brief ? () => { allPopular = !allPopular; view.allPopular = allPopular; } : undefined} />
    <div class="track-columns">{#if popular.length}<TrackList tracks={popular} limit={allPopular ? popular.length : brief} />{:else}<SkeletonRows count={allPopular ? 10 : brief} />{/if}</div>
  {/if}
  {#each sections as section (section.id)}<CardSection id={section.id} title={ui.t(section.title)} items={section.items} card={release} />{/each}
  {#if tracks.length}<div class="own"><SectionLink title={ui.t('artist.inLibrary')} count={tracks.length} />
    {#if ownAlbums.length}<div class="card-grid">{#each ownAlbums as item (item.id)}<AlbumCard album={item} />{/each}</div>{/if}</div>
    <!-- Stays a direct child of the screen: the virtual list follows its parent's size when the sections above open. -->
    <TrackList {tracks} />
  {:else if !loading && !popular.length && !sections.length}<EmptyState title={ui.t('library.empty')} description={ui.t('library.emptySub')} action={ui.t('state.findMusic')} onaction={() => ui.nav.go({ name: 'search' }, true)} />{/if}
</section>
<style>
  .own { margin-top: var(--space-5); }
  .own .card-grid { margin-bottom: var(--space-5); }
  .play-mark { position: absolute; right: var(--space-2); bottom: var(--space-2); display: grid; place-items: center; width: calc(var(--touch-size) * .75); aspect-ratio: 1; border-radius: var(--radius-full); background: var(--color-surface-1); }
</style>
