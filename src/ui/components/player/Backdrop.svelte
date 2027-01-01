<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import { channels, toHex } from '../../appearance/contrast';
  import type { Artwork } from '../../../core/types';
  import Cover from '../library/Cover.svelte';
  let { artwork, background }: { artwork: Artwork; background: string } = $props();
  const ui = useModel();
  /**
   * A phone stalls while it repaints a full-screen picture on every track. The cover is far
   * smaller than the screen anyway, so the whole backdrop is drawn small and stretched.
   */
  const small = document.documentElement.dataset.runtime === 'native', SCALE = .6;
  /** Same stops as --gradient-player: place, share of the background colour. */
  const VEIL = [[.03, 1], [.32, .38], [.46, .08], [.7, .85], [.88, 1]] as const;
  let picture = $state.raw<HTMLImageElement>();
  let canvas = $state<HTMLCanvasElement>();
  let innerWidth = $state(0), innerHeight = $state(0);
  $effect(() => {
    if (!picture || !canvas || !innerWidth || !innerHeight) return;
    const width = canvas.width = Math.round(innerWidth * SCALE), height = canvas.height = Math.round(innerHeight * SCALE);
    const context = canvas.getContext('2d', { alpha: false }); if (!context) return;
    context.fillStyle = background; context.fillRect(0, 0, width, height);
    const fit = Math.max(width / picture.naturalWidth, height / picture.naturalHeight), w = picture.naturalWidth * fit, h = picture.naturalHeight * fit;
    context.globalAlpha = ui.appearance.style.tokens.opacityArt;
    context.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
    const veil = context.createLinearGradient(0, 0, 0, height);
    const [red, green, blue] = channels(background);
    for (const [at, share] of VEIL) veil.addColorStop(at, toHex([red, green, blue, share]));
    context.globalAlpha = 1; context.fillStyle = veil; context.fillRect(0, 0, width, height);
  });
</script>
<svelte:window bind:innerWidth bind:innerHeight />
<div class="backdrop" class:drawn={!!picture}><Cover {artwork} animate={false} onpicture={small ? shown => picture = shown : undefined} /></div>
{#if picture}<canvas bind:this={canvas}></canvas>{:else}<div class="veil"></div>{/if}
<style>
  .backdrop, .veil, canvas { position: absolute; inset: 0; pointer-events: none; }
  .backdrop { opacity: var(--opacity-art); }
  .backdrop :global(svg) { transform: scale(1.2); }
  .drawn { display: none; }
  .veil { background: var(--gradient-player); }
  canvas { width: 100%; height: 100%; }
</style>
