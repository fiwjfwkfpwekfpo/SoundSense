<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { landing, normalizeCuts, playedLength } from '../../../core/audio/cuts';
  import type { Cuts } from '../../../core/audio/cuts';
  import { formatTime } from '../../../core/format';
  import type { Track, Waveform } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import Button from '../common/Button.svelte';
  import IconButton from '../common/IconButton.svelte';
  /** Cuts the ends or a part out of the playing track. Nothing is kept until it is saved; the player repeats the track with the draft. */
  let { track }: { track: Track } = $props();
  const ui = useModel();
  interface Edit { start: number; end: number; cuts: Cuts; /** `cut`: an existing cut that is being changed. */ part?: { from: number; to: number; cut: boolean } }
  type Handle = 'start' | 'end' | 'from' | 'to';
  const SHORTEST = .2, LEAST = 1, LEAD = 2.5, STEP = .1;
  const duration = untrack(() => track.duration), id = untrack(() => track.id);
  const whole = (): Edit => ({ start: 0, end: duration, cuts: [] });
  function open(cuts: Cuts): Edit {
    const start = cuts[0]?.[0] === 0 ? cuts[0][1] : 0, last = cuts.at(-1), end = last && last[1] >= duration - .05 ? last[0] : duration;
    return { start, end, cuts: cuts.filter(cut => cut[0] > 0 && cut[1] < duration - .05) };
  }
  let edit = $state.raw<Edit>(open(ui.cuts(id)));
  let past = $state.raw<readonly Edit[]>([]);
  const cutsOf = (value: Edit) => normalizeCuts([[0, value.start], ...value.cuts, ...(value.part?.cut ? [[value.part.from, value.part.to]] : []), [value.end, duration]], duration);
  const left = (value: Edit) => { const removed = [[0, value.start], ...value.cuts, [value.end, duration], ...(value.part?.cut ? [[value.part.from, value.part.to]] : [])].sort((a, b) => a[0]! - b[0]!); let at = 0, sum = 0; for (const [from, to] of removed) { sum += Math.max(0, from! - at); at = Math.max(at, to!); } return sum + Math.max(0, duration - at); };
  let removed = $derived(cutsOf(edit)), length = $derived(playedLength(removed, duration)), part = $derived(edit.part);
  const precise = (seconds: number) => { const tenths = Math.round(seconds * 10); return `${formatTime(tenths / 10)}.${tenths % 10}`; };

  /** Playback stops here when only a piece is played. */
  let until: number | undefined;
  function preview() { ui.api.player.previewCuts?.(cutsOf(edit)); }
  function commit(next: Edit, before: Edit = edit) {
    if (left(next) < LEAST) { edit = before; ui.notify('trim.nothingLeft'); return; }
    past = [...past.slice(-49), before]; edit = next; preview();
  }
  function undo() { const last = past.at(-1); if (!last) return; past = past.slice(0, -1); edit = last; preview(); }
  /** Puts an opened cut back among the others and drops a selection. */
  const settled = (value: Edit): Edit => ({ ...value, cuts: value.part?.cut ? [...value.cuts, [value.part.from, value.part.to] as const] : value.cuts, part: undefined });
  function move(value: Edit, handle: Handle, time: number): Edit {
    const clamp = (low: number, high: number) => Math.max(low, Math.min(high, time));
    if (handle === 'start') return { ...value, start: clamp(0, value.end - LEAST) };
    if (handle === 'end') return { ...value, end: clamp(value.start + LEAST, duration) };
    if (!value.part) return value;
    return { ...value, part: { ...value.part, [handle]: handle === 'from' ? clamp(0, value.part.to - SHORTEST) : clamp(value.part.from + SHORTEST, duration) } };
  }
  /** A piece around the playhead, to be adjusted by its handles. */
  function select() {
    const span = (edit.end - edit.start) / 6, from = Math.max(edit.start, Math.min(edit.end - span, ui.clock.position - span / 2));
    commit({ ...settled(edit), part: { from, to: from + span, cut: false } });
  }
  function cut() { if (part) commit({ ...edit, part: { ...part, cut: true } }); }
  function keep() { if (part) commit({ start: part.from, end: part.to, cuts: edit.cuts }); }
  function restore() { commit({ ...edit, part: undefined }); }
  function play(from: number, to?: number) { until = to; const { player } = ui.api; player.seek(landing(removed, Math.max(0, from))); player.resume(); }
  function toggle() { until = undefined; ui.api.player.toggle(); }
  $effect(() => { const { playing, position } = ui.clock; if (until !== undefined && playing && position >= until) { until = undefined; ui.api.player.toggle(); } });
  function save() {
    const cuts = cutsOf(edit), short = duration - playedLength(cuts, duration);
    ui.api.trims?.set(id, cuts); ui.nav.dismissSheet();
    ui.notify(cuts.length ? 'trim.saved' : 'trim.restored', { time: formatTime(Math.round(short)) });
  }
  // The player went on to another track (a headset button, another device): there is nothing left to edit.
  $effect(() => { if (ui.track?.id !== id) untrack(() => ui.nav.dismissSheet()); });
  onDestroy(() => ui.api.player.previewCuts?.(null));

  let samples = $state.raw<readonly number[]>([]);
  onMount(() => {
    preview();
    const controller = new AbortController(), accept = (value: Waveform | null) => { if (value && !controller.signal.aborted) samples = value.samples; };
    const unsubscribe = ui.api.library.subscribeWaveform?.(id, accept);
    void ui.api.library.getWaveform(id, controller.signal).then(accept).catch(() => {});
    return () => { controller.abort(); unsubscribe?.(); };
  });

  let wave: HTMLDivElement, canvas: HTMLCanvasElement;
  let width = $state(0), height = $state(0), theme = $state(0);
  $effect(() => {
    void theme; if (!width || !height) return;
    const context = canvas.getContext('2d'); if (!context) return;
    const tokens = getComputedStyle(document.documentElement), token = (name: string) => tokens.getPropertyValue(name).trim(), size = parseFloat(tokens.getPropertyValue('--wave-bar')) || 2, pitch = size + (parseFloat(tokens.getPropertyValue('--wave-gap')) || 2), least = parseFloat(tokens.getPropertyValue('--wave-min')) || 3;
    const ratio = Math.min(window.devicePixelRatio || 1, 2), x = (time: number) => time / duration * width, text = token('--color-text'), muted = token('--color-text-muted'), accent = token('--color-accent'), danger = token('--color-danger');
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const peak = samples.reduce((top, value) => Math.max(top, value), 0) || 1, picked = part && !part.cut ? part : undefined;
    if (picked) { context.globalAlpha = .2; context.fillStyle = accent; context.fillRect(x(picked.from), 0, x(picked.to - picked.from), height); }
    for (let left = 0; left < width; left += pitch) {
      const time = left / width * duration, first = Math.floor(left / width * samples.length), last = Math.max(first + 1, Math.ceil((left + pitch) / width * samples.length));
      let value = 0; for (let index = first; index < last && index < samples.length; index++) value = Math.max(value, samples[index]!);
      const bar = Math.max(least, value / peak * height * .84), gone = removed.some(([from, to]) => time >= from && time < to);
      context.globalAlpha = gone ? .35 : 1; context.fillStyle = gone ? muted : picked && time >= picked.from && time < picked.to ? accent : text;
      context.beginPath(); context.roundRect(left, (height - bar) / 2, size, bar, size / 2); context.fill();
    }
    for (const [from, to] of removed) {
      context.save(); context.beginPath(); context.rect(x(from), 0, x(to - from), height); context.clip();
      context.globalAlpha = .12; context.fillStyle = danger; context.fillRect(x(from), 0, x(to - from), height);
      context.globalAlpha = .4; context.strokeStyle = danger; context.beginPath(); for (let line = x(from) - height - x(from) % 9; line < x(to); line += 9) { context.moveTo(line, height); context.lineTo(line + height, 0); } context.stroke(); context.restore();
    }
    context.globalAlpha = 1;
  });
  $effect(() => { const redraw = () => theme++; window.addEventListener('app:theme', redraw); return () => window.removeEventListener('app:theme', redraw); });

  let drag: { pointer: number; handle?: Handle; x: number; time: number; before: Edit; moved: boolean } | undefined;
  const timeAt = (event: PointerEvent) => { const box = wave.getBoundingClientRect(); return Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width))) * duration; };
  function down(event: PointerEvent) {
    if (drag || !event.isPrimary || event.button !== 0) return;
    wave.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, handle: (event.target as HTMLElement).dataset.handle as Handle | undefined, x: event.clientX, time: timeAt(event), before: edit, moved: false };
  }
  function moved(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId || !drag.moved && Math.abs(event.clientX - drag.x) < 5) return;
    const time = timeAt(event), { handle } = drag;
    if (!drag.moved) { drag.moved = true; if (!handle || handle === 'start' || handle === 'end') edit = settled(edit); }
    if (handle) { edit = move(edit, handle, time); return; }
    const inside = (value: number) => Math.max(edit.start, Math.min(edit.end, value)), from = inside(Math.min(time, drag.time)), to = inside(Math.max(time, drag.time));
    edit = { ...edit, part: to - from >= SHORTEST ? { from, to, cut: false } : undefined };
  }
  function up(event: PointerEvent) {
    const last = drag; if (!last || last.pointer !== event.pointerId) return; drag = undefined;
    if (event.type !== 'pointerup') { edit = last.before; return; }
    if (last.moved) { commit(edit, last.before); return; }
    if (last.handle) return;
    // A tap opens a cut or moves the playhead.
    const calm = settled(edit), hit = normalizeCuts(calm.cuts, duration).find(([from, to]) => last.time >= from && last.time <= to);
    if (hit) { edit = { ...calm, cuts: normalizeCuts(calm.cuts, duration).filter(item => item !== hit), part: { from: hit[0], to: hit[1], cut: true } }; return; }
    edit = calm; until = undefined; if (last.time >= edit.start && last.time <= edit.end) ui.api.player.seek(last.time);
  }
  function key(event: KeyboardEvent) {
    const handle = (event.target as HTMLElement).dataset.handle as Handle | undefined;
    if (!handle || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); commit(move(edit, handle, at(handle) + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : STEP)));
  }
  const at = (handle: Handle) => handle === 'start' ? edit.start : handle === 'end' ? edit.end : edit.part?.[handle] ?? 0;
