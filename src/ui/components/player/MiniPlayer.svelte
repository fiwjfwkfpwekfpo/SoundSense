<script lang="ts">
  import { motionElement } from '../../appearance/loader';
  import PlayerButton from './PlayerButton.svelte';
  import VolumeControl from './VolumeControl.svelte';
  import ProgressBar from './ProgressBar.svelte';
  import { isDesktop } from '../../../platform/system/desktop';
  import { pointerSpeed } from '../../appearance/motion/drag';
  import { onDestroy } from 'svelte';
  import { cardSwipe } from '../../appearance/motion/card-swipe';
  import { useModel } from '../../state/context.svelte';
  import { motionTransition, miniDrop, rememberMiniPlayer, miniPlayerRelease } from '../../appearance/motion/runtime';
  import Cover from '../library/Cover.svelte';
  import MixCover from '../library/MixCover.svelte';
  import { mixStatus } from '../../state/mix';
  import { loadArtwork } from '../../../platform/storage/artwork';
  const ui = useModel();
  let mix = $derived(mixStatus(ui));
  let resolving = $derived(!!ui.player?.resolving);
  let loading = $state(false);
  $effect(() => { if (!resolving) { loading = false; return; } const timer = setTimeout(() => loading = true, 150); return () => clearTimeout(timer); });
  $effect(() => { for (const offset of [-1, 1]) { const id = ui.player?.queue[(ui.player?.currentIndex ?? 0) + offset]?.trackId, url = id && ui.api.library.getTrack(id)?.artwork.url; if (url) void loadArtwork(url).catch(() => {}); } });
  // Nobody sees the card under a full-screen overlay.
  let position = $state(0);
  $effect.pre(() => { if (!ui.nav.overlay) position = ui.position; });
  let card = $state<HTMLDivElement>();
  const swipe = cardSwipe(() => card, () => ui.appearance.elements.player ?? ui.appearance.groups.player);
  onDestroy(swipe.destroy);
  let gesture: { id: number; x: number; y: number; origin: {x:number; y:number}; vx: ReturnType<typeof pointerSpeed>; vy: ReturnType<typeof pointerSpeed>; axis: 'pending' | 'x' | 'y' } | null = null;
  let suppressClick = false;
  function down(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('[role="slider"],input')) return;
    suppressClick = false;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: swipe.grab(), vx: pointerSpeed(event.clientX,event.timeStamp), vy: pointerSpeed(event.clientY,event.timeStamp), axis: 'pending' };
  }
  function move(event: PointerEvent) {
    if (!gesture || event.pointerId !== gesture.id || !card) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    // A swipe up to open the player often drifts sideways: horizontal needs a clearly horizontal start.
    if (gesture.axis === 'pending' && Math.max(Math.abs(dx), Math.abs(dy)) > 10) {
      gesture.axis = Math.abs(dx) > Math.abs(dy) * 2 ? 'x' : 'y'; suppressClick = true; card.setPointerCapture(event.pointerId);
    }
    if (gesture.axis === 'x' && dy < -24 && Math.abs(dy) > Math.abs(dx) * .8) gesture.axis = 'y';
    const vx = gesture.vx.move(event.clientX,event.timeStamp), vy = gesture.vy.move(event.clientY,event.timeStamp);
    if (gesture.axis === 'x') swipe.moveX(gesture.origin.x + dx, vx);
    else if (gesture.axis === 'y') swipe.moveY(gesture.origin.y + Math.max(-45, Math.min(25, dy * .4)), vy * .4);
  }
  function up(event: PointerEvent) {
    if (!gesture || event.pointerId !== gesture.id || !card) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y, axis = gesture.axis;
    const vx = gesture.vx.release(event.timeStamp), vy = gesture.vy.release(event.timeStamp);
    gesture = null;
    if (event.type === 'pointerup' && axis === 'y' && dy < -48 && Math.abs(dy) > Math.abs(dx) * .8) {
      suppressClick = true;
      miniPlayerRelease(card, vy * .4, ui.appearance.elements.player ?? ui.appearance.groups.player);
      swipe.moveX(0); swipe.moveY(0); ui.nav.open('player'); return;
    }
    if (event.type === 'pointerup' && axis === 'x' && Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      suppressClick = true;
      swipe.swap(dx < 0 ? 1 : -1, vx, () => {
        const before = ui.track?.id;
        if (dx < 0) ui.api.player.next(); else ui.api.player.previous(false);
        return before !== ui.track?.id;
      });
    } else swipe.settle(axis === 'x' ? vx : 0, axis === 'y' ? vy * .4 : 0);
  }
  // Desktop, narrow window: the volume lives here (a phone has its own keys).
  const desktopVolume = isDesktop() && !!ui.api.audioSettings;
