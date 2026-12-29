<script lang="ts">
  import { onMount } from 'svelte';
  /** The last second of a countdown bursts into the sparks of the beat visuals. Plays once when it appears. */
  let { onend }: { onend: () => void } = $props();
  let root: HTMLSpanElement, canvas: HTMLCanvasElement;
  onMount(() => {
    let frame = 0, last = 0, gone = false;
    void import('./beat-particles').then(({ createBeatParticles }) => {
      if (gone) return;
      const particles = createBeatParticles(root, canvas); particles.burst(canvas.clientWidth / 2, canvas.clientHeight / 2);
      const draw = (now: number) => { particles.draw(last ? Math.min(.05, (now - last) / 1000) : 0); last = now; if (particles.count) frame = requestAnimationFrame(draw); else { particles.draw(0); onend(); } };
      frame = requestAnimationFrame(draw);
    }).catch(() => onend());
    return () => { gone = true; cancelAnimationFrame(frame); };
  });
</script>
<span class="burst" bind:this={root} data-testid="countdown-burst"><span class="digit">1</span><canvas bind:this={canvas}></canvas></span>
<style>
  .burst { position: absolute; inset: 0; pointer-events: none; }
  .digit { position: absolute; inset: 0; animation: pop .35s ease-out forwards; }
  canvas { position: absolute; left: 50%; top: 50%; width: min(520px, 100cqw); height: 420px; transform: translate(-50%, -50%); }
  @keyframes pop { to { opacity: 0; transform: scale(2.2); } }
</style>
