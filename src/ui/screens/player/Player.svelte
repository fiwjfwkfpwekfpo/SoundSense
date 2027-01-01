<script lang="ts">
  import { mixStatus } from '../../state/mix';
  import { onDestroy } from 'svelte';
  import { createSpring } from '../../appearance/motion/spring';
  import { gestureSpring, pointerSpeed } from '../../appearance/motion/drag';
  import { playedSamples } from '../../../core/audio/cuts';
  import PlayerButton from '../../components/player/PlayerButton.svelte';
  import IconButton from '../../components/common/IconButton.svelte';
  import LyricsScreen from './Lyrics.svelte';
  import { layout } from '../../state/layout.svelte';
  import { useModel } from '../../state/context.svelte';
  import { motionElement } from '../../appearance/loader';
  import { motionTransition, playerArtworkRelease } from '../../appearance/motion/runtime';
  import type { Waveform as WaveformData } from '../../../core/types';
  import TrackArtwork from '../../components/library/TrackArtwork.svelte';
  import PlayerBackground from '../../components/player/PlayerBackground.svelte';
  import Waveform from '../../components/player/Waveform.svelte';
  import WaveformZoom from '../../components/player/WaveformZoom.svelte';
  import ProgressBar from '../../components/player/ProgressBar.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  import type { IconName } from '../../icons/Icon.svelte';
  import Icon from '../../icons/Icon.svelte';
  import VolumeControl from '../../components/player/VolumeControl.svelte';
  import { isDesktop } from '../../../platform/system/desktop';
  const ui = useModel();
  let mix = $derived(mixStatus(ui));
  let beatEnabled = $derived(!!ui.appearance.groups.general.duration && (ui.settings.values.beatPulse || ui.settings.values.beatParticles));
  let beatVisuals = $derived(beatEnabled ? import('../../components/player/BeatVisuals.svelte') : undefined);
  let offlineEntry = $derived(ui.offlineState?.entries.find(entry => entry.id === ui.track?.id && entry.state === 'complete'));
  let activeProvider = $derived(offlineEntry ? offlineEntry.provider : ui.track && ui.streams[ui.track.id]);
  let currentId = $derived(ui.track?.id);
  let waveform = $state.raw<WaveformData | null>(null);
  let waveformId = $state('');
  const waveforms = new Map<string, WaveformData>();
  let nextId = $derived(ui.player?.queue[(ui.player?.currentIndex ?? -1) + 1]?.trackId);
  $effect(() => { const id = nextId; if (!id || !ui.settings.values.waveform) return; const controller = new AbortController(); void ui.api.library.getWaveform(id, controller.signal).then(value => { if (value && !controller.signal.aborted) { waveforms.set(id, value); if (waveforms.size > 4) waveforms.delete(waveforms.keys().next().value!); } }).catch(() => {}); return () => controller.abort(); });
  $effect(() => {
    const controller = new AbortController(); if (!ui.settings.values.waveform) waveform = null;
    const id = currentId;
    if (id && waveforms.has(id)) { waveform = waveforms.get(id)!; waveformId = id; }
    const accept = (value: WaveformData | null) => { if (!controller.signal.aborted) { waveform = value; waveformId = id ?? ''; if (id && value) waveforms.set(id, value); } };
    const unsubscribe = id && ui.settings.values.waveform ? ui.api.library.subscribeWaveform?.(id, accept) : undefined;
    if (currentId && ui.settings.values.waveform) void ui.api.library.getWaveform(currentId, controller.signal)
      .then(accept).catch(() => {});
    return () => { controller.abort(); unsubscribe?.(); };
  });
  // Speed, pitch, effects: highlight the button when the current track sounds different from normal.
  let soundChanged = $derived.by(() => { const state = ui.audioState, id = ui.track?.id; if (!state) return false; const values = (id && state.tracks[id]) || state.global; return Math.abs(values.speed - 1) > .001 || Math.abs(values.pitch) > .001; });
  let trimmed = $derived(ui.track ? ui.trimmed(ui.track) : '');
  let length = $derived(ui.track ? ui.length(ui.track) : 0);
  let samples = $derived(playedSamples(waveform?.samples ?? [], ui.cuts(waveformId), ui.api.library.getTrack(waveformId)?.duration ?? 0));
  /** A title that does not fit is shown whole after a click or a tap; with a mouse it is also in the tooltip. */
  let clipped = $state(false), expanded = $state(false);
  const hover = isDesktop() || matchMedia('(hover: hover)').matches;
  $effect.pre(() => { void currentId; expanded = false; });
  function watchTitle(node: HTMLElement) {
    const measure = () => { if (!expanded) clipped = node.scrollHeight > node.clientHeight + 1; };
    const observer = new ResizeObserver(measure); observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }
  const toggleTitle = () => { if (clipped) expanded = !expanded; };
  const seek = (fraction: number) => ui.seek(fraction * length);
  /*
   * Gestures on the player: left/right switches tracks (the cover follows the finger),
   * down collapses the player from the dragged cover,
   * up opens the lyrics, a double tap on the cover toggles the like.
   */
  let playerElement: HTMLElement;
  let artworkView = $state<TrackArtwork>();
  let dragX = $state(0), dragY = $state(0);
  const x = createSpring(0, value => dragX = value);
  const y = createSpring(0, value => dragY = value);
  let gesture: { id: number; x: number; y: number; offsetX: number; offsetY: number; vx: ReturnType<typeof pointerSpeed>; vy: ReturnType<typeof pointerSpeed>; axis?: 'x' | 'y'; onCover: boolean; onTitle: boolean } | undefined;
  let lastTap: { time: number; x: number; y: number } | undefined;
  let split = $derived(layout.split);
  /** The track changes right after the covers have started to move: that work must not hold their first frames. */
  let skip: (() => void) | undefined;
  function commitSkip() { const run = skip; skip = undefined; run?.(); }
  function down(event: PointerEvent) {
    commitSkip();
    if (!ui.track || !event.isPrimary || event.button !== 0 || (event.target as Element).closest('button, canvas, input, [role="slider"], .lyrics-pane')) return;
    if (event.pointerType === 'mouse') event.preventDefault();
    const held = artworkView?.grabSwipe();
    if (held !== undefined) x.set(held);
    x.stop(); y.stop();
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, offsetX: x.value, offsetY: y.value,
      vx: pointerSpeed(event.clientX, event.timeStamp), vy: pointerSpeed(event.clientY, event.timeStamp), onCover: !!(event.target as Element).closest('[data-testid="track-artwork"]'), onTitle: !!(event.target as Element).closest('h1') };
    playerElement.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent) {
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    const vx = gesture.vx.move(event.clientX, event.timeStamp), vy = gesture.vy.move(event.clientY, event.timeStamp);
    gesture.axis ??= Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3 ? 'x' : Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) ? 'y' : undefined;
    if (gesture.axis === 'x') x.set(gesture.offsetX + Math.max(-220, Math.min(220, dx)), vx);
    else if (gesture.axis === 'y') y.set(Math.max(-160, Math.min(160, gesture.offsetY + dy * .8)), vy * .8);
  }
  function up(event: PointerEvent) {
    if (!gesture || event.pointerId !== gesture.id) return;
    const { axis, vx, vy, onCover, onTitle } = gesture;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    const horizontal = vx.release(event.timeStamp), vertical = vy.release(event.timeStamp);
    const released = event.type === 'pointerup';
    gesture = undefined;
    if (released && !axis && onTitle && Math.hypot(dx, dy) < 12) toggleTitle();
    // A double tap on the cover likes the track or removes the like.
    if (released && !axis && onCover && Math.hypot(dx, dy) < 12) {
      const previous = lastTap;
      lastTap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
      if (previous && ui.track && event.timeStamp - previous.time < 320 && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 40) {
        lastTap = undefined;
        artworkView?.likeBurst(!ui.track.liked);
        ui.like(ui.track);
      }
    } else lastTap = undefined;
    if (released && axis === 'y' && (dy > 120 || dy > 40 && vertical > 700)) {
      playerArtworkRelease(playerElement);
      ui.nav.collapse();
      return;
    }
    const config = gestureSpring(ui.appearance.elements.cover ?? ui.appearance.groups.cover);
    y.to(0, config, axis === 'y' ? vertical * .8 : 0);
    if (released && axis === 'x' && Math.abs(dx) >= 64) {
      const direction = dx < 0 ? 1 : -1;
      const adjacent = ui.api.player.adjacentTrackId(direction);
      const target = adjacent && ui.api.library.getTrack(adjacent);
      const swapping = target && target.id !== ui.track?.id && artworkView?.releaseSwipe(target, direction, x.value, horizontal);
      skip = () => { if (direction === 1) ui.api.player.next(); else ui.api.player.previous(false); };
      if (swapping) { x.set(0); requestAnimationFrame(() => setTimeout(commitSkip)); return; }
      commitSkip();
    }
    x.to(0, config, axis === 'x' ? horizontal : 0);
    if (released && axis === 'y' && !split && (dy < -70 || dy < -30 && vertical < -600)) ui.nav.open('lyrics');
  }
  onDestroy(() => { commitSkip(); x.stop(); y.stop(); });