</script>
{#if ui.track && ui.player}
  <div class="mini-viewport" use:miniDrop role="group" aria-label={ui.t('player.title')} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}><div bind:this={card} class="mini" use:rememberMiniPlayer role="group" aria-label={ui.t('player.title')} data-testid="mini-player" onclickcapture={event => { if (suppressClick && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); } }}>
    <button class="info" aria-label={ui.t('player.open')} onclick={event => { if (event.detail === 0 || !suppressClick) ui.nav.open('player'); }}>
      <span class="art"><Cover artwork={ui.track.artwork} animate={false} /><MixCover /></span><span class="text">{#key ui.track.id}<span class="title-motion" use:motionElement={{ id: 'title', parameters: ui.appearance.elements.title }} in:motionTransition={{ group: 'title' }}><span class="title-content" data-motion-content><strong data-title-text data-title={ui.track.title} aria-label={ui.track.title}>{ui.track.title}</strong><span role={loading ? 'status' : undefined}>{loading ? ui.t('player.loading') : ui.track.artist.name}{#if mix}<i class="mix" class:mixing={mix.mixing}>{mix.text}</i>{/if}</span></span></span>{/key}</span>
    </button>
    <PlayerButton command="toggle" size="s" />
    <PlayerButton command="like" size="s" />
    {#if desktopVolume}<VolumeControl />{/if}
    <PlayerButton command="next" size="s" class="next" />
    <div class="progress">
      {#key ui.track.id}<ProgressBar compact {position} duration={ui.length(ui.track)} onseek={fraction => ui.track && ui.seek(fraction * ui.length(ui.track))} />{/key}
    </div>
  </div></div>
{/if}
<style>
  .mini-viewport { --mini-seek-height: 24px; position: relative; height: calc(var(--mini-height) + var(--mini-seek-height) - var(--space-2)); overflow: hidden; border-radius: var(--radius-m); touch-action: none; }
  .mini { position: relative; height: 100%; display: flex; align-items: center; border-radius: var(--radius-m); padding: var(--space-2) var(--space-2) var(--mini-seek-height); background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); overflow: hidden; box-shadow: var(--shadow-nav); touch-action: none; will-change: transform; }
  .info { display: flex; align-items: center; gap: var(--space-3); text-align: start; min-width: 0; flex: 1; min-height: var(--touch-size); }
  .mix { font-style: normal; } .mix::before { content: '·'; margin: 0 var(--space-1); }
  .mixing { color: var(--color-accent); }
  .art { position: relative; width: var(--cover-mini); height: var(--cover-mini); border-radius: var(--radius-s); flex-shrink: 0; }
  .text { position: relative; display: block; min-width: 0; flex: 1; }
  .title-motion { display: block; width: 100%; }
  .title-content { display: flex; flex-direction: column; gap: var(--space-1); width: 100%; }
  strong { font-size: calc(var(--font-size-sm) * var(--font-scale)); font-weight: var(--font-weight-semibold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title-content > span { font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mini :global(.next) { color: var(--color-text-muted); }
  .progress { position: absolute; bottom: 0; left: var(--space-3); right: var(--space-3); }
</style>
