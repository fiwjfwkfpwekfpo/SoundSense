<script lang="ts">
  import { motionElement } from '../../appearance/loader';
  import { useModel } from '../../state/context.svelte';
  import { motionTransition, waveformProgress } from '../../appearance/motion/runtime';
  import PlayerButton from './PlayerButton.svelte';
  import IconButton from '../common/IconButton.svelte';
  import Cover from '../library/Cover.svelte';
  import CutMarks from './CutMarks.svelte';
  import MixCover from '../library/MixCover.svelte';
  import { mixStatus } from '../../state/mix';
  import VolumeControl from './VolumeControl.svelte';
  import { formatTime } from '../../../core/format';
  // Wide desktop window: the player as a bar under the content (like Yandex Music / Spotify).
  const ui = useModel();
  let mix = $derived(mixStatus(ui));
  let trimmed = $derived(ui.track ? ui.trimmed(ui.track) : '');
  // Seek by press-and-drag: the line follows the pointer, the actual seek happens on release.
  let preview = $state<number | null>(null), dragging = $state(false);
  let length = $derived(ui.track ? ui.length(ui.track) : 0);
  let shown = $derived(preview != null ? preview * length : ui.position);
  function point(event: PointerEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width)));
  }
  function down(event: PointerEvent) {
    if (!ui.track?.duration || event.button !== 0) return;
    event.preventDefault(); (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragging = true; preview = point(event);
  }
  function move(event: PointerEvent) { if (dragging) preview = point(event); }
  function up(event: PointerEvent) {
    if (!dragging) return;
    dragging = false; const value = point(event);
    if (length) ui.seek(value * length);
    requestAnimationFrame(() => { preview = null; });
  }
  function cancel() { dragging = false; preview = null; }
</script>
{#if ui.track && ui.player}
{#snippet timeline()}
  <div class="time"><span>{formatTime(shown)}</span>
    <div class="track" use:motionElement={{ id: 'waveform', parameters: ui.appearance.elements.waveform }} class:dragging role="slider" tabindex="0" aria-label={ui.t('player.seek')} aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(shown)}
      onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={cancel} onlostpointercapture={cancel}
      onkeydown={event => { if (event.key === 'ArrowRight') ui.seek(ui.position + 5); else if (event.key === 'ArrowLeft') ui.seek(Math.max(0, ui.position - 5)); }}>
      <span class="played" use:waveformProgress={{ position: shown / (length || 1), instant: dragging, steps: 400 }}><i></i></span><CutMarks />
      <span class="marker" style:transform={`translateX(${(shown / (length || 1)) * 100}%)`}><i class="knob"></i></span></div>
    <span>{formatTime(length)}</span></div>
{/snippet}
<div class="bar" role="group" aria-label={ui.t('player.title')} data-testid="player-bar">
  <!-- Narrow window: no room for the timeline in the middle, so it becomes the top row of the same card. -->
  <div class="strip">{@render timeline()}</div>
  <div class="row">
  <div class="now">
    <button class="art" aria-label={ui.t('player.open')} onclick={() => ui.nav.open('player')}>{#key ui.track.id}<span class="art-motion" use:motionElement={{ id: 'cover', parameters: ui.appearance.elements.cover }} in:motionTransition={{ group: 'cover' }}><Cover artwork={ui.track.artwork} animate={false} /></span>{/key}<MixCover /></button>
    <button class="text" onclick={() => ui.nav.open('player')}>{#key ui.track.id}<span class="title-motion" use:motionElement={{ id: 'title', parameters: ui.appearance.elements.title }} in:motionTransition={{ group: 'title' }}><span class="title-inner" data-motion-content><strong data-title-text data-title={ui.track.title}>{ui.track.title}</strong><small>{ui.player.resolving ? ui.t('player.loading') : ui.track.artist.name}{#if trimmed}<span class="mix">{trimmed}</span>{/if}{#if mix}<span class="mix" class:mixing={mix.mixing}>{mix.text}</span>{/if}</small></span></span>{/key}</button>
    <PlayerButton command="like" size="s" />
  </div>
  <div class="center">
    <div class="transport">
      <PlayerButton command="shuffle" size="s" />
      <PlayerButton command="previous" />
      <PlayerButton command="toggle" accent />
      <PlayerButton command="next" />
      <PlayerButton command="repeat" size="s" />
    </div>
    {@render timeline()}
  </div>
  <div class="side">
    <IconButton icon="lyrics" size="s" label={ui.t('lyrics.title')} hint onclick={() => ui.nav.open('lyrics')} />
    <IconButton icon="queue" size="s" label={ui.t('queue.title')} hint onclick={() => ui.nav.open('queue')} />
    {#if ui.api.audioSettings}<VolumeControl />{/if}
    {#if ui.api.capabilities?.soundProcessing !== false}<IconButton icon="sliders" size="s" label={ui.t('player.sound')} hint onclick={() => ui.nav.sheet({ kind: 'sound' })} />{/if}
  </div>
  </div>
</div>
{/if}
<style>
  .bar { display: grid; gap: var(--space-1); padding: var(--space-2) var(--space-4); border-radius: var(--radius-l); background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); box-shadow: var(--shadow-nav); backdrop-filter: blur(var(--blur-nav)); }
  .row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 1.2fr) minmax(0, 1fr); align-items: center; gap: var(--space-4); min-height: var(--mini-height); }
  .now { display: flex; align-items: center; gap: var(--space-3); min-width: 0; }
  .art { position: relative; width: calc(var(--mini-height) - var(--space-2)); height: calc(var(--mini-height) - var(--space-2)); flex-shrink: 0; border-radius: var(--radius-s, var(--radius-m)); overflow: hidden; }
  .text { display: grid; min-width: 0; text-align: start; }
  .mix::before { content: '·'; margin: 0 var(--space-1); }
  .mixing { color: var(--color-accent); }
  .art-motion { display: block; width: 100%; height: 100%; }
  .title-motion, .title-inner { display: grid; min-width: 0; }
  .text strong, .text small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .text small { color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  .center { display: grid; gap: var(--space-1); justify-items: center; min-width: 0; }
  .transport { display: flex; align-items: center; gap: var(--space-1); }
  .center { min-width: 0; }
  .bar :global(.icon-button:not(.accent, [aria-pressed='true'])) { color: var(--color-text-muted); }
  .bar :global(.icon-button:not(.accent, [aria-pressed='true']):hover) { color: var(--color-text); }
  .time { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: var(--space-3); width: 100%; font-size: calc(var(--font-size-xs) * var(--font-scale)); color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
  .track { position: relative; height: var(--space-4); display: flex; align-items: center; cursor: pointer; touch-action: none; user-select: none; }
  .track::before { content: ''; position: absolute; left: 0; right: 0; height: calc(var(--space-1) * .75); border-radius: var(--radius-full); background: var(--color-surface-3); }
  .played { position: absolute; left: 0; width: 100%; height: calc(var(--space-1) * .75); border-radius: var(--radius-full); overflow: hidden; transform-origin: left; }
  .played i { display: block; height: 100%; width: 100%; background: var(--color-text); transform-origin: left; }
  .track:hover .played i, .track.dragging .played i { background: var(--color-accent); }
  .marker { position: absolute; inset: 0; pointer-events: none; }
  .knob { position: absolute; top: 50%; width: var(--space-3); height: var(--space-3); margin-left: calc(var(--space-3) / -2); border-radius: var(--radius-full); background: var(--color-text); transform: translateY(-50%) scale(0); transition: transform var(--motion-general-duration) var(--motion-general-easing); pointer-events: none; }
  .track:hover .knob, .track.dragging .knob { transform: translateY(-50%) scale(1); }
  .side { display: flex; align-items: center; justify-content: flex-end; gap: var(--space-1); min-width: 0; }
  .side > * { flex-shrink: 0; }
  .strip { display: none; }
  @media (max-width: 1000px) { .row { grid-template-columns: minmax(0, 1fr) auto auto; } .center > .time { display: none; } .strip { display: block; } .row { gap: var(--space-2); } .center :global(.icon-button:not(.accent)), .side :global(.icon-button) { min-width: 0; width: calc(var(--touch-size) - var(--space-3)); } }
</style>