</script>
<section bind:this={playerElement} class="player" use:motionElement={{id:'player', parameters:ui.appearance.elements.player}} data-motion-group="player" transition:motionTransition|global={{ group: 'player' }} aria-label={ui.t('player.title')} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} data-testid="player" data-crossfade={ui.clock.crossfade ? ui.clock.crossfade.progress.toFixed(3) : undefined}>
  {#if ui.track && ui.player}
    <PlayerBackground />
    {#if beatVisuals}{#await beatVisuals then { default: BeatVisuals }}<BeatVisuals />{/await}{/if}
    <div class="dim" class:two={split}></div>
    <div class="split" class:two={split}>
    <div class="player-content">
      <header class="toolbar"><IconButton icon="chevron-down" size="l" label={ui.t('player.collapse')} onclick={() => ui.nav.collapse()} /><div class="toolbar-actions">{#if isDesktop() && ui.api.audioSettings}<VolumeControl below size="m" />{/if}{#if ui.api.capabilities?.soundProcessing !== false}<IconButton icon="sliders" class={['sound-button', { active: soundChanged }]} label={ui.t('player.sound')} hint onclick={() => ui.nav.sheet({ kind: 'sound' })} />{/if}<IconButton icon="more" label={ui.t('player.menu')} onclick={() => ui.nav.sheet({ kind: 'playerMenu' })} /></div></header>
      <div class="metadata"><div class="track-info">{#key ui.track.id}<div class="title-motion" class:expanded use:motionElement={{ id: 'title', parameters: ui.appearance.elements.title }} data-motion-group="title" transition:motionTransition={{ group: 'title' }}><div data-motion-content><h1 class:clipped aria-label={ui.track.title} title={clipped && !expanded && hover ? ui.track.title : undefined}><!-- svelte-ignore a11y_no_noninteractive_tabindex --><span use:watchTitle data-title-text data-title={ui.track.title} role={clipped ? 'button' : undefined} tabindex={clipped ? 0 : undefined} aria-expanded={clipped ? expanded : undefined} onkeydown={event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopPropagation(); toggleTitle(); } }}>{ui.track.title}</span>{#if ui.track.explicit}<span class="explicit" aria-label={ui.t('track.explicit')}>E</span>{/if}</h1><button class="artist" onclick={() => ui.track && ui.nav.go({ name: 'artist', id: ui.track.artist.id })}>{ui.track.artist.name}</button></div></div>{/key}<p class="stream-source" data-testid="stream-source">
        {#if trimmed}<Icon name="scissors" size="s" /><span class="trimmed" data-testid="trimmed">{trimmed}</span><span class="dot"></span>{/if}
        {#if ui.track.sources.some(source => source.kind === 'local') && (!activeProvider || activeProvider === 'local')}
          <Icon name="download" size="s" /><span>{ui.t('player.playingLocal')}</span>
        {:else}
          {#if offlineEntry || ui.track.downloaded}<Icon name="download" size="s" /><span>{ui.t('player.playingOffline')}</span>{/if}
          {#if activeProvider}<span class="dot"></span><span>{ui.t('player.playingFrom', { source: ui.t(ui.api.extensions.sources.get(activeProvider)?.titleKey ?? `source.${activeProvider}`) })}</span>{/if}
        {/if}
        {#if ui.player?.queue[ui.player.currentIndex]?.fresh}<span class="dot"></span><span data-testid="fresh">{ui.t('queue.fresh')}</span>{/if}
        {#if mix}<span class="dot"></span><span class:mixing={mix.mixing} data-testid="mix-status">{mix.text}</span>{/if}
      </p></div><div class="side-actions">{#each ui.contributions('playerButtons').filter(item => item.location === 'side' && !(split && item.command === 'lyrics')) as item}<PlayerButton surface command={item.command} icon={item.icon as IconName} label={ui.t(item.titleKey)} />{/each}</div></div>
      <div class="art-space"><TrackArtwork bind:this={artworkView} {dragX} {dragY} /></div>
      <div class="playback">{#if !ui.settings.values.waveform || !waveform?.samples.length || waveform.status === 'deferred'}<ProgressBar position={ui.position} duration={length} onseek={seek} />
        {:else if ui.settings.values.waveformZoom !== false}<WaveformZoom {samples} building={waveform?.status === 'building'} fixed={ui.settings.values.waveformFixed !== false} waveKey={waveformId} position={ui.position} duration={length} onseek={seek} />
        {:else}<Waveform {samples} building={waveform?.status === 'building'} waveKey={waveformId} position={ui.position / (length || 1)} duration={length} onseek={seek} />{/if}
        <div class="controls">{#each ui.contributions('playerButtons').filter(item => item.location === 'transport') as item}<PlayerButton command={item.command} icon={item.icon as IconName} label={ui.t(item.titleKey)} accent={item.command === 'toggle'} size={['shuffle', 'repeat'].includes(item.command) ? 'm' : 'l'} />{/each}</div>
        <button class="queue-link" onclick={() => ui.nav.open('queue')}><Icon name="queue" size="s" /><span>{ui.t('queue.title')}</span><span class="queue-number">{Math.max(0, ui.player.queue.length - ui.player.currentIndex - 1)}</span></button>
      </div>
    </div>
    {#if split}<div class="lyrics-pane"><LyricsScreen embedded /></div>{/if}
    </div>
  {:else}<IconButton icon="chevron-down" label={ui.t('nav.back')} onclick={() => ui.nav.back()} /><EmptyState title={ui.t('player.noTrack')} description={ui.t('player.noTrackSub')} />{/if}
</section>
<style>
  .player { position: absolute; inset: 0; overflow: hidden; background: var(--color-bg); z-index: var(--z-player); touch-action: none; }
  .split { position: relative; height: 100%; }
  /* Two columns: the cover leads, the title sits between it and the waveform, the lyrics are on the right. */
  .split.two { --cover-column: clamp(340px, min(40vw, 50vh), 640px); display: grid; grid-template: minmax(0, 1fr) / var(--cover-column) minmax(0, 1fr); gap: var(--space-8); max-width: 1500px; margin: 0 auto; padding: 0 var(--space-6); }
  /* Text beside the cover lies on the brightest part of the background. */
  .dim { display: none; position: absolute; inset: 0; background: color-mix(in srgb, var(--color-bg) 58%, transparent); pointer-events: none; }
  .dim.two { display: block; }
  .two .player-content { min-width: 0; padding-inline: 0; }
  .two .toolbar { margin-bottom: 0; }
  .two .art-space { order: 1; flex: 0 1 calc(var(--cover-column) + var(--space-3)); margin-top: auto; padding: var(--space-3) 0 0; }
  .two .art-space :global(.art-stack) { width: min(100cqw, 100cqh); }
  .two .metadata { order: 2; align-items: center; margin-top: var(--space-4); }
  .two .title-motion { height: calc(var(--title-size) * var(--line-height-tight) + var(--touch-size)); }
  .two h1, .two h1 [data-title-text] { -webkit-line-clamp: 1; line-clamp: 1; }
  .two .artist { margin-top: 0; }
  .track-info .title-motion.expanded { height: auto; }
  /* Smaller letters leave room for the cover. */
  .title-motion.expanded h1 { display: block; max-height: none; font-size: calc(var(--title-size) * .72); line-height: var(--line-height-heading, 1.25); }
  .title-motion.expanded [data-title-text] { display: inline; }
  h1.clipped { cursor: pointer; }
  .two .playback { order: 3; margin-top: var(--space-4); margin-bottom: auto; }
  .two .controls { margin-top: var(--space-5); }
  @media (max-height: 760px) { .two { --player-play-size: 60px; } .two .playback { margin-top: var(--space-2); } .two .controls { margin-top: var(--space-3); } .two .queue-link { margin-top: 0; } }
  .lyrics-pane { position: relative; height: 100%; min-width: 0; overflow: hidden; }
  .player-content { position: relative; display: flex; flex-direction: column; height: 100%; padding: calc(var(--space-4) + var(--inset-top)) calc(var(--space-6) + var(--inset-right)) calc(var(--space-4) + var(--inset-bottom)) calc(var(--space-6) + var(--inset-left)); }
  .toolbar { display: flex; align-items: center; justify-content: space-between; margin: 0 calc(-1 * var(--space-3)) var(--space-7); }
  .toolbar-actions { display: flex; align-items: center; gap: var(--space-1); }
  .toolbar-actions :global(.sound-button.active) { color: var(--color-accent); }
  .metadata { display: flex; gap: var(--space-4); justify-content: space-between; }
  /* Fixed height for two title lines and the artist: a long title must not shrink the cover. */
  .track-info { --title-size: calc(var(--font-size-3xl) * var(--font-scale)); position: relative; min-width: 0; flex: 1; padding-top: var(--space-1); }
  .title-motion { interpolate-size: allow-keywords; transition: height var(--motion-general-duration) var(--motion-general-easing); width: 100%; height: calc(2 * var(--title-size) * var(--line-height-tight) + var(--space-2) + var(--touch-size)); display: flex; flex-direction: column; justify-content: flex-end; }
  h1 { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; max-height: calc(2 * var(--title-size) * var(--line-height-tight)); font-size: var(--title-size); letter-spacing: var(--letter-spacing-tight); line-height: var(--line-height-tight); overflow-wrap: anywhere; }
  h1 [data-title-text] { display: -webkit-inline-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; max-width: 100%; }
  h1 .explicit { margin-left: var(--space-2); display: inline-flex; vertical-align: middle; height: var(--space-4); min-width: var(--space-4); transform: translateY(calc(-1 * var(--space-1))); }
  .artist { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: var(--space-2); min-height: var(--touch-size); font-size: calc(var(--font-size-l) * var(--font-scale)); color: var(--color-text-muted); text-align: start; }
  .stream-source { display: flex; align-items: center; white-space: nowrap; overflow: hidden; min-height: calc(var(--font-size-xs) * var(--font-scale) * var(--line-height-body)); gap: var(--space-2); margin-top: var(--space-1); color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .trimmed { color: var(--color-text); }
  .mixing { color: var(--color-accent); }
  .stream-source .dot { width: var(--space-2); height: var(--space-2); border-radius: var(--radius-full); background: var(--color-accent); }
  .side-actions { display: flex; flex-direction: column; gap: var(--space-3); }
  .side-actions :global(button) { background: var(--color-player-control-surface); border: var(--border-width) solid var(--color-player-control-border); }
  .side-actions :global(button[aria-pressed='true']) { color: var(--color-accent); border-color: var(--color-accent); background: color-mix(in srgb, var(--color-accent) 22%, var(--color-player-control-surface)); }
  .art-space { flex: 1 1 0; min-height: var(--space-8); container-type: size; display: flex; align-items: center; justify-content: center; padding: var(--space-4) 0 var(--space-5); }
  .playback { padding-bottom: var(--space-1); }
  .controls { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); width: 100%; max-width: 440px; margin: var(--space-7) auto 0; }
  /* A wide window: the buttons stay together in the middle instead of running to the edges. */
  .controls :global([aria-pressed]) { color: var(--color-text-muted); position: relative; }
  .controls :global([aria-pressed='true']) { color: var(--color-accent); }
  .controls :global([aria-pressed='true'])::after { position: absolute; bottom: calc(var(--space-1) / 2); left: 50%; transform: translateX(-50%); content: ''; width: var(--space-1); height: var(--space-1); background: var(--color-accent); border-radius: var(--radius-full); }
  .controls :global(.accent) { width: var(--player-play-size); height: var(--player-play-size); flex-shrink: 0; }
  .queue-link { display: flex; align-items: center; justify-content: center; gap: var(--space-2); min-height: var(--touch-size); margin: var(--space-4) auto 0; color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  .queue-number { border: var(--border-width) solid var(--color-border); border-radius: var(--radius-full); padding: 0 var(--space-2); }
  @media (max-height: 650px) { .toolbar { margin-bottom: var(--space-3); } .controls { margin-top: var(--space-3); } .queue-link { margin-top: var(--space-1); } .track-info { --title-size: calc(var(--font-size-2xl) * var(--font-scale)); } .title-motion { height: calc(2 * var(--title-size) * var(--line-height-tight) + var(--touch-size)); } .artist { margin-top: 0; } .art-space { padding: var(--space-2) 0; } }
  /* No room for a recognisable cover: leave the space empty rather than show a stamp. */
  @container (max-height: 72px) { .art-space :global(.art-stack) { visibility: hidden; } }
  /* Very short window: the cover gives way first, the controls always stay visible. */
  @media (max-height: 520px) { .art-space { min-height: 0; } .queue-link { display: none; } .stream-source { display: none; } }
  /* Short and wide (a tiled window, a phone on its side): the cover on the left, everything else beside it. */
  @media (max-height: 599px) and (min-width: 600px) {
    .dim { display: block; }
    .player-content { display: grid; grid-template: auto minmax(0, 1fr) auto / minmax(0, 2fr) minmax(0, 3fr); column-gap: var(--space-7); max-width: 1100px; margin: 0 auto; }
    .toolbar { grid-column: 1 / -1; margin-bottom: 0; }
    .art-space { grid-area: 2 / 1 / 4 / 2; padding: var(--space-2) 0; }
    .art-space :global(.art-stack) { width: min(100cqw, calc(100cqh - var(--space-5))); }
    .metadata { grid-area: 2 / 2; align-items: center; }
    .playback { grid-area: 3 / 2; }
    .controls { margin-top: var(--space-2); }
  }
</style>
