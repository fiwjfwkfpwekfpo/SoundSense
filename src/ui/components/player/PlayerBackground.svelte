<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { easingToCss } from '../../appearance/motion/runtime';
  import { colorVariables } from '../../appearance/loader';
  import type { Artwork } from '../../../core/types';
  import Backdrop from './Backdrop.svelte';
  const ui = useModel();
  let outgoing = $state<{ artwork: Artwork; style: string; background: string }>();
  let oldLayer = $state<HTMLDivElement>();
  let transition = $derived(ui.player?.transition);
  // A change that was over before the player opened is not shown again.
  const over = untrack(() => !ui.player?.crossfade);
  let lastTransitionId = untrack(() => over && ui.player?.transition?.id || -1), lastPaletteId = untrack(() => over && ui.colorTransition?.id || -1), activeTransitionId = -1, generation = 0;
  let animation: Animation | undefined, disposed = false;
  onDestroy(() => { disposed = true; generation++; animation?.cancel(); });
  $effect(() => {
    const change = transition, palette = ui.colorTransition;
    const changedTrack = !!change && change.id !== lastTransitionId;
    const changedPalette = !!palette && palette.id !== lastPaletteId;
    lastTransitionId = change?.id ?? -1;
    lastPaletteId = palette?.id ?? -1;
    // A late artwork decode can refine the incoming palette during a 3-second
    // crossfade. Keep the original old pixels and their running fade intact.
    if ((!changedTrack && !changedPalette) || (!changedTrack && change?.id === activeTransitionId)) return;
    const run = ++generation; animation?.cancel(); animation = undefined; activeTransitionId = -1;
    const from = untrack(() => changedTrack && change ? ui.api.library.getTrack(change.from) : palette ? ui.track : undefined);
    const group = untrack(() => ui.appearance.groups.general);
    const duration = Math.min(group.duration, changedTrack ? group.duration : palette?.duration ?? 0);
    if (!from || !duration) { outgoing = undefined; return; }
    const previousColors = palette && (!changedTrack || palette.transitionId === change?.id) ? palette.from : untrack(() => ui.appearance.colors);
    outgoing = { artwork: from.artwork, background: previousColors.palette.mainBg, style: Object.entries(colorVariables(previousColors)).map(([key, value]) => `${key}:${value}`).join(';') };
    activeTransitionId = changedTrack ? change!.id : -1;
    void tick().then(() => {
      if (disposed || run !== generation || !oldLayer) return;
      const fade = oldLayer.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: easingToCss(group.easing, group), fill: 'forwards' }); animation = fade;
      void fade.finished.then(async () => { if (!disposed && run === generation) { outgoing = undefined; activeTransitionId = -1; await tick(); if (!disposed && run === generation) { fade.cancel(); animation = undefined; } } }).catch(() => {});
    });
  });
</script>
<div class="background" aria-hidden="true">
  <div class="layer">{#if ui.track}<Backdrop artwork={ui.track.artwork} background={ui.appearance.colors.palette.mainBg} keep />{/if}</div>
  {#if outgoing}<div class="layer outgoing color-snapshot" bind:this={oldLayer} style={outgoing.style}><Backdrop artwork={outgoing.artwork} background={outgoing.background} /></div>{/if}
</div>
<style>
  .background, .layer { position: absolute; inset: 0; pointer-events: none; }
  .layer { background: var(--color-bg); contain: paint; }
  /* Both layers stay on the compositor: adding one for a fade would repaint everything above it. */
  .layer { will-change: opacity; }
</style>
