<script lang="ts">
  import { motionElement } from '../../appearance/loader';
  import IconButton from '../../components/common/IconButton.svelte';
  import Button from '../../components/common/Button.svelte';
  import Dock from '../../components/navigation/Dock.svelte';
  import { layout } from '../../state/layout.svelte';
  import { tick, untrack } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { debugHooks } from '../../../core/diagnostics/debug-hooks';
  import { followLyricsScroll, lyricsMotion, motionTransition } from '../../appearance/motion/runtime';
  import { NO_FIT, placed } from '../../../core/lyrics/fit';
  import { heard, timing, words } from '../../../core/lyrics/timing';
  import { firstLine, INTRO } from '../../../core/lyrics/intro';
  import { formatTime } from '../../../core/format';
  import type { Lyrics, LyricsLine } from '../../../core/types';
  import CountdownBurst from '../../components/player/CountdownBurst.svelte';
  import EmptyState from '../../components/common/EmptyState.svelte';
  const ui = useModel();
  // Embedded: the right column of the wide desktop player (no header, no own dock or transition).
  let { embedded = false }: { embedded?: boolean } = $props();
  // Desktop with the side menu: the lyrics screen shows only the mini player, not a second tab bar.
  let container = $state<HTMLDivElement>(); let linesElement = $state<HTMLDivElement>();
  let trackId = $derived(ui.player?.trackId);
  let lyrics = $state.raw<Lyrics | null>(null);
  let loading = $state(true); let failed = $state(false);
  // Retry searches wider for this track (see LyricsLookup); another track starts with a normal search.
  let retry = $state<{ trackId: string; count: number }>();
  $effect(() => {
    void retry;
    const controller = new AbortController(); lyrics = null; loading = !!trackId; failed = false;
    const id = trackId;
    const unsubscribe = ui.api.lyrics.onUpdate?.((updatedId, value) => {
      if (id !== updatedId || controller.signal.aborted) return;
      if (value) replaceLyrics(value); else lyrics = null;
    });
    if (id) void ui.api.lyrics.getLyrics(id, controller.signal, retry?.trackId === id ? { deeper: true } : undefined)
      .then(value => { if (!controller.signal.aborted && !lyrics) lyrics = value; })
      .catch(() => { if (!controller.signal.aborted) failed = true; })
      .finally(() => { if (!controller.signal.aborted) loading = false; });
    return () => { controller.abort(); unsubscribe?.(); };
  });
  let target = $derived(String(ui.settings.values.translationLanguage === 'auto' ? ui.settings.values.language : ui.settings.values.translationLanguage));
  let bilingual = $derived(!!ui.settings.values.showTranslation && !!lyrics && lyrics.language !== target);
  let translated = $state.raw<string[]>([]), translationFailed = $state(false), translationRetry = $state(0);
  $effect(() => {
    void translationRetry;
    translated = []; translationFailed = false;
    const controller = new AbortController();
    if (lyrics && bilingual) void ui.api.lyricsTools?.translate(lyrics, target, ui.settings.values.translationOrder, controller.signal)
      .then(lines => { if (!controller.signal.aborted) translated = lines; })
      .catch(() => { if (!controller.signal.aborted) translationFailed = true; });
    return () => controller.abort();
  });
  let motionEnabled = $state(false);
  $effect(() => {
    const root = linesElement;
    if (!root) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const refresh = () => { motionEnabled = lyricsMotion(root).duration > 0; };
    refresh(); window.addEventListener('app:appearance', refresh); reduce.addEventListener('change', refresh);
    return () => { window.removeEventListener('app:appearance', refresh); reduce.removeEventListener('change', refresh); };
  });
  let smooth = $derived(ui.settings.values.lyricsSmooth !== false && motionEnabled);
  let fit = $state.raw(NO_FIT);
  $effect(() => { fit = lyrics ? ui.api.lyricsTools?.fit(lyrics) ?? NO_FIT : NO_FIT; });
  /** How far a time of the text is moved. */
  const moved = (time: number) => Math.round((placed(fit, time) - time) * 10) / 10 || 0;
  function nudge(step: number) {
    if (!lyrics) return;
    const time = Math.max(0, live().position);
    ui.api.lyricsTools?.correct(lyrics, time, Math.round((moved(time) + step) * 10) / 10);
    fit = ui.api.lyricsTools?.fit(lyrics) ?? NO_FIT;
  }
  function resetFit() { if (lyrics) ui.api.lyricsTools?.resetFit(lyrics); fit = NO_FIT; }
  // Tap: 0.1 s. Hold: repeats, then faster.
  let repeat: ReturnType<typeof setTimeout> | undefined;
  function hold(step: number) {
    stopHold();
    let count = 0;
    const run = () => { nudge(step); count++; repeat = setTimeout(run, count < 2 ? 400 : count < 12 ? 90 : 40); };
    run();
  }
  function stopHold() { clearTimeout(repeat); repeat = undefined; }
  $effect(() => stopHold);
  function live() {
    const clock = ui.api.player.livePosition?.() ?? { position: ui.clock.position, rate: 1, playing: ui.clock.playing };
    return { ...clock, position: (clock.position - fit.shift) / fit.scale, rate: clock.rate / fit.scale };
  }
  /** What is shown and swept: the real sung words when the text has word timings. */
  function parts(line: LyricsLine) { return line.words?.length ? line.words.map(word => ({ text: word.text })) : words(line.text); }
  /** Index of the last line that has started (binary search). */
  function locate(lines: readonly { time: number }[], position: number) {
    let low = 0, high = lines.length - 1, found = -1;
    while (low <= high) { const middle = (low + high) >> 1; if (lines[middle]!.time <= position + .001) { found = middle; low = middle + 1; } else high = middle - 1; }
    return found;
  }
  /** Lines sung in a part that is cut out are not shown. */
  const gone = (index: number) => !heard(lyrics!.lines, index, fit, ui.cuts());
  let active = $state(-1);
  /** The correction at the line being sung. */
  let offset = $derived(moved(lyrics?.lines[Math.max(0, active)]?.time ?? 0));
  let first = $derived(firstLine(lyrics, fit, ui.cuts()));
  let start = $derived(first ? ui.shown(placed(fit, first.time)) : 0);
  /** Seconds left before the singing starts. */
  let wait = $derived(start >= INTRO ? Math.max(0, Math.ceil((start - ui.position) / Math.max(.25, ui.api.player.livePosition?.().rate ?? 1))) : 0);
  let waiting = $derived(wait > 0);
  let countdown = $state<HTMLElement>();
  /** The countdown ran out while playing; a seek past it does not count. */
  let burst = $state(false), counted: { trackId?: string | null | undefined; wait: number } = { wait: 0 };
  $effect(() => { const next = { trackId, wait }; if (!wait && counted.wait === 1 && counted.trackId === trackId && ui.clock.playing && motionEnabled && ui.position - start < 1) burst = true; else if (wait) burst = false; counted = next; });
  let anchor: { value: Lyrics; index: number; offset: number } | undefined;
  let held: { index: number; position: number } | undefined;
  function replaceLyrics(value: Lyrics) {
    const previous = lyrics?.lines[active], button = linesElement?.children[active] as HTMLElement | undefined;
    if (previous && button && !button.hidden && container && value.synced !== false && value.lines.length) {
      const position = live().position;
      let nearest = -1, distance = Infinity;
      const text = previous.text.trim().replace(/\s+/g, ' ');
      for (const [i, line] of value.lines.entries()) {
        const delta = Math.abs(line.time - previous.time);
        if (delta < distance && line.text.trim().replace(/\s+/g, ' ') === text) { nearest = i; distance = delta; }
      }
      const index = nearest >= 0 && distance < 5 ? nearest : locate(value.lines, position);
      anchor = { value, index, offset: button.offsetTop - container.scrollTop };
      held = { index, position };
      active = index;
    }
    lyrics = value;
  }
  // The active line follows the audio clock with its own timer. Small backwards
  // corrections of the clock (native reports arrive late) never move it back to the
  // previous line; only a real seek does.
  function seekLine(index: number, time: number) {
    held = undefined; anchor = undefined; active = index;
    ui.api.player.seek(Math.max(0, placed(fit, time)));
  }
  let lineTimer: ReturnType<typeof setTimeout> | undefined;
  function follow() {
    clearTimeout(lineTimer);
    const current = lyrics; if (!current || current.synced === false) { active = -1; held = undefined; anchor = undefined; return; }
    const { position, rate, playing } = live(), found = locate(current.lines, position);
    if (held && (position < held.position - .15 || found >= held.index || Math.abs(position - held.position) > 5)) held = undefined;
    if (!held && !(found < active && current.lines[active] && current.lines[active]!.time - position < .9)) { if (found !== active && debugHooks.lyrics) debugHooks.lyrics(found < active ? 'line.back' : 'line', { from: active, to: found, position: Math.round(position * 1000), lineAt: found >= 0 ? Math.round(current.lines[found]!.time * 1000) : -1 }); active = found; }
    const next = current.lines[active + 1];
    if (playing && next) lineTimer = setTimeout(follow, Math.max(30, (next.time - position) / Math.max(.25, rate) * 1000 + 20));
    align();
  }
  let animations: Animation[] = [], animatedLine = -1;
  /** Puts the word animations of the active line where the audio clock is. */
  function align() {
    const current = lyrics;
    if (!current?.lines[active] || !animations.length || animatedLine !== active) return;
    const { position, rate, playing } = live(), wanted = (position - current.lines[active]!.time) * 1000;
    for (const animation of animations) {
      // A sung word never "finishes" (endDelay), so play() cannot rewind it. While playing, only
      // a real jump (> 250 ms) is corrected; late clock reports must not nudge the sweep.
      const drift = Number(animation.currentTime ?? 0) - wanted;
      if (Math.abs(drift) > (playing ? 250 : 20)) { if (playing && animation === animations[0]) debugHooks.lyrics?.('correct', { driftMs: Math.round(drift), line: active, rate }); animation.currentTime = Math.max(0, wanted); }
      if (animation.playbackRate !== rate) animation.playbackRate = Math.max(.25, rate);
      if (playing && animation.playState !== 'running') animation.play(); else if (!playing && animation.playState === 'running') animation.pause();
    }
  }
  $effect(() => { void lyrics; untrack(follow); return () => clearTimeout(lineTimer); });
  $effect(() => { void fit; untrack(() => { held = undefined; active = -1; follow(); }); });
  // Seeks, pause/resume and rate changes re-align immediately.
  $effect(() => { void ui.clock.playing; void ui.clock.position; untrack(follow); });
  $effect(() => {
    const index = active, current = lyrics, enabled = smooth, element = linesElement;
    if (!current || current.synced === false || index < 0 || !enabled || !element) return;
    const plan = timing(current.lines[index]!, current.lines[index + 1]);
    let cancelled = false;
    void tick().then(() => {
      if (cancelled) return;
      const spans = [...element.querySelectorAll<HTMLElement>(`[data-line="${index}"] .word`)];
      animations = spans.flatMap((span, i) => {
        const word = plan[i]!;
        const options = { duration: word.span * 1000, delay: word.at * 1000, endDelay: 3_600_000, fill: 'both' as const, easing: 'linear' };
        // Opposite translations move the reveal edge while the sung glyphs stay over the original text.
        const pair = [span.animate([{ transform: 'translateX(-100%)' }, { transform: 'none' }], options),
          span.firstElementChild!.animate([{ transform: 'translateX(100%)' }, { transform: 'none' }], options)];
        pair.forEach(animation => animation.pause());
        return pair;
      });
      animatedLine = index; align();
    });
    return () => { cancelled = true; animations.forEach(animation => animation.cancel()); animations = []; animatedLine = -1; };
  });
  let scroll = $state.raw<ReturnType<typeof followLyricsScroll>>();
  $effect(() => {
    if (!container || !linesElement?.parentElement) return;
    const controller = followLyricsScroll(container, linesElement.parentElement);
    scroll = controller;
    return () => { controller.destroy(); scroll = undefined; };
  });
  $effect(() => {
    const index = active, value = lyrics, box = container, controller = scroll;
    let row = linesElement?.children[index] as HTMLElement | null | undefined;
    // A hidden line has no place: stay at the one before it.
    while (row?.hidden) row = row.previousElementSibling as HTMLElement | null;
    if (!row || !box || !controller) return;
    if (anchor?.value === value && anchor?.index === index) {
      box.scrollTop = row.offsetTop - anchor.offset;
      anchor = undefined;
    } else controller.to(row);
  });
  $effect(() => { if (waiting && countdown && scroll) scroll.to(countdown); });
  $effect(() => { if (!motionEnabled) scroll?.finish(); });
