<script lang="ts">
  import { formatTime } from '../core/format';
  import type { Mix } from '../core/dj/mix';
  import { useModel } from '../ui/state/context.svelte';
  import { visibility } from '../ui/state/visibility.svelte';
  import Icon from '../ui/icons/Icon.svelte';
  /** What the DJ mode is busy with, the transition it has ready and the ones already played. */
  const ui = useModel(), dj = ui.api.dj!;
  let report = $state.raw(dj.report()), collapsed = $state(false);
  $effect(() => { if (visibility.hidden || collapsed) return; const timer = setInterval(() => report = dj.report(), 500); return () => clearInterval(timer); });
  const title = (id?: string) => id ? ui.api.library.getTrack(id)?.title ?? id : '';
  const facts = (mix: Mix) => ui.t('djPanel.facts', { seconds: Math.round(mix.seconds), bpm: Math.round(60 / mix.beat), stretch: `${mix.ratio >= 1 ? '-' : '+'}${Math.abs((1 / mix.ratio - 1) * 100).toFixed(1)}` });
  let current = $derived(ui.player?.trackId ?? ''), next = $derived(ui.player?.queue[(ui.player?.currentIndex ?? -1) + 1]?.trackId ?? '');
  let ready = $derived(report.activity === 'ready' ? dj.plan(current, next) : null);
  let mixing = $derived(!!ui.player?.crossfade?.beats);
  const replay = (from: string, to: string) => { if (!dj.replay(from, to)) ui.notify('djPanel.gone'); };
</script>
<aside class="dj-panel" data-testid="dj-panel" data-activity={report.activity} aria-label={ui.t('setting.dj')}>
  <button class="head" aria-expanded={!collapsed} onclick={() => collapsed = !collapsed}><span>{ui.t('settings.dj')}</span><Icon name={collapsed ? 'down' : 'up'} size="s" /></button>
  {#if !collapsed}
    <p class:accent={mixing || !!ready}>{mixing ? ui.t('dj.mixing') : ui.t(`djPanel.${report.activity}`, { title: title(report.trackId) })}</p>
    {#if report.waiting && report.activity !== 'repeat'}<p class="dim">{ui.t(ui.player?.shuffle ? 'djPanel.known' : 'djPanel.ordered', { known: report.known, waiting: report.waiting, choice: report.choice })}</p>{/if}
    {#if ready && !mixing}<div class="item"><div><strong>{title(next)}</strong><span>{formatTime(ready.at)} · {facts(ready)}</span></div><button onclick={() => replay(current, next)}>{ui.t('djPanel.jump')}</button></div>{/if}
    {#if report.mixes.length}<p class="dim">{ui.t('djPanel.played')}</p>
      <div class="list">{#each report.mixes as item (item.at)}<div class="item"><div><strong>{title(item.from)} → {title(item.to)}</strong><span>{formatTime(item.mix.at)} · {facts(item.mix)}</span></div><button onclick={() => replay(item.from, item.to)}>{ui.t('djPanel.replay')}</button></div>{/each}</div>{/if}
  {/if}
</aside>
<style>
  .dj-panel { position: absolute; z-index: calc(var(--z-toast) - 1); top: calc(var(--inset-top) + var(--touch-size)); right: calc(var(--inset-right) + var(--space-2)); display: grid; gap: var(--space-2); width: min(320px, calc(100% - var(--space-4))); max-height: 50%; overflow: auto; padding: var(--space-2) var(--space-3) var(--space-3); border-radius: var(--radius-m); background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); box-shadow: var(--shadow-nav); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  .head { display: flex; justify-content: space-between; align-items: center; min-height: 28px; font-weight: var(--font-weight-semibold); }
  p { margin: 0; overflow-wrap: anywhere; }
  .dim, .item span { color: var(--color-text-muted); }
  .accent { color: var(--color-accent); }
  .list { display: grid; gap: var(--space-2); }
  .item { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
  .item div { display: grid; min-width: 0; }
  .item strong, .item span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item button { flex: none; min-height: 32px; padding: 0 var(--space-3); border-radius: var(--radius-full); background: var(--color-surface-3); }
  .item button:hover { background: var(--color-accent); color: var(--color-on-accent); }
</style>
