<script lang="ts">
  import { onMount } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { layout } from '../../state/layout.svelte';
  import Button from '../../components/common/Button.svelte';
  import SectionHeader from '../../components/common/SectionHeader.svelte';
  import SkeletonRows from '../../components/common/SkeletonRows.svelte';
  import TrackList from '../../components/library/TrackList.svelte';
  /** "For you": Riff-style taste profile + Deezer/YouTube Music candidates, built on the device. */
  const ui = useModel();
  let tracks = $derived((ui.library?.recommendations ?? []).flatMap(id => { const track = ui.api.library.getTrack(id); return track ? [track] : []; }));
  let phase = $derived(ui.recommendationState?.phase ?? 'idle');
  // Wait until the screen has settled: the first build makes dozens of requests.
  onMount(() => { const timer = setTimeout(() => void ui.api.recommendations?.refresh(), 1500); return () => clearTimeout(timer); });
</script>
<section class="for-you" data-testid="for-you">
  <SectionHeader title={ui.t('home.forYou')} hint={ui.t('home.forYouSub')} busy={phase === 'loading'} onrefresh={ui.api.recommendations && (() => void ui.api.recommendations?.refresh({ force: true }))} />
  {#if tracks.length}
    <div class="rows"><TrackList {tracks} limit={layout.wide ? 6 : 5} /></div>
    <div class="actions"><Button variant="text" onclick={() => ui.play(tracks.map(item => item.id))}>{ui.t('home.playAll')}</Button>{#if tracks.length > 5}<Button variant="text" onclick={() => ui.nav.go({ name: 'collection', id: 'recommendations' })}>{ui.t('home.showAll')}</Button>{/if}</div>
  {:else if phase === 'loading'}<p class="status" role="status">{ui.t('home.forYouLoading')}</p><SkeletonRows count={5} />
  {:else if phase === 'error'}<p class="status">{ui.t('home.forYouError')}</p><Button variant="text" onclick={() => void ui.api.recommendations?.refresh({ force: true })}>{ui.t('common.retry')}</Button>
  {:else}<p class="status">{ui.t('home.forYouEmpty')}</p>{/if}
</section>
<style>
  .for-you { margin-top: var(--space-6); }
  p { color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); line-height: var(--line-height-body); }
  .rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, max(360px, 40%)), 1fr)); column-gap: var(--space-7); }
  .actions { display: flex; justify-content: space-between; gap: var(--space-3); }
</style>