</script>
{#snippet grip(handle: Handle)}<span class="handle" class:part={handle === 'from' || handle === 'to'} class:gone={part?.cut} data-handle={handle} role="slider" tabindex="0" aria-label={ui.t(`trim.${handle}`)} aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(at(handle))} aria-valuetext={precise(at(handle))} style:left={`${at(handle) / duration * 100}%`}></span>{/snippet}
{#snippet step(handle: 'from' | 'to')}<div class="step"><IconButton icon="chevron-left" size="s" label={`${ui.t(`trim.${handle}`)}: −0.1`} onclick={() => commit(move(edit, handle, at(handle) - STEP))} /><output>{precise(at(handle))}</output><IconButton icon="chevron-right" size="s" label={`${ui.t(`trim.${handle}`)}: +0.1`} onclick={() => commit(move(edit, handle, at(handle) + STEP))} /></div>{/snippet}
<div class="trim" data-testid="trim-editor">
  <p class="muted" data-testid="trim-length">{#if removed.length}{ui.t('trim.was', { time: formatTime(duration) })} <strong>{formatTime(length)}</strong>{:else}{ui.t('trim.length', { time: formatTime(duration) })}{/if}</p>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="wave" bind:this={wave} bind:clientWidth={width} bind:clientHeight={height} data-testid="trim-wave" onpointerdown={down} onpointermove={moved} onpointerup={up} onpointercancel={up} onkeydown={key}>
    <canvas bind:this={canvas} aria-hidden="true"></canvas>
    <i class="playhead" style:left={`${Math.min(1, ui.clock.position / duration) * 100}%`}></i>
    {@render grip('start')}{@render grip('end')}{#if part}{@render grip('from')}{@render grip('to')}{/if}
  </div>
  <div class="scale" aria-hidden="true"><span>{formatTime(ui.clock.position)}</span><span>{formatTime(duration)}</span></div>
  <div class="context">
    {#if part}
      <div class="line">{@render step('from')}{@render step('to')}</div>
      <div class="line">{#if part.cut}<Button variant="secondary" onclick={restore}>{ui.t('trim.restore')}</Button><Button variant="secondary" onclick={() => part && play(part.from - LEAD, part.to + LEAD)}>{ui.t('trim.joint')}</Button><Button variant="ghost" onclick={() => edit = settled(edit)}>{ui.t('trim.done')}</Button>
        {:else}<Button class="danger" onclick={cut}>{ui.t('trim.cut')}</Button><Button variant="secondary" onclick={keep}>{ui.t('trim.keep')}</Button><Button variant="ghost" onclick={() => part && play(part.from, part.to)}>{ui.t('trim.listen')}</Button>{/if}</div>
    {:else}
      <Button variant="secondary" onclick={select}>{ui.t('trim.select')}</Button>
      <p class="hint">{ui.t(edit.cuts.length ? 'trim.hintCuts' : 'trim.hint')}</p>
    {/if}
  </div>
  <footer>
    <IconButton surface icon={ui.player?.playing ? 'pause' : 'play'} label={ui.t(ui.player?.playing ? 'player.pause' : 'player.play')} onclick={toggle} />
    <IconButton icon="undo" size="s" label={ui.t('trim.undo')} hint disabled={!past.length} onclick={undo} />
    <span class="space"></span>
    <Button variant="ghost" disabled={!removed.length} onclick={() => commit(whole())}>{ui.t('trim.reset')}</Button>
    <Button onclick={save}>{ui.t('trim.save')}</Button>
  </footer>
</div>
<style>
  .trim { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); font-variant-numeric: tabular-nums; }
  strong { color: var(--color-text); }
  .wave { position: relative; height: calc(var(--wave-height) * 1.5); margin: var(--space-2) var(--space-4) 0; touch-action: none; cursor: crosshair; user-select: none; -webkit-user-select: none; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .playhead { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--color-text); border-radius: var(--radius-full); pointer-events: none; }
  .handle { --handle: var(--color-text-muted); position: absolute; top: 0; bottom: 0; width: var(--space-8); margin-left: calc(var(--space-8) / -2); cursor: ew-resize; touch-action: none; border-radius: var(--radius-s); }
  .handle::before { content: ''; position: absolute; left: calc(50% - 1px); top: 0; bottom: 0; width: 2px; background: var(--handle); }
  .handle::after { content: ''; position: absolute; left: calc(50% - var(--space-3) / 2); top: calc(50% - var(--space-5)); width: var(--space-3); height: calc(var(--space-5) * 2); background: var(--handle); border-radius: var(--radius-full); }
  .handle.part { --handle: var(--color-accent); }
  .handle.part.gone { --handle: var(--color-danger); }
  .scale { display: flex; justify-content: space-between; margin: 0 var(--space-4); color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .context { min-height: calc(var(--touch-size) * 2 + var(--space-8)); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-3); padding: var(--space-2) 0; }
  .line { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-2); }
  .context :global(.danger) { background: var(--color-danger); }
  .step { display: flex; align-items: center; border-radius: var(--radius-full); background: var(--color-surface-2); }
  .step output { min-width: calc(var(--space-6) * 2 + var(--space-2)); text-align: center; font-weight: var(--font-weight-semibold); }
  .hint { text-align: center; }
  footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--space-2); border-top: var(--border-width) solid var(--color-border); padding-top: var(--space-4); }
  .space { flex: 1; }
  footer :global(.button) { white-space: nowrap; padding-inline: var(--space-4); }
  footer :global(.ghost) { padding-inline: var(--space-2); }
  /* The buttons take a third row here: the sheet keeps its height when they change. */
  @media (max-width: 480px) { .context { min-height: calc(var(--touch-size) * 3 + var(--space-8) + var(--space-3)); } }
</style>
