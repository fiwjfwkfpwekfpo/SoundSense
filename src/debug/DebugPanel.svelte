<script lang="ts">
  import { useModel } from '../ui/state/context.svelte';
  import { visibility } from '../ui/state/visibility.svelte';
  import Icon from '../ui/icons/Icon.svelte';
  import type { DiagnosticEntry } from '../core/diagnostics/diagnostics';
  import { blockMeta, blocksToText, buildBlocks, categorySetting, formatMs, logCategories, visibleBlocks } from './live-log';
  import type { LogText } from './live-log';
  const ui = useModel();
  const RENDER_MS = 350, corners = ['bottom-right', 'bottom-left', 'top-left', 'top-right'];
  let entries = $state.raw<readonly DiagnosticEntry[]>([]);
  let collapsed = $state(false), paused = $state(false), clearedId = $state(0);
  let element = $state<HTMLElement>(), drag = $state<{ x: number; y: number; dx: number; dy: number }>(), dragged = $state(false);
  let active = $derived(!collapsed && !paused && !visibility.hidden);
  let corner = $derived(corners.includes(String(ui.settings.values.debugPanelCorner)) ? String(ui.settings.values.debugPanelCorner) : corners[0]!);
  let shown = $derived(new Set(logCategories.filter(category => ui.settings.values[categorySetting(category)] === true)));
  const words: LogText = {
    t: (key, params) => ui.t(key, params), get locale() { return ui.locale; },
    service(id) {
      if (id === 'cache') return ui.t('debugPanel.cache');
      const lyrics = ui.api.extensions.lyrics.get(id)?.titleKey, key = lyrics && !ui.api.extensions.sources.get(id) ? lyrics : `source.${id}`, name = ui.t(key);
      return name === key ? id : name.replace(/^(?:Текст|Lyrics):\s*/, '');
    },
  };
  let blocks = $derived(visibleBlocks(buildBlocks(entries.filter(entry => entry.id > clearedId), words), shown));
  $effect(() => {
    const log = ui.api.diagnostics;
    if (!active || !log) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The journal also keeps earlier launches: their runs would mix with the current ones.
    const read = () => { timer = undefined; entries = log.getSnapshot().filter(entry => Date.parse(entry.at) >= performance.timeOrigin); };
    read();
    const unsubscribe = log.subscribe(() => { timer ??= setTimeout(read, RENDER_MS); });
    return () => { unsubscribe(); clearTimeout(timer); };
  });
  function clear() { clearedId = ui.api.diagnostics?.getSnapshot().at(-1)?.id ?? 0; }
  async function copy() {
    try { await navigator.clipboard.writeText(blocksToText(blocks, words)); ui.notify('debugPanel.copied'); }
    catch { ui.notify('debugPanel.copyFailed'); }
  }
  const place = (value: string) => ui.settings.set('debugPanelCorner', value);
  function dragStart(event: PointerEvent) { dragged = false; drag = { x: event.clientX, y: event.clientY, dx: 0, dy: 0 }; (event.currentTarget as Element).setPointerCapture(event.pointerId); }
  function dragMove(event: PointerEvent) {
    if (!drag) return;
    drag = { ...drag, dx: event.clientX - drag.x, dy: event.clientY - drag.y };
    if (Math.hypot(drag.dx, drag.dy) > 6) dragged = true;
  }
  function dragEnd(event: PointerEvent) {
    const area = element?.parentElement?.getBoundingClientRect();
    if (dragged && area) place(`${event.clientY < area.top + area.height / 2 ? 'top' : 'bottom'}-${event.clientX < area.left + area.width / 2 ? 'left' : 'right'}`);
    drag = undefined;
  }
  function nextCorner() { if (!dragged) place(corners[(corners.indexOf(corner) + 1) % corners.length]!); dragged = false; }
  let tracing = $derived(!!ui.trace?.hud && (ui.trace.clock || ui.trace.beat));
