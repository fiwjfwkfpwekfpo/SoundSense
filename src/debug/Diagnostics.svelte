<script lang="ts">
  import { onMount } from 'svelte';
  import { useModel } from '../ui/state/context.svelte';
  import type { DiagnosticEntry } from '../core/diagnostics/diagnostics';
  import { errorDetails } from '../core/diagnostics/diagnostics';
  import Button from '../ui/components/common/Button.svelte';
  import Icon from '../ui/icons/Icon.svelte';
  import { countFrameRequests, readResources } from './resources';
  import NetworkPanel from './NetworkPanel.svelte';
  import Select from '../ui/components/common/Select.svelte';
  import ScreenHeader from '../ui/components/common/ScreenHeader.svelte';
  import SwitchRow from '../ui/components/common/SwitchRow.svelte';
  const ui = useModel();
  let entries = $state.raw<readonly DiagnosticEntry[]>(ui.api.diagnostics?.getSnapshot() ?? []), busy = $state(false);
  let errorsOnly = $state(false), scope = $state(''), query = $state('');
  const scopes = $derived([...new Set(entries.map(entry => entry.scope))].sort());
  const visible = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    return [...entries].reverse().filter(entry => (!errorsOnly || entry.level !== 'info') && (!scope || entry.scope === scope) && (!needle || `${entry.scope} ${entry.event} ${JSON.stringify(entry.data)}`.toLowerCase().includes(needle))).slice(0, 100);
  });
  let resources = $state.raw(readResources()), frameRequests = $state<number>(), counting = $state(false);
  async function refreshResources() { counting = true; frameRequests = await countFrameRequests(); resources = readResources(); counting = false; }
  let statsState = $state(ui.api.stats?.inspect());
  onMount(() => ui.api.stats?.subscribe(() => statsState = ui.api.stats?.inspect()));
  async function exportStats() {
    if (!ui.api.stats || busy) return; busy = true;
    try { ui.api.stats.flush(); const result = await ui.api.files.saveJson(`SoundSense-stats-${new Date().toISOString().slice(0,10)}.json`, ui.api.stats.exportJson(), 'diagnostics'); if (result === 'saved') ui.notify('diagnostics.exportSaved'); }
    catch (error) { ui.api.diagnostics?.record('stats', 'export.failed', errorDetails(error), 'error'); ui.notify('diagnostics.exportFailed'); }
    finally { busy = false; }
  }
  onMount(() => ui.api.diagnostics?.subscribe(value => entries = value));
  async function exportLog() {
    if (!ui.api.diagnostics || busy) return; busy = true;
    try {
      ui.trace?.flush();
      const text = await ui.api.diagnostics.export();
      const result = await ui.api.files.saveJson(`SoundSense-diagnostics-${new Date().toISOString().slice(0,10)}.json`, text, 'diagnostics');
      if (result === 'saved') ui.notify('diagnostics.exportSaved');
    }
    catch (error) { ui.api.diagnostics.record('diagnostics', 'export.failed', errorDetails(error), 'error'); ui.notify('diagnostics.exportFailed'); }
    finally { busy = false; }
  }
