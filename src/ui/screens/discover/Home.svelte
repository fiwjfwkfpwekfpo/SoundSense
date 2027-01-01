<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import PlayerButton from '../../components/player/PlayerButton.svelte';
  import SectionLink from '../../components/common/SectionLink.svelte';
  import IconButton from '../../components/common/IconButton.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import Cover from '../../components/library/Cover.svelte';
  import PlaylistCard from '../../components/library/PlaylistCard.svelte';
  import Charts from './Charts.svelte';
  import ForYou from './ForYou.svelte';
  import Icon from '../../icons/Icon.svelte';
  const ui = useModel();
  // The lower sections come a frame later, so the screen starts to move without them; a saved scroll position needs them at once.
  let whole = $state(untrack(() => ui.nav.scroll > 0));
  onMount(() => { let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { whole = true; }); }); return () => cancelAnimationFrame(frame); });
  let resume = $derived(ui.track);
  let played = $state(0);
  $effect.pre(() => { if (!ui.nav.overlay) played = resume ? Math.round(ui.position / (ui.length(resume) || 1) * 400) / 400 : 0; });
</script>
<section class="screen home" aria-label={ui.t('nav.home')}>
  <header class="screen-header"><div>{#if !ui.sideNav}<p class="eyebrow"><img src="/SoundSense.png" alt="" />{ui.t('app.name')}</p>{/if}<h1 class="screen-title">{ui.t('nav.home')}</h1></div>{#if !ui.sideNav}<IconButton icon="library" label={ui.t('nav.library')} onclick={() => ui.nav.go({ name: 'library' })} />{/if}</header>
  <button class="search-field search-link" onclick={() => ui.nav.go({ name: 'search' }, true)}><Icon name="search" /><span>{ui.t('home.search')}</span></button>
  {#if !(ui.library?.playlists.some(playlist => playlist.trackIds.length)) && !ui.library?.history.length}<EmptyState title={ui.t('home.startTitle')} description={ui.t('home.startSubtitle')} action={ui.t('import.title')} onaction={() => ui.nav.go({ name: 'import', source: 'local' })} />{/if}
  {#if ui.settings.values.recommendations !== false && (ui.api.recommendations || ui.library?.recommendations.length)}<ForYou />{/if}
  {#if whole}
  {#if ui.api.charts && ui.settings.values.charts !== false && ['chartYa', 'chartSpotify', 'chartSc'].some(key => ui.settings.values[key] !== false)}<Charts />{/if}
  <section class="home-section">
    {#if resume}<SectionLink title={ui.t('home.continue')} onclick={() => ui.nav.go({ name: 'library', tab: 'history' })} />{/if}
    {#if resume}<div class="resume-card"><button class="resume-main" aria-label={ui.t('player.open')} onclick={() => ui.api.player.resume()}><span class="resume-art"><Cover artwork={resume.artwork} /></span><span class="resume-text"><strong>{resume.title}</strong><span>{resume.artist.name}</span><span class="resume-progress"><i style:transform={`scaleX(${played})`}></i></span></span></button><PlayerButton command="toggle" size="s" surface /></div>{/if}
  </section>
  <section class="home-section">
    <SectionLink title={ui.t('home.playlists')} onclick={() => ui.nav.go({ name: 'library', tab: 'playlists' })} />
    <div class="card-strip">{#each ui.library?.playlists ?? [] as playlist (playlist.id)}<PlaylistCard {playlist} />{/each}</div>
  </section>
  {/if}
</section>
<style>
  .eyebrow { margin-bottom: var(--space-1); display: flex; align-items: center; gap: var(--space-2); }
  .eyebrow img { width: var(--space-6); height: var(--space-6); border-radius: var(--radius-s); }
  .screen-header { margin-bottom: var(--space-5); }
  .search-link { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); text-align: start; }
  .home-section { margin-top: var(--space-5); }
  .resume-card { display: flex; align-items: center; padding: var(--space-2); padding-right: var(--space-3); background: var(--color-surface-1); border-radius: var(--radius-m); gap: var(--space-3); }
  .resume-main { display: flex; flex: 1; min-width: 0; gap: var(--space-3); text-align: start; }
  .resume-art { width: var(--cover-row); height: var(--cover-row); flex-shrink: 0; border-radius: var(--radius-s); }
  .resume-text { display: flex; flex-direction: column; justify-content: center; gap: var(--space-1); min-width: 0; flex: 1; }
  .resume-text strong { font-size: calc(var(--font-size-sm) * var(--font-scale)); font-weight: var(--font-weight-semibold); }
  .resume-text > span { font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); }
  .resume-progress { width: 100%; height: var(--progress-height); background: var(--color-surface-3); border-radius: var(--radius-full); margin-top: var(--space-1); overflow: hidden; }
  .resume-progress i { display: block; height: 100%; background: var(--color-text); transform-origin: left; will-change: transform; }
  @media (min-width: 900px) { .card-strip { --card-size: var(--card-width); } }
</style>
