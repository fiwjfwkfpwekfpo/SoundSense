<script lang="ts" module>
  /** The last backdrop outlives the player: opening it again on the same track draws nothing. */
  let kept: { canvas: HTMLCanvasElement; look: unknown[] } | undefined;
  // Read once and on resizes: asking for it while the player mounts forces a layout.
  let size = $state.raw({ width: innerWidth, height: innerHeight });
  addEventListener('resize', () => { size = { width: innerWidth, height: innerHeight }; });
</script>
<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import { channels, toHex } from '../../appearance/contrast';
  import type { Artwork } from '../../../core/types';
  import Cover from '../library/Cover.svelte';
  let { artwork, background, keep = false }: { artwork: Artwork; background: string; keep?: boolean } = $props();
  const ui = useModel();
  /**
   * A phone stalls while it repaints a full-screen picture on every track. The cover is far
   * smaller than the screen anyway, so the whole backdrop is drawn small and stretched.
   */
  const small = document.documentElement.dataset.runtime === 'native', SCALE = .6;
  /** Same stops as --gradient-player: place, share of the background colour. */
  const VEIL = [[.03, 1], [.32, .38], [.46, .08], [.7, .85], [.88, 1]] as const;
  let picture = $state.raw<HTMLImageElement>();
  let host = $state<HTMLDivElement>();
  $effect(() => {
    if (!picture || !host || !size.width || !size.height) return;
    const width = Math.round(size.width * SCALE), height = Math.round(size.height * SCALE), opacity = ui.appearance.style.tokens.opacityArt;
    const look = [picture, background, width, height, opacity], canvas = keep && kept ? kept.canvas : document.createElement('canvas');
    if (canvas.parentNode !== host) host.replaceChildren(canvas);
    if (keep && kept && look.every((value, index) => value === kept!.look[index])) return;
    if (keep) kept = { canvas, look };
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false }); if (!context) return;
    context.fillStyle = background; context.fillRect(0, 0, width, height);
    const fit = Math.max(width / picture.naturalWidth, height / picture.naturalHeight), w = picture.naturalWidth * fit, h = picture.naturalHeight * fit;
    context.globalAlpha = opacity;
    context.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
    const veil = context.createLinearGradient(0, 0, 0, height);
    const [red, green, blue] = channels(background);
    for (const [at, share] of VEIL) veil.addColorStop(at, toHex([red, green, blue, share]));
    context.globalAlpha = 1; context.fillStyle = veil; context.fillRect(0, 0, width, height);
  });
</script>
<div class="backdrop" class:drawn={!!picture}><Cover {artwork} animate={false} onpicture={small ? shown => picture = shown : undefined} /></div>
{#if picture}<div class="picture" bind:this={host}></div>{:else}<div class="veil"></div>{/if}
<style>
  .backdrop, .veil, .picture { position: absolute; inset: 0; pointer-events: none; }
  .backdrop { opacity: var(--opacity-art); }
  .backdrop :global(svg) { transform: scale(1.2); }
  .drawn { display: none; }
  .veil { background: var(--gradient-player); }
  .picture :global(canvas) { display: block; width: 100%; height: 100%; }
</style>
