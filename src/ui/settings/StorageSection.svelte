<script lang="ts">
  import Button from '../components/common/Button.svelte';
  import { useModel } from '../state/context.svelte';
  import SettingRow from './SettingRow.svelte';
  import SettingsSection from './SettingsSection.svelte';
  /** Space taken on the device and the ways to free it. */
  let { flash = '' }: { flash?: string } = $props();
  const ui = useModel();
  let waves = $state<{ bytes: number; count: number } | null>(null), clearing = $state<'cache' | 'waves'>();
  $effect(() => { void ui.api.waveCache?.getStats().then(value => waves = value).catch(() => {}); });
  // Listened-to cache is everything stored automatically; downloads are what the user saved.
  let usage = $derived.by(() => {
    const entries = ui.offlineState?.entries.filter(entry => entry.state === 'complete') ?? [];
    const auto = entries.filter(entry => entry.manual === false), manual = entries.filter(entry => entry.manual !== false);
    return { cached: auto.reduce((sum, entry) => sum + entry.bytes, 0), cachedCount: auto.length, saved: manual.reduce((sum, entry) => sum + entry.bytes, 0), savedCount: manual.length };
  });
  function size(bytes: number) {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} ${ui.t('common.gb')}`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} ${ui.t('common.mb')}`;
    return `${Math.round(bytes / 1024)} ${ui.t('common.kb')}`;
  }
  async function dropWaves() {
    if (!ui.api.waveCache) return;
    await ui.api.waveCache.clear(); waves = await ui.api.waveCache.getStats();
  }
  async function dropTracks() {
    const offline = ui.api.offline; if (!offline) return;
    const liked = new Set((ui.library?.tracks ?? []).filter(track => track.liked).map(track => track.id));
    const ids = offline.getSnapshot().entries.filter(entry => entry.manual === false && !liked.has(entry.id)).map(entry => entry.id);
    for (let i = 0; i < ids.length; i += 20) await Promise.all(ids.slice(i, i + 20).map(id => offline.remove(id)));
  }
  async function clear(what: 'cache' | 'waves') {
    if (clearing) return;
    clearing = what;
    try { if (what === 'cache') await dropTracks(); await dropWaves(); ui.notify(what === 'cache' ? 'cache.cleared' : 'wave.cacheCleared'); }
    catch { ui.notify('wave.cacheError'); }
    finally { clearing = undefined; }
  }
</script>
{#if ui.api.offline}<SettingsSection search="offlineCache" flash={flash === 'offlineCache'}>
  <SettingRow label={ui.t('cache.used')} hint={ui.t('cache.breakdown', { cached: size(usage.cached), cachedCount: usage.cachedCount, saved: size(usage.saved), savedCount: usage.savedCount, waves: size(waves?.bytes ?? 0) })}><output class="usage">{size(usage.cached + usage.saved + (waves?.bytes ?? 0))}</output></SettingRow>
  <SettingRow label={ui.t('cache.clear')} hint={ui.t('cache.clearHint')}><Button variant="secondary" disabled={!!clearing} onclick={() => clear('cache')}>{ui.t('settings.clear')}</Button></SettingRow>
</SettingsSection>{/if}
{#if ui.api.waveCache}<SettingsSection search="waveCache" flash={flash === 'waveCache'}>
  <SettingRow label={ui.t('wave.cache')} hint={ui.t('wave.cacheHint', { count: waves?.count ?? 0, size: ((waves?.bytes ?? 0) / 1024).toFixed(1) })}><Button variant="secondary" disabled={!!clearing} onclick={() => clear('waves')}>{ui.t('settings.clear')}</Button></SettingRow>
</SettingsSection>{/if}
<style>
  .usage { font-size: calc(var(--font-size-s) * var(--font-scale)); font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
