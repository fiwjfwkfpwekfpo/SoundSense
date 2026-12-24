<script lang="ts">
  import { untrack } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import Cover from './Cover.svelte';
  /** While two tracks are mixed, the next cover spreads over the playing one as a drop that every beat pushes. */
  let { full = false }: { full?: boolean } = $props();
  const ui = useModel();
  const POINTS = 72, reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let motion = $derived(ui.appearance.elements.cover ?? ui.appearance.groups.cover);
  let overlap = $derived(ui.player?.crossfade?.beats && motion.duration && motion.effect !== 'none' && !reduced.matches ? ui.player.crossfade : undefined);
  let from = $derived(overlap && ui.api.library.getTrack(overlap.from)), to = $derived(overlap && ui.api.library.getTrack(overlap.to));
  let pair = $derived(overlap ? `${overlap.from}|${overlap.to}` : ''), playing = $derived(!!ui.player?.playing);
  let drop = $state<HTMLDivElement>();
  const smooth = (x: number) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  /** Outline in percent of the cover, so one shape fits every size. */
  function outline(progress: number, beats: number) {
    const beat = progress * beats, push = Math.exp(-(beat % 1) * 3.2), radius = smooth(progress) * 80 + push * 2.6 * (1 - progress) * Math.min(1, progress * 12), wobble = Math.sin(Math.PI * Math.min(1, progress * .9 + .08));
    const points: string[] = [];
    for (let index = 0; index < POINTS; index++) {
      const angle = index / POINTS * Math.PI * 2, wave = 1 + (.13 * Math.sin(angle * 3 + beat * .7) + .08 * Math.sin(angle * 5 - beat) + .05 * Math.sin(angle * 8 + beat * 1.3)) * wobble;
      points.push(`${(50 + Math.cos(angle) * radius * wave).toFixed(2)}% ${(50 + Math.sin(angle) * radius * wave).toFixed(2)}%`);
    }
    return `polygon(${points.join(',')})`;
  }
  $effect(() => {
    const element = drop; if (!pair || !element || !playing) return;
    const { duration, beats, progress: begun } = untrack(() => ui.clock.crossfade ?? overlap!);
    let frame = 0, start = 0;
    const draw = (now: number) => {
      start ||= now - begun * duration * 1000;
      const progress = Math.min(1, (now - start) / (duration * 1000)), inner = element.firstElementChild as HTMLElement | null;
      element.style.clipPath = progress < 1 ? outline(progress, beats!) : 'none';
      if (inner) inner.style.transform = `scale(${1.18 - .18 * progress})`;
      if (progress < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  });
</script>
{#if from && to}
  <div class="mix" data-testid="mix-cover" aria-hidden="true">
    <div class="layer"><Cover artwork={from.artwork} animate={false} {full} /></div>
    <div class="layer drop" bind:this={drop}><div class="inner"><Cover artwork={to.artwork} animate={false} {full} /></div></div>
  </div>
{/if}
<style>
  .mix, .layer, .inner { position: absolute; inset: 0; border-radius: inherit; }
  .mix { z-index: 2; overflow: hidden; pointer-events: none; }
  .drop { clip-path: circle(0); will-change: clip-path; }
</style>