</script>
{#snippet edit(key: string)}{#if ui.api.ownLyrics && trackId}<Button variant="text" onclick={() => { if (trackId) ui.nav.sheet({ kind: 'lyricsEditor', trackId }); }}>{ui.t(key)}</Button>{/if}{/snippet}
<section class="lyrics" class:embedded data-motion-group="general" transition:motionTransition|global={{ group: 'general', enabled: !embedded }} aria-label={ui.t('lyrics.title')}>
  {#if !embedded}<header><IconButton icon="chevron-left" label={ui.t('nav.back')} onclick={() => ui.nav.back()} /><div><h1>{ui.t('lyrics.title')}</h1><p>{ui.track?.title} · {ui.track?.artist.name}</p></div><IconButton icon="close" size="s" label={ui.t('nav.close')} onclick={() => ui.nav.back()} /></header>{/if}
  {#if lyrics}<div class="tools"><button aria-pressed={bilingual} disabled={lyrics.language === target} title={lyrics.language === target ? ui.t('lyrics.sameLanguage') : undefined} onclick={() => ui.settings.set('showTranslation', !ui.settings.values.showTranslation)}>{ui.t('lyrics.translate')}</button>
    {#if lyrics.synced !== false}
      <div class="offset" class:changed={fit !== NO_FIT && (fit.shift !== 0 || fit.scale !== 1)}>
        {#each [-1, 1] as step}<IconButton icon={step < 0 ? 'chevron-left' : 'chevron-right'} size="s" style={`order: ${step < 0 ? 0 : 2}`} label={ui.t(step < 0 ? 'lyrics.earlier' : 'lyrics.later')} onpointerdown={event => { if (event.button === 0) { event.currentTarget.setPointerCapture(event.pointerId); hold(step * .1); } }} onpointerup={stopHold} onpointercancel={stopHold} onlostpointercapture={stopHold} oncontextmenu={event => event.preventDefault()} onclick={event => { if (!event.detail) nudge(step * .1); }} />{/each}
        <button class="value" style:order={1} title={ui.t('lyrics.reset')} aria-label={ui.t('lyrics.reset')} onclick={resetFit}><output>{offset > 0 ? '+' : ''}{offset.toFixed(1)}</output></button>
      </div>
    {/if}
    {#if bilingual && !translated.length && !translationFailed}<span role="status">{ui.t('lyrics.translating')}</span>{/if}
    {#if translationFailed}<span role="status">{ui.t('lyrics.noTranslation')}</span><button onclick={() => translationRetry++}>{ui.t('state.retry')}</button>{/if}
  </div>{/if}
  {#if loading}<div class="loading" role="status" aria-live="polite"><span class="loading-line"></span><p>{ui.t('lyrics.loading')}</p></div>
  {:else if lyrics && lyrics.synced === false}<div class="lyrics-scroll plain" bind:this={container}><div class="hint">{ui.t('lyrics.plainHint')}{@render edit('lyricsEdit.toTiming')}</div><div class="plain-text">{#each lyrics.lines as line, index}<p class:paired={bilingual} class:gap={!line.text}><span>{line.text || '\u00a0'}</span>{#if bilingual}<span>{translated[index] ?? ''}</span>{/if}</p>{/each}</div><p class="credit">{ui.t(lyrics.creditKey)}</p></div>
  {:else if lyrics}<div class="lyrics-scroll" use:motionElement={{ id: 'lyrics', parameters: ui.appearance.elements.lyrics }} bind:this={container}><div class="lyrics-body"><p class="hint">{ui.t('lyrics.seekHint')}</p>{#if start >= INTRO}<p class="countdown" class:waiting class:animated={motionEnabled} bind:this={countdown} aria-hidden="true" data-testid="lyrics-countdown">{#key wait}<span class="number">{waiting ? wait < 60 ? wait : formatTime(wait) : '\u00a0'}</span>{/key}{#if burst}<CountdownBurst onend={() => burst = false} />{/if}</p>{/if}<div class="lines" bind:this={linesElement}>{#each lyrics.lines as line, index}<button data-motion-group="lyrics" class:paired={bilingual} class:active={index === active} class:near={Math.abs(index - active) === 1} class:animated={motionEnabled} data-line={index} hidden={gone(index)} aria-current={index === active ? 'true' : undefined} onclick={() => seekLine(index, line.time)}><span>{#if index === active && smooth}{#each parts(line) as word}{word.text.match(/^\s*/)?.[0]}<span class="syllable">{word.text.trim()}<span class="word" aria-hidden="true"><span>{word.text.trim()}</span></span></span>{word.text.trim() ? word.text.match(/\s*$/)?.[0] : ''}{/each}{:else}{line.text}{/if}</span>{#if bilingual}<span>{translated[index] ?? ''}</span>{/if}</button>{/each}</div><p class="credit">{ui.t(lyrics.creditKey)}</p></div></div>{:else}<EmptyState title={ui.t(failed ? 'lyrics.failed' : 'lyrics.empty')} description={ui.t(failed ? 'lyrics.failedSub' : 'lyrics.emptySub')} icon="lyrics" />{#if trackId}<Button variant="text" class="retry" onclick={() => { if (trackId) retry = { trackId, count: (retry?.trackId === trackId ? retry.count : 0) + 1 }; }}>{ui.t('state.retry')}</Button><div class="add">{@render edit('lyricsEdit.add')}</div>{/if}{/if}
{#if !embedded}<Dock nav={!ui.sideNav} bar={layout.wide} />{/if}</section>
<style>
  .lyrics { container-type: inline-size; }
  .paired { display: grid; gap: var(--space-2); }
  @container (min-width: 640px) { .paired { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-4); }
  .tools button { min-height: var(--touch-size); padding-inline: var(--space-2); }
  .offset { display: inline-flex; align-items: center; border-radius: var(--radius-full); background: var(--color-surface-2); touch-action: none; user-select: none; -webkit-user-select: none; }
  .tools .offset button { min-width: var(--touch-size); padding-inline: 0; }
  .offset .value { min-width: calc(var(--touch-size) * 1.2); font-variant-numeric: tabular-nums; font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); }
  .offset.changed .value { color: var(--color-text); }
  .plain-text p { font-size: calc(var(--font-size-l) * var(--font-scale)); line-height: var(--line-height-body); color: var(--color-text); padding: 0 calc(var(--space-6) + var(--inset-left)); margin: 0 0 var(--space-1); }
  .plain-text p.gap { margin-bottom: var(--space-3); }
  .lyrics { --dock-left: 0px; }
  .lyrics.embedded { justify-content: center; position: relative; inset: auto; height: 100%; padding-top: calc(var(--inset-top) + var(--space-4)); background: transparent; --dock-height: 0px; }
  .lyrics.embedded .lyrics-scroll { scrollbar-width: none; padding-top: 30vh; padding-bottom: 40vh; }
  .lyrics.embedded .lyrics-scroll::-webkit-scrollbar { display: none; }
  .lyrics { position: absolute; inset: 0; display: flex; flex-direction: column; z-index: var(--z-player); background: var(--color-bg); padding-top: var(--inset-top); }
  header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-4) calc(var(--space-3) + var(--inset-right)) var(--space-4) calc(var(--space-3) + var(--inset-left)); border-bottom: var(--border-width) solid var(--color-border); }
  header > div { flex: 1; min-width: 0; text-align: center; }
  h1 { font-size: calc(var(--font-size-l) * var(--font-scale)); }
  header p { font-size: calc(var(--font-size-xs) * var(--font-scale)); color: var(--color-text-muted); margin-top: var(--space-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lyrics-scroll { position: relative; flex: 1; overflow-y: auto; overscroll-behavior: contain; overflow-anchor: none; padding: var(--space-6) calc(var(--space-6) + var(--inset-right)) calc(var(--dock-height) + var(--lyrics-scroll-padding)) calc(var(--space-6) + var(--inset-left)); scroll-padding-block: var(--lyrics-scroll-padding); }
  .loading { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-4); padding-bottom: var(--dock-height); color: var(--color-text-muted); }
  .loading-line { width: var(--cover-card); height: var(--space-1); border-radius: var(--radius-full); background: var(--color-surface-3); }
  .lyrics > :global(.retry) { margin: 0 auto; }
  .add { margin: 0 auto var(--dock-height); }
  .hint :global(.text-action) { margin-inline-start: var(--space-3); font-size: inherit; }
  .hint { color: var(--color-text-subtle); font-size: calc(var(--font-size-xs) * var(--font-scale)); margin-bottom: var(--space-8); text-align: start; }
  .lyrics-body { position: relative; display: flow-root; }
  .countdown { position: relative; margin: 0 0 var(--space-5); min-height: var(--touch-size); text-align: center; font-size: calc(var(--font-size-lyrics) * var(--font-scale) * 1.6); font-weight: var(--font-weight-bold); line-height: var(--lyrics-line-height); font-variant-numeric: tabular-nums; }
  .countdown:not(.waiting) .number { opacity: 0; }
  .number { display: inline-block; }
  .countdown.animated.waiting .number { animation: count var(--motion-lyrics-duration) var(--motion-lyrics-easing); }
  @keyframes count { from { opacity: .3; transform: scale(1.15); } }
  .lines { display: flex; flex-direction: column; gap: var(--space-5); }
  .lines button { position: relative; min-height: var(--touch-size); font-size: calc(var(--font-size-lyrics) * var(--font-scale)); font-weight: var(--font-weight-bold); line-height: var(--lyrics-line-height); letter-spacing: var(--letter-spacing-heading); text-align: start; color: var(--color-text); opacity: var(--opacity-muted); transform-origin: left center; }
  .lines button[hidden] { display: none; }
  .lines button.animated { transition-property: transform, opacity; transition-duration: var(--motion-lyrics-duration); transition-timing-function: var(--motion-lyrics-easing); }
  .lines button.animated.near { opacity: var(--lyrics-near-opacity, var(--opacity-muted)); }
  .lines button.active { opacity: 1; }
  .lines button.animated.active { transform: translateY(var(--lyrics-rise, 0px)) scale(var(--lyrics-scale, 1)); }
  .syllable { position: relative; display: inline-block; color: var(--color-text-muted); }
  .word { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .word > span { display: block; color: var(--color-text); }
  .credit { color: var(--color-text-subtle); font-size: calc(var(--font-size-xs) * var(--font-scale)); margin-top: var(--space-8); line-height: var(--line-height-body); }
</style>
