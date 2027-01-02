<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { formatTime } from '../../../core/format';
  import { NO_FIT, placed } from '../../../core/lyrics/fit';
  import { isTimed, parseDraft, stampOf, timeLine, toLrc } from '../../../core/lyrics/own';
  import type { DraftLine } from '../../../core/lyrics/own';
  import { publishedTrack } from '../../../core/lyrics/publish';
  import type { LyricsLine, Track } from '../../../core/types';
  import { isDesktop } from '../../../platform/system/desktop';
  import { useModel } from '../../state/context.svelte';
  import Button from '../common/Button.svelte';
  import IconButton from '../common/IconButton.svelte';
  import SegmentedControl from '../common/SegmentedControl.svelte';
  import ProgressBar from './ProgressBar.svelte';
  /** Times the lines of the playing track by ear. Unfinished work is kept as a draft; the player repeats the whole track meanwhile. */
  let { track }: { track: Track } = $props();
  const ui = useModel();
  type Mode = 'timing' | 'text' | 'publish';
  interface Edit { lines: readonly DraftLine[]; cursor: number }
  const STEP = .1, LEAD = 2, id = untrack(() => track.id), duration = untrack(() => track.duration), desktop = isDesktop();
  let mode = $state<Mode>('timing');
  let edit = $state.raw<Edit>({ lines: [], cursor: 0 });
  let past = $state.raw<readonly Edit[]>([]);
  let loading = $state(true), own = $state(!!ui.api.ownLyrics?.get(id) || !!ui.api.ownLyrics?.draft(id));
  let text = $state('');
  let lines = $derived(edit.lines), left = $derived(lines.filter(line => !isTimed(line)).length);
  let playing = $derived(!!ui.player?.playing);
  const firstOpen = (value: readonly DraftLine[]) => { const at = value.findIndex(line => !isTimed(line)); return at < 0 ? value.length : at; };
  /** The line being sung. */
  let now = $derived.by(() => { let found = -1; const { position } = ui.clock; lines.forEach((line, index) => { if (isTimed(line) && line.time <= position + .02 && (found < 0 || line.time >= lines[found]!.time!)) found = index; }); return found; });
  /** Lines that start before the one above them. */
  let tangled = $derived.by(() => { const wrong = new Set<number>(); let last = -1; lines.forEach((line, index) => { if (!isTimed(line)) return; if (line.time < last) wrong.add(index); else last = line.time; }); return wrong; });

  async function load(signal: AbortSignal) {
    const draft = ui.api.ownLyrics?.draft(id);
    if (draft) return draft;
    const found = await ui.api.lyrics.getLyrics(id, signal).catch(() => null);
    if (!found) return [];
    if (found.synced === false) return found.lines.filter(line => line.text).map(line => ({ text: line.text }));
    const fit = ui.api.lyricsTools?.fit(found) ?? NO_FIT;
    return found.lines.map(line => ({ ...line, time: Math.max(0, placed(fit, line.time)), ...(line.words ? { words: line.words.map(word => ({ ...word, time: placed(fit, word.time), ...(word.end !== undefined ? { end: placed(fit, word.end) } : {}) })) } : {}) }));
  }
  async function open(signal: AbortSignal) {
    loading = true;
    const found = await load(signal); if (signal.aborted) return;
    edit = { lines: found, cursor: firstOpen(found) }; text = toLrc(found); loading = false;
    if (!found.length) mode = 'text';
  }
  const controller = new AbortController();
  onMount(() => { ui.api.player.previewCuts?.([]); void open(controller.signal); });
  onDestroy(() => { controller.abort(); ui.api.player.previewCuts?.(null); });
  // Another track is playing: there is nothing left to listen to.
  $effect(() => { if (ui.track?.id !== id) untrack(() => ui.nav.dismissSheet()); });

  function commit(next: Edit) {
    past = [...past.slice(-199), edit]; edit = next;
    ui.api.ownLyrics?.keepDraft(id, next.lines); own = true;
  }
  const replace = (index: number, line: DraftLine) => lines.map((old, at) => at === index ? line : old);
  const position = () => ui.api.player.livePosition?.().position ?? ui.clock.position;
  /** The start of the line, or of the nearest timed one above. */
  function before(index: number) { for (let at = Math.min(index, lines.length) - 1; at >= 0; at--) { const line = lines[at]!; if (isTimed(line)) return line.time; } return 0; }
  function mark() {
    // On pause every line would get the same time.
    if (!playing) { ui.api.player.resume(); return; }
    const line = lines[edit.cursor]; if (!line) return;
    commit({ lines: replace(edit.cursor, timeLine(line, position())), cursor: edit.cursor + 1 });
    ui.api.haptics.pulse();
  }
  // A finger marks as it lands: a click only comes when it is lifted, which is late by a varying time.
  let pressed = false;
  function press(event: PointerEvent) { pressed = !desktop && event.isPrimary && playing; if (pressed) mark(); }
  function click(event: MouseEvent) { if (pressed && event.detail) { pressed = false; return; } mark(); }
  function undo() {
    const last = past.at(-1); if (!last) return;
    past = past.slice(0, -1); edit = last; text = toLrc(last.lines); ui.api.ownLyrics?.keepDraft(id, last.lines);
    if (mode === 'timing') ui.api.player.seek(before(last.cursor));
  }
  function select(index: number) {
    edit = { ...edit, cursor: index };
    const line = lines[index]!;
    ui.api.player.seek(isTimed(line) ? Math.max(0, line.time - LEAD) : before(index));
  }
  function replay(index: number) { const line = lines[index]; if (!line || !isTimed(line)) return; edit = { ...edit, cursor: index }; ui.api.player.seek(line.time); ui.api.player.resume(); }
  function nudge(step: number, all = false) {
    const line = lines[edit.cursor];
    if (all) commit({ ...edit, lines: lines.map(item => isTimed(item) ? timeLine(item, item.time + step) : item) });
    else if (line && isTimed(line)) commit({ ...edit, lines: replace(edit.cursor, timeLine(line, line.time + step)) });
  }
  function key(event: KeyboardEvent) {
    if (mode !== 'timing' || loading || event.defaultPrevented || event.ctrlKey && event.code !== 'KeyZ' || event.altKey || event.metaKey || (event.target as Element).closest('input, textarea')) return;
    const actions: Record<string, () => void> = {
      Space: () => { if (!event.repeat) mark(); }, KeyP: () => { if (!event.repeat) ui.api.player.toggle(); }, Backspace: undo, KeyR: () => replay(edit.cursor),
      ArrowUp: () => edit = { ...edit, cursor: Math.max(0, edit.cursor - 1) }, ArrowDown: () => edit = { ...edit, cursor: Math.min(lines.length, edit.cursor + 1) },
      ArrowLeft: () => nudge(-STEP, event.shiftKey), ArrowRight: () => nudge(STEP, event.shiftKey), ...(event.ctrlKey ? { KeyZ: undo } : {}),
    };
    const action = actions[event.code]; if (action) { event.preventDefault(); action(); }
  }

  function write(value: string) { text = value; const next = parseDraft(value, lines); commit({ lines: next, cursor: firstOpen(next) }); }
  let input = $state<HTMLInputElement>();
  async function read() { const file = input?.files?.[0]; if (!file) return; input!.value = ''; write(await file.text()); if (lines.length) mode = 'timing'; }
  function restore() {
    const kept = edit; ui.api.ownLyrics?.remove(id); own = false;
    void open(controller.signal).then(() => { past = [...past, kept]; });
  }
  /** The finished text, or a hint at the first line without a time. */
  function finished(): readonly LyricsLine[] | undefined {
    if (lines.length && lines.every(isTimed)) return lines as readonly LyricsLine[];
    if (lines.length) { mode = 'timing'; edit = { ...edit, cursor: firstOpen(lines) }; ui.notify('lyricsEdit.left', { count: left }); }
    else mode = 'text';
    return undefined;
  }
  function keep(done: readonly LyricsLine[]) { ui.api.lyricsTools?.forget(id); ui.api.ownLyrics?.save(id, done); own = true; }
  function save() { const done = finished(); if (!done) return; keep(done); ui.nav.dismissSheet(); ui.notify('lyricsEdit.saved'); }

  let fields = $state(untrack(() => publishedTrack(track)));
  let sending = $state(false);
  let ready = $derived(!!fields.title.trim() && !!fields.artist.trim() && !!fields.album.trim());
  async function publish() {
    const done = finished(); if (!done || sending || !ready) return;
    keep(done); sending = true;
    try {
      await ui.api.publishLyrics!({ title: fields.title.trim(), artist: fields.artist.trim(), album: fields.album.trim(), duration }, done, controller.signal);
      ui.nav.dismissSheet(); ui.notify('lyricsEdit.published');
    } catch { if (!controller.signal.aborted) ui.notify('lyricsEdit.publishFailed'); }
    finally { sending = false; }
  }

  let list = $state<HTMLDivElement>();
  $effect(() => {
    const index = edit.cursor < lines.length ? edit.cursor : now, box = list; if (!box || index < 0) return;
    void tick().then(() => { const row = box.children[index] as HTMLElement | undefined; if (row) box.scrollTo({ top: row.offsetTop - (box.clientHeight - row.offsetHeight) / 2, behavior: ui.appearance.groups.general.duration ? 'smooth' : 'auto' }); });
  });
  let modes = $derived([{ value: 'timing', label: ui.t('lyricsEdit.timing'), disabled: !lines.length }, { value: 'text', label: ui.t('lyricsEdit.text') }, ...(ui.api.publishLyrics ? [{ value: 'publish', label: ui.t('lyricsEdit.publish'), disabled: !lines.length || left > 0 }] : [])]);
