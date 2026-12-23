<script lang="ts">
  import { onDestroy } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { visibility } from '../../state/visibility.svelte';
  import { debugHooks } from '../../../core/diagnostics/debug-hooks';
  /**
   * Beat visuals of the player: a glow that pulses with the bass and sparks that fly off
   * the cover on strong beats. Both read the track's bass energy (device analysis, 20
   * frames per second) at the audio clock. Only transform/opacity of one element and a
   * small canvas change per frame; nothing runs while paused, hidden, switched off
   * or without an analysis to follow.
   */
  const ui = useModel();
  const FPS = 20;
  let glow = $state<HTMLDivElement>(), canvas = $state<HTMLCanvasElement>(), root: HTMLDivElement;
  let pulse = $derived(ui.settings.values.beatPulse === true);
  let sparks = $derived(ui.settings.values.beatParticles === true);
  let trackId = $derived(ui.track?.id), playing = $derived(ui.clock.playing);
  let rhythm: Uint8Array | undefined, rhythmTrack = '';
  $effect(() => {
    const id = trackId; rhythm = undefined; rhythmTrack = id ?? '';
    if (!id || !(pulse || sparks) || !ui.api.library.getRhythm) return;
    const controller = new AbortController();
    void ui.api.library.getRhythm(id, controller.signal).then(value => { if (!controller.signal.aborted && rhythmTrack === id) { rhythm = value; start(); } }).catch(() => {});
    return () => controller.abort();
  });

  let particles: ReturnType<typeof import('./beat-particles').createBeatParticles> | undefined;
  let frame = 0, last = 0, level = 0;
  $effect(() => {
    const element = canvas;
    if (!sparks || !element || !root) return;
    let cancelled = false;
    void import('./beat-particles').then(({ createBeatParticles }) => {
      if (!cancelled) particles = createBeatParticles(root, element);
    }).catch(() => {});
    return () => { cancelled = true; particles = undefined; };
  });
  const energy = (seconds: number) => {
    const data = rhythm; if (!data?.length) return 0;
    const at = Math.max(0, seconds * FPS), index = Math.floor(at), fraction = at - index;
    const a = data[Math.min(data.length - 1, index)]!, b = data[Math.min(data.length - 1, index + 1)]!;
    return (a + (b - a) * fraction) / 255;
  };
  /**
   * Bass level of the preceding second, read straight from the analysis. A running average
   * started at zero (every track start fired a burst of sparks) and kept the previous
   * track's or position's level after a skip or seek.
   */
  const recent = (seconds: number) => {
    const data = rhythm; if (!data?.length) return 0;
    const end = Math.min(data.length, Math.max(0, Math.floor(seconds * FPS))), start = Math.max(0, end - FPS);
    if (end - start < 4) return 1;
    let sum = 0; for (let i = start; i < end; i++) sum += data[i]!;
    return sum / (end - start) / 255;
  };
  function tick(now: number) {
    frame = 0;
    const dt = last ? Math.min(.05, (now - last) / 1000) : 0; last = now;
    const clock = ui.api.player.livePosition?.() ?? { position: ui.position, rate: 1, playing: ui.clock.playing };
    let value = 0, average = 0, kick = 0, beat = false;
    if (clock.playing && rhythm) {
      value = energy(clock.position + .03); average = recent(clock.position + .03);
      // Beat = bass clearly above the last second's level; the glow jumps up and decays in ~0.2 s.
      kick = Math.max(0, value - average * 1.12 - .03);
      if (pulse) level = Math.max(level * Math.exp(-dt / .18), Math.min(1, kick * 3.2));
      beat = particles?.kick(now, kick) ?? false;
    } else level *= Math.exp(-dt / .25);
    debugHooks.beat?.({ position: clock.position, value, average, kick, level, beat, dt, rhythm: rhythm?.length ?? 0, pulse, sparks, particles: particles?.count ?? 0 });
    if (glow && pulse) {
      glow.style.opacity = (level * .85).toFixed(3);
      glow.style.transform = `scale(${(1 + level * .1).toFixed(4)})`;
    } else level = 0;
    particles?.draw(dt);
    if (clock.playing && (rhythm || debugHooks.beat) || particles?.count || level > .01) frame = requestAnimationFrame(tick); else last = 0;
  }
  const start = () => { if (!frame && (pulse || sparks) && !visibility.hidden) frame = requestAnimationFrame(tick); };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; last = 0; };
  $effect(() => { void ui.appearance; particles?.refreshColor(); });
  $effect(() => { void playing; void pulse; void sparks; void trackId; if (visibility.hidden) stop(); else start(); });
  onDestroy(stop);
</script>
<div class="beat" bind:this={root} aria-hidden="true">
  {#if pulse}<div class="glow" bind:this={glow}></div>{/if}
  {#if sparks}<canvas bind:this={canvas}></canvas>{/if}
</div>
<style>
  .beat { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
  .glow { position: absolute; left: -20%; right: -20%; top: 8%; height: 70%; opacity: 0; background: radial-gradient(closest-side, color-mix(in srgb, var(--color-accent) 55%, transparent), transparent); will-change: transform, opacity; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
</style>
