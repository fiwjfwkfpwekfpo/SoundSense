<script lang="ts">
  import { flushSync, onDestroy, tick, untrack } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { motionElement } from '../../appearance/loader';
  import { easingToCss } from '../../appearance/motion/runtime';
  import { animateSpring } from '../../appearance/motion/spring';
  import { gestureSpring } from '../../appearance/motion/drag';
  import Cover from './Cover.svelte';
  import MixCover from './MixCover.svelte';
  import type { Track } from '../../../core/types';
  import { loadArtwork } from '../../../platform/storage/artwork';
  let { dragX = 0, dragY = 0 }: { dragX?: number; dragY?: number } = $props();
  const ui = useModel();
  const uid = $props.id();
  let liveCovers = $derived(!!ui.api.liveCovers && !!(ui.settings.values.liveCovers || ui.settings.values.liveCoversYandex));
  let liveCover = $derived(liveCovers ? import('./LiveCover.svelte') : undefined);
  // A change that was over before the player opened is not shown again.
  const shown = untrack(() => ui.player?.crossfade ? undefined : ui.player?.transition?.id);
  let transition = $derived(ui.player?.transition?.id === shown ? undefined : ui.player?.transition);
  let elapsed = $state(1);
  let currentElement = $state<HTMLDivElement>(), outgoingElement = $state<HTMLDivElement>();
  let coverMotion = $derived(ui.appearance.elements.cover ?? ui.appearance.groups.cover);
  let coverEffect = $derived(coverMotion.effect);
  let swipe = $state.raw<{ from: Track; to: Track; span: number; offset: number; priorTransitionId?: number }>();
  let leaving = $state(false);
  const progress = $derived(leaving ? 0 : elapsed);
  let width = $state(0);
  let flight: ReturnType<typeof animateSpring> | undefined;
  function land() { flight?.stop(); flight = undefined; leaving = false; }
  const activeSwipe = $derived(swipe && (ui.track?.id === swipe.from.id || ui.track?.id === swipe.to.id) ? swipe : undefined);
  const displayed = $derived(activeSwipe && ui.track?.id === activeSwipe.from.id ? activeSwipe.to : ui.track);
  const scale = $derived(1 - Math.min(.12, Math.abs(dragY) / 1600));
  const old = $derived(!activeSwipe && transition && elapsed < 1 ? ui.api.library.getTrack(transition.from) : undefined);
  const next = $derived(ui.api.library.getTrack(ui.player?.queue[(ui.player?.currentIndex ?? 0) + 1]?.trackId ?? ''));
  $effect(() => { if (ui.player?.crossfade) return; const url = next?.artwork.url; if (url) void loadArtwork(url).catch(() => {}); });

  export function releaseSwipe(to: Track, direction: 1 | -1, offset: number, velocity: number) {
    const from = ui.track;
    if (!from) return false;
    const config = gestureSpring(coverMotion);
    if (!width || !config.response) return false;
    const span = direction * width;
    swipe = { from, to, span, offset, priorTransitionId: transition?.id };
    flight?.stop();
    leaving = true;
    flushSync();
    if (!currentElement || !outgoingElement) { land(); return false; }
    const origin = span + offset;
    flight = animateSpring(origin, velocity, config, [
      [currentElement, value => ({ transform: `translateX(${value}px)` })],
      [outgoingElement, value => ({ transform: `translateX(${value - span}px) rotate(${offset / 24 * Math.min(1, Math.abs(value / origin))}deg)`, opacity: Math.max(0, Math.min(1, 2 - 2 * Math.abs((value - span) / span))) })],
    ], land);
    return true;
  }
  export function grabSwipe() {
    if (!activeSwipe || !flight) return;
    const offset = flight.value;
    land();
    return offset;
  }
  onDestroy(() => flight?.stop());

  // Double tap on the cover: a heart pops over it, the cover gives a short bounce.
  let likeMotion = $derived(ui.appearance.elements.like ?? ui.appearance.groups.general);
  let burst = $state<{ id: number; liked: boolean }>();
  let burstElement = $state<HTMLDivElement>(), bounceElement = $state<HTMLDivElement>();
  let burstId = 0;
  export function likeBurst(liked: boolean) {
    const motion = untrack(() => likeMotion);
    if (!motion.duration || motion.effect === 'none') return;
    burst = { id: ++burstId, liked };
  }
  $effect(() => {
    const current = burst, element = burstElement, bounce = bounceElement;
    if (!current || !element) return;
    const motion = untrack(() => likeMotion);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = Math.max(450, Math.min(900, motion.duration * 3.5));
    const easing = easingToCss(motion.easing, motion);
    const frames: Keyframe[] = reduced ? [{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 0 }]
      : current.liked
        ? [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(1.18)', offset: .3 }, { opacity: 1, transform: 'scale(1)', offset: .55 }, { opacity: 0, transform: 'translateY(-18%) scale(.9)' }]
        : [{ opacity: 0, transform: 'scale(1.1)' }, { opacity: 1, transform: 'scale(1)', offset: .25 }, { opacity: 1, transform: 'scale(.9)', offset: .55 }, { opacity: 0, transform: 'translateY(12%) scale(.55)' }];
    const animations = [element.animate(frames, { duration, easing: reduced ? 'linear' : 'ease-out', fill: 'both' })];
    if (bounce && !reduced) animations.push(bounce.animate([{ transform: 'scale(1)' }, { transform: `scale(${current.liked ? .95 : .97})`, offset: .25 }, { transform: 'scale(1)' }], { duration: duration * .6, easing }));
    void animations[0]!.finished.then(() => { if (burst?.id === current.id) burst = undefined; }).catch(() => {});
    return () => { for (const animation of animations) animation.cancel(); };
  });

  const horizontalDrag = $derived(!!dragX || leaving);
  let direction = $derived(transition?.direction ?? 1);
  $effect(() => {
    const current = transition, active = activeSwipe;
    // The transport can publish while the gesture is already animating.
    if (active && (!current || current.id === active.priorTransitionId || current.from === active.from.id && current.to === active.to.id)) {
      elapsed = 1;
      return;
    }
    if (untrack(() => swipe)) { land(); swipe = undefined; }
    const group = untrack(() => coverMotion);
    // A mix has a cover animation of its own (MixCover).
    if (!current || !group.duration || group.effect === 'none' || untrack(() => ui.player?.crossfade?.beats)) { elapsed = 1; return; }
    const duration = group.duration;
    const easing = easingToCss(group.easing, group);
    const effect = untrack(() => coverEffect), dir = current.direction;
    elapsed = 0; let cancelled = false; const animations: Animation[] = [];
    const finishSample = ui.debug?.sampleTransition(duration, stats => ui.api.diagnostics?.record('ui', 'track.transition.frames', { ...stats, transitionId: current.id, kind: current.kind, effect, duration, queue: ui.player?.queue.length ?? 0, library: ui.library?.tracks.length ?? 0, pixelRatio: devicePixelRatio, cores: navigator.hardwareConcurrency }));
    if (ui.debug) void ui.api.performance?.sampleTransition(duration).then(stats => ui.api.diagnostics?.record('ui', 'track.transition.nativeFrames', { ...stats, transitionId: current.id, kind: current.kind, effect, duration })).catch(() => {});
    void tick().then(() => {
      if (cancelled || !currentElement) return;
      const incoming: Keyframe[] = [], outgoing: Keyframe[] = [];
      // Polygon reveals need intermediate vertices. Other effects interpolate two compositor frames.
      for (const p of effect === 'goo' ? [0, .25, .5, .75, 1] : [0, 1]) {
        incoming.push({ offset: p, transform: transformFor(p, effect, dir), opacity: ['crossfade', 'zoom'].includes(effect) ? p : effect === 'stack' ? .62 + .38 * p : 1, ...(effect === 'goo' ? { clipPath: clipFor(p) } : {}) });
        outgoing.push({ offset: p, transform: effect === 'stack' ? `translateX(${-dir * p * 115}%) rotate(${-dir * p * 12}deg)` : effect === 'slide' ? `translateX(${-dir * p * 100}%)` : 'none', opacity: effect === 'goo' ? 1 : current.kind === 'manual' && effect === 'stack' ? Math.min(1, (1 - p) / .3) : 1 - p });
      }
      animations.push(currentElement.animate(incoming, { duration, easing, fill: 'forwards' }));
      if (outgoingElement) animations.push(outgoingElement.animate(outgoing, { duration, easing, fill: 'forwards' }));
      void animations[0]!.finished.then(async () => { if (!cancelled) { elapsed = 1; await tick(); if (!cancelled) for (const animation of animations) animation.cancel(); } }).catch(() => {});
    });
    return () => { cancelled = true; for (const animation of animations) animation.cancel(); finishSample?.(); };
  });
  function transformFor(progress: number, effect: string, dir: number): string {
    if (effect === 'stack') return `translateY(${-12 * (1 - progress)}px) scale(${.92 + .08 * progress})`;
    if (effect === 'zoom') return `scale(${1.1 - .1 * progress})`;
    if (effect === 'slide') return `translateX(${dir * (1 - progress) * 100}%)`;
    return 'none';
  }
  function clipFor(progress: number) { return `polygon(0 0,100% 0,100% ${Math.min(100, progress * 120)}%,85% ${Math.min(100, progress * 130)}%,70% ${Math.min(100, progress * 115)}%,55% ${Math.min(100, progress * 135)}%,40% ${Math.min(100, progress * 110)}%,25% ${Math.min(100, progress * 130)}%,10% ${Math.min(100, progress * 115)}%,0 ${Math.min(100, progress * 125)}%)`; }
</script>
{#if displayed}
<div class="art-stack" use:motionElement={{id:'cover',parameters:ui.appearance.elements.cover}} bind:clientWidth={width} data-testid="track-artwork" data-effect={coverEffect} data-transition-progress={progress.toFixed(3)}>
  {#if coverEffect === 'stack' && next}<div class="stack-back" class:away={horizontalDrag || !!dragY}><Cover artwork={old ? displayed.artwork : next.artwork} animate={false} full /></div>{/if}
  <div class="current" bind:this={currentElement} style:transform={old ? transformFor(0, coverEffect, direction) : `translate(${dragX}px, ${dragY}px) rotate(${dragX / 24}deg) scale(${scale}, ${scale - Math.min(.05, Math.abs(dragY) / 3200)})`} style:filter={old && coverEffect === 'goo' ? `url(#${uid}-goo)` : undefined}>
    <div class="bounce" bind:this={bounceElement}>
      {#key displayed.id}<Cover artwork={displayed.artwork} animate={false} full />{/key}
      {#if !old && !leaving && liveCover}{#await liveCover then { default: LiveCover }}<LiveCover />{/await}{/if}
    </div>
  </div>
  {#if activeSwipe && leaving}
    <div class="outgoing" bind:this={outgoingElement}><Cover artwork={activeSwipe.from.artwork} animate={false} full /></div>
  {:else if old && coverEffect !== 'none'}
    <div class="outgoing" bind:this={outgoingElement} style:z-index={coverEffect === 'goo' ? 0 : 2}><Cover artwork={old.artwork} animate={false} full /></div>
  {/if}
  <MixCover full />
  {#key burst?.id}{#if burst}
    <div class="like-burst" class:liked={burst.liked} bind:this={burstElement} data-testid="cover-like-burst" data-liked={burst.liked} aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />{#if burst.liked}<g class="rays">{#each Array(8) as _, i}<path d="M12 -1v-3" style:transform={`rotate(${i * 45 + 22.5}deg)`} />{/each}</g>{/if}</svg>
    </div>
  {/if}{/key}
  {#if coverEffect === 'goo'}<svg class="filter" aria-hidden="true"><defs><filter id={`${uid}-goo`}><feGaussianBlur in="SourceGraphic" stdDeviation="3" result="blur" /><feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 18 -7" result="goo" /><feComposite in="SourceGraphic" in2="goo" operator="atop" /></filter></defs></svg>{/if}
</div>
{/if}
<style>
  /* The cover fits the free space of the player in both directions (container: .art-space). */
  .art-stack { position: relative; width: min(58vw, 250px, calc(100cqh - var(--space-3))); aspect-ratio: 1; max-height: 100%; border-radius: var(--radius-l); isolation: isolate; touch-action: none; will-change: transform; }
  .current, .outgoing, .stack-back { position: absolute; inset: 0; border-radius: inherit; box-shadow: var(--shadow-nav); }
  .current { z-index: 1; will-change: transform, opacity; overflow: hidden; }
  .outgoing { z-index: 2; will-change: transform, opacity; pointer-events: none; }
  .stack-back { transform: translateY(-12px) scale(.92); opacity: var(--opacity-muted); }
  .stack-back.away { visibility: hidden; }
  .bounce { position: absolute; inset: 0; border-radius: inherit; overflow: hidden; }
  .like-burst { position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; pointer-events: none; opacity: 0; }
  .like-burst svg { width: 38%; height: 38%; overflow: visible; fill: none; stroke: var(--color-text); stroke-width: 1.6; stroke-linejoin: round; filter: drop-shadow(0 var(--space-1) var(--space-3) color-mix(in srgb, var(--color-bg) 75%, transparent)); }
  .like-burst.liked svg { fill: var(--color-accent); stroke: var(--color-on-accent); stroke-width: 1.2; }
  .rays path { stroke: var(--color-accent); stroke-width: 1.6; stroke-linecap: round; transform-origin: 12px 12px; animation: rays var(--motion-general-duration) var(--motion-general-easing) both; }
  @keyframes rays { from { opacity: 1; translate: 0 2px; } to { opacity: 0; translate: 0 -2px; } }
  @media (prefers-reduced-motion: reduce) { .rays { display: none; } }
  .filter { position: absolute; width: 0; height: 0; pointer-events: none; }
</style>