</script>
<svelte:window onkeydown={key} />
<div class="editor" class:touch={!desktop} data-testid="lyrics-editor">
  <SegmentedControl tabs small label={ui.t('lyricsEdit.title')} value={mode} options={modes} onchange={value => mode = value as Mode} />
  {#if loading}<p class="hint" role="status">{ui.t('lyrics.loading')}</p>
  {:else if mode === 'timing'}
    <ProgressBar position={ui.clock.position} {duration} onseek={fraction => ui.api.player.seek(fraction * duration)} />
    <div class="list" bind:this={list} data-testid="lyrics-editor-lines">
      {#each lines as line, index}
        <div class="line" class:current={index === edit.cursor} class:now={index === now} class:wrong={tangled.has(index)}>
          <button class="time" disabled={!isTimed(line)} aria-label={ui.t('lyricsEdit.replay')} onclick={() => replay(index)}>{isTimed(line) ? stampOf(line.time) : '--:--.--'}</button>
          <button class="words" aria-current={index === edit.cursor ? 'true' : undefined} onclick={() => select(index)}>{line.text || '♪'}</button>
          {#if desktop && index === edit.cursor && isTimed(line)}<IconButton icon="chevron-left" size="s" label={ui.t('lyrics.earlier')} onclick={() => nudge(-STEP)} /><IconButton icon="chevron-right" size="s" label={ui.t('lyrics.later')} onclick={() => nudge(STEP)} />{/if}
        </div>
      {/each}
    </div>
    <p class="hint" data-testid="lyrics-editor-hint">{#if tangled.size}{ui.t('lyricsEdit.tangled')}{:else if !playing && left}{ui.t('lyricsEdit.start')}{:else if left}{ui.t('lyricsEdit.left', { count: left })}{:else}{ui.t('lyricsEdit.ready')}{/if}{#if desktop}<br />{ui.t('lyricsEdit.keys')}{/if}</p>
    <footer>
      <IconButton surface icon={playing ? 'pause' : 'play'} label={ui.t(playing ? 'player.pause' : 'player.play')} onclick={() => ui.api.player.toggle()} />
      <IconButton icon="undo" label={ui.t('trim.undo')} hint disabled={!past.length} onclick={undo} />
      {#if !desktop}
        {@const line = lines[edit.cursor]}
        <span class="space"></span>
        {#each [-STEP, STEP] as step}<Button variant="secondary" class="nudge" disabled={!line || !isTimed(line)} label={ui.t(step < 0 ? 'lyrics.earlier' : 'lyrics.later')} onclick={() => nudge(step)}>{step < 0 ? '−' : '+'}{ui.t('lyricsEdit.step')}</Button>{/each}
        <span class="row"></span>
      {/if}
      <Button class="mark" variant={left ? 'primary' : 'secondary'} disabled={edit.cursor >= lines.length} onpointerdown={press} onclick={click}>{ui.t('lyricsEdit.mark')}</Button>
      <Button variant={left ? 'secondary' : 'primary'} onclick={save}>{ui.t('common.save')}</Button>
    </footer>
  {:else if mode === 'text'}
    <textarea spellcheck="false" aria-label={ui.t('lyricsEdit.text')} placeholder={ui.t('lyricsEdit.placeholder')} value={text} oninput={event => write(event.currentTarget.value)}></textarea>
    <p class="hint">{ui.t('lyricsEdit.textHint')}</p>
    <footer>
      <input class="sr-only" type="file" accept={desktop ? '.lrc,.txt,text/plain' : undefined} bind:this={input} onchange={read} aria-label={ui.t('lyricsEdit.file')} />
      <Button variant="secondary" onclick={() => input?.click()}>{ui.t('lyricsEdit.file')}</Button>
      {#if own}<Button variant="ghost" onclick={restore}>{ui.t('lyricsEdit.restore')}</Button>{/if}
      <span class="space"></span>
      <Button class="next" disabled={!lines.length} onclick={() => mode = 'timing'}>{ui.t('lyricsEdit.toTiming')}</Button>
    </footer>
  {:else}
    <div class="fields">
      <p class="hint">{ui.t('lyricsEdit.publishHint')}</p>
      <label class="field">{ui.t('lyricsEdit.name')}<input bind:value={fields.title} disabled={sending} /></label>
      <label class="field">{ui.t('common.artist')}<input bind:value={fields.artist} disabled={sending} /></label>
      <label class="field">{ui.t('common.album')}<input bind:value={fields.album} disabled={sending} /><small class="hint">{ui.t('lyricsEdit.albumHint')}</small></label>
      <p class="hint">{ui.t('trim.length', { time: formatTime(duration) })}</p>
    </div>
    <footer><Button wide disabled={sending || !ready} onclick={publish}>{ui.t(sending ? 'lyricsEdit.publishing' : 'lyricsEdit.publishNow')}</Button></footer>
  {/if}
</div>
<style>
  .editor { display: flex; flex-direction: column; gap: var(--space-3); height: min(62dvh, 680px); }
  .editor > :global(.segments), footer, .hint { flex: none; }
  /* The marker is a shifted full-width layer. */
  .editor > :global(.progress-bar) { flex: none; overflow-x: clip; padding-inline: var(--space-2); }
  .list { position: relative; flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--color-surface-3) var(--color-clear); }
  .line { display: flex; align-items: center; border-radius: var(--radius-m); color: var(--color-text-muted); }
  .line.now .words { color: var(--color-accent); }
  .line.current { background: var(--color-surface-3); color: var(--color-text); }
  .time { flex: none; min-height: var(--touch-size); padding: 0 var(--space-3); font-variant-numeric: tabular-nums; font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); }
  .wrong .time { color: var(--color-danger); }
  .words { flex: 1; min-width: 0; min-height: var(--touch-size); padding: var(--space-2) var(--space-2) var(--space-2) 0; text-align: start; overflow-wrap: anywhere; }
  .current .words { font-weight: var(--font-weight-semibold); }
  textarea { flex: 1; min-height: 0; width: 100%; resize: none; padding: var(--space-3); line-height: var(--line-height-body); background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-m); }
  .fields { flex: 1; min-height: 0; overflow-y: auto; }
  .hint { text-align: center; }
  .field .hint { text-align: start; }
  footer { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  footer :global(.button) { white-space: nowrap; padding-inline: var(--space-4); }
  footer :global(.mark) { flex: 1 0 auto; }
  .space { flex: 1; }
  /* A phone: as tall as the sheet allows, with the mark button under the thumb. */
  .touch { height: calc(86dvh - var(--touch-size) * 2 - var(--space-6) * 2 - var(--inset-bottom)); }
  .touch .row { flex-basis: 100%; }
  .touch footer :global(.nudge) { padding-inline: var(--space-3); font-variant-numeric: tabular-nums; }
  .touch footer :global(.mark) { min-height: calc(var(--touch-size) * 1.7); border-radius: var(--radius-xl); font-size: calc(var(--font-size-l) * var(--font-scale)); touch-action: none; user-select: none; }
  .touch footer :global(.mark ~ .button) { min-height: calc(var(--touch-size) * 1.7); border-radius: var(--radius-xl); }
  .touch footer :global(.next) { flex: 1 0 auto; }
  /* The keyboard leaves little room. */
  .touch:has(textarea:focus) .hint { display: none; }
</style>