</script>
<aside bind:this={element} class="debug-panel" class:collapsed class:covering={!!ui.nav.overlay} class:tracing class:recording={ui.profiler?.recording} data-corner={corner} data-testid="debug-panel" aria-label={ui.t('debugPanel.name')} style:transform={drag && dragged ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined}>
  <header>
    <button class="grip" aria-label={ui.t('debugPanel.move')} onpointerdown={dragStart} onpointermove={dragMove} onpointerup={dragEnd} onpointercancel={() => drag = undefined} onclick={nextCorner}><Icon name="grip" size="s" />{ui.t('debugPanel.name')}</button>
    {#if !collapsed}
      <button aria-label={ui.t(paused ? 'debugPanel.resume' : 'debugPanel.pause')} aria-pressed={paused} onclick={() => paused = !paused}><Icon name={paused ? 'play' : 'pause'} size="s" /></button>
      <button aria-label={ui.t('debugPanel.copy')} onclick={copy}><Icon name="share" size="s" /></button>
      <button aria-label={ui.t('debugPanel.clear')} onclick={clear}><Icon name="close" size="s" /></button>
    {/if}
    <button aria-label={ui.t(collapsed ? 'debugPanel.expand' : 'debugPanel.collapse')} aria-expanded={!collapsed} onclick={() => collapsed = !collapsed}><Icon name={collapsed ? 'up' : 'down'} size="s" /></button>
  </header>
  {#if !collapsed}<div class="log">
    {#each blocks as block (block.id)}<section data-category={block.category} data-state={block.state}>
      <h3><span>{block.title}</span><b>{blockMeta(block, words)}</b></h3>
      {#each block.lines as line (line.key)}<p data-state={line.state}><span class="name">{line.name}</span><span class="text">{line.text}</span><span class="time">{formatMs(line.ms, words)}</span></p>{/each}
    </section>{:else}<p>{ui.t('debugPanel.empty')}</p>{/each}
  </div>{/if}
</aside>
<style>
  .debug-panel { --edge: var(--space-2); position: absolute; z-index: calc(var(--z-toast) - 1); display: flex; flex-direction: column; width: min(440px, calc(100% - var(--inset-left) - var(--inset-right) - var(--edge) * 2)); max-height: 40%; overflow: hidden; pointer-events: none; border: var(--border-width) solid var(--color-border); border-radius: var(--radius-s); background: color-mix(in srgb, var(--color-bg) 88%, transparent); color: var(--color-text); font-size: calc(var(--font-size-xs) * var(--font-scale)); line-height: 1.4; font-variant-numeric: tabular-nums; }
  .debug-panel.collapsed { width: auto; }
  [data-corner$='right'] { right: calc(var(--inset-right) + var(--edge)); }
  [data-corner$='left'] { left: calc(var(--side-nav-width, 0px) + var(--inset-left) + var(--edge)); }
  .covering[data-corner$='left'] { left: calc(var(--inset-left) + var(--edge)); }
  [data-corner^='top'] { top: calc(var(--inset-top) + var(--edge)); }
  .recording[data-corner^='top'] { top: calc(var(--inset-top) + var(--touch-size) + var(--edge) * 2); }
  .tracing[data-corner^='top'] { top: calc(var(--inset-top) + var(--touch-size) * 3); }
  /* The header stays put while the log above it grows. */
  [data-corner^='bottom'] { bottom: calc(max(var(--dock-height), var(--inset-bottom)) + var(--edge)); flex-direction: column-reverse; }
  header { display: flex; flex: none; pointer-events: auto; background: color-mix(in srgb, var(--color-surface-2) 85%, transparent); }
  button { display: grid; place-items: center; min-width: 34px; min-height: 30px; border: 0; color: var(--color-text-muted); }
  button:hover, button[aria-pressed='true'] { color: var(--color-accent); }
  button:focus-visible { outline-offset: calc(var(--focus-width) * -1); }
  .grip { display: flex; flex: 1; align-items: center; gap: var(--space-2); padding: 0 var(--space-2); cursor: grab; touch-action: none; user-select: none; }
  button :global(svg) { width: 14px; height: 14px; }
  .log { min-height: 0; overflow: hidden; padding: var(--space-1) var(--space-2); }
  section + section { margin-top: var(--space-1); }
  h3, p { display: flex; gap: var(--space-2); margin: 0; font: inherit; white-space: nowrap; }
  h3 { justify-content: space-between; }
  h3 span { font-weight: var(--font-weight-semibold); }
  h3 span, h3 b, p span { overflow: hidden; text-overflow: ellipsis; }
  h3 b { flex: 0 1 auto; max-width: 60%; font-weight: inherit; color: var(--color-text-muted); }
  p { padding-left: var(--space-3); color: var(--color-text-muted); }
  .name { flex: 0 1 auto; max-width: 48%; }
  .text { flex: 1 1 0; }
  [data-category='search'] .name, [data-category='load'] .name, [data-category='lyrics'] .name { flex: 0 0 13ch; }
  [data-category='net'] .name { flex: 1 1 0; max-width: none; }
  [data-category='net'] .text { flex: none; }
  .time { flex: none; }
  p[data-state='ok'] .name, p[data-state='ok'] .time { color: var(--color-text); }
  p[data-state='error'], section[data-state='error'] h3 b { color: var(--color-danger); }
</style>