</script>
<section class="screen" aria-label={ui.t('diagnostics.title')}>
  <ScreenHeader title={ui.t('diagnostics.title')} />
  <p class="hint">{ui.t('diagnostics.hint')}</p>
  <NetworkPanel />
  <section class="profile" data-profiler><h2>{ui.t('profile.title')}</h2><p class="hint">{ui.t('profile.hint')}</p>
    {#if ui.profiler?.recording}<Button wide onclick={() => { const summary = ui.profiler?.stop(); if (summary) ui.notify('profile.saved', { p95: summary.p95, janky: summary.janky }); }}>{ui.t('profile.stop')}</Button>
    {:else}<Button wide onclick={() => { ui.profiler?.start(); ui.notify('profile.started'); ui.nav.back(); }}>{ui.t('profile.start')}</Button>{/if}</section>
  {#if ui.trace}{@const trace = ui.trace}<section class="profile" data-trace><h2>{ui.t('trace.title')}</h2><p class="hint">{ui.t('trace.hint')}</p>
    <SwitchRow label={ui.t('trace.clock')} checked={trace.clock} onchange={value => trace.set('clock', value)} />
    <SwitchRow label={ui.t('trace.beat')} checked={trace.beat} onchange={value => trace.set('beat', value)} />
    <SwitchRow label={ui.t('trace.hud')} checked={trace.hud} onchange={value => trace.set('hud', value)} /></section>{/if}
  <section class="profile" data-resources><h2>{ui.t('resources.title')}</h2><p class="hint">{ui.t('resources.hint')}</p>
    <p class="hint">{ui.t('resources.page', { dom: resources.dom, images: resources.images, heap: resources.heapMb ?? '—' })}<br />{ui.t('resources.canvases', { count: resources.canvases, size: resources.canvasMb })}<br />{ui.t('resources.motion', { animations: resources.animations, playing: resources.videosPlaying, videos: resources.videos })}{#if resources.animated}<br />{resources.animated}{/if}{#if frameRequests !== undefined}<br />{ui.t('resources.frames', { count: frameRequests })}{/if}</p>
    <Button wide variant="secondary" disabled={counting} onclick={refreshResources}>{ui.t('statsDebug.refresh')}</Button></section>
  {#if statsState}<section class="profile" data-stats><h2>{ui.t('statsDebug.title')}</h2><p class="hint">{ui.t('statsDebug.state', { rows: statsState.rows, months: statsState.months.length })}<br />{ui.t('statsDebug.remote', { rows: statsState.remoteRows, days: statsState.remoteDays })}{#if statsState.open}<br />{ui.t('statsDebug.open', { track: ui.api.library.getTrack(statsState.open.trackId)?.title ?? statsState.open.trackId, heard: statsState.open.heard })}{/if}</p>
    <div class="actions"><Button wide variant="secondary" onclick={() => statsState = ui.api.stats?.inspect()}>{ui.t('statsDebug.refresh')}</Button><Button wide variant="secondary" disabled={busy} onclick={exportStats}>{ui.t('statsDebug.export')}</Button></div></section>{/if}
  <div class="actions"><Button wide disabled={busy} onclick={exportLog}>{ui.t(busy ? 'diagnostics.exporting' : 'diagnostics.export')}</Button><Button wide variant="secondary" onclick={() => ui.api.diagnostics?.clear()}>{ui.t('diagnostics.clear')}</Button></div>
  <div class="filters"><SwitchRow label={ui.t('diagnostics.errorsOnly')} checked={errorsOnly} onchange={value => errorsOnly = value} />
    <div class="find"><label class="search-field"><Icon name="search" size="s" /><input bind:value={query} placeholder={ui.t('diagnostics.search')} aria-label={ui.t('diagnostics.search')} /></label>
      <Select label={ui.t('diagnostics.scope')} value={scope} options={[{ value: '', label: ui.t('diagnostics.allScopes') }, ...scopes.map(value => ({ value, label: value }))]} onchange={value => scope = value} /></div></div>
  <p class="count">{ui.t('diagnostics.count', { count: entries.length })}</p>
  <div class="entries">{#each visible as entry (entry.id)}<article data-level={entry.level}><header><strong>{entry.scope} · {entry.event}</strong><time>{new Date(entry.at).toLocaleTimeString(ui.locale)}</time></header><pre>{JSON.stringify(entry.data, null, 2)}</pre></article>{/each}</div>
  {#if !visible.length}<p class="hint">{ui.t('diagnostics.empty')}</p>{/if}
</section>
<style>
  .profile { margin: var(--space-4) 0 var(--space-6); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-m); background: var(--color-surface-1); }
  .profile h2 { font-size: calc(var(--font-size-l) * var(--font-scale)); }
  .hint, .count { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); margin: var(--space-4) 0; }
  .screen { --content-width: var(--form-width); }
  .actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--space-3); }
  .filters { margin-top: var(--space-4); }
  .find { display: flex; gap: var(--space-2); align-items: center; margin-top: var(--space-2); }
  .find .search-field { flex: 1; min-width: 0; min-height: var(--touch-size); background: var(--color-surface-1); }
  .entries { display: grid; gap: var(--space-3); }
  article { padding: var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-m); background: var(--color-surface-1); }
  article[data-level='error'] { border-color: var(--color-danger); }
  article header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-2); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  time { color: var(--color-text-muted); }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: calc(var(--font-size-xs) * var(--font-scale)); color: var(--color-text-muted); margin-top: var(--space-2); }
</style>
