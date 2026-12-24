<script lang="ts">
  import { isNew, noteFeatures } from '../../state/new-badges';
  import { useModel } from '../../state/context.svelte';
  import { scenarios } from '../../../core/system/environment';
  import Button from '../../components/common/Button.svelte';
  import Select from '../../components/common/Select.svelte';
  import { motion } from '../../appearance/motion/runtime';
  import AppearanceControl from '../../appearance/AppearanceControl.svelte';
  import { APP_VERSION } from '../../../core/updates/version';
  import { onMount } from 'svelte';
  import type { PlaybackPowerState } from '../../../core/api';
  import YandexAccount from '../../settings/YandexAccount.svelte';
  import SyncSection from '../../settings/SyncSection.svelte';
  import Icon from '../../icons/Icon.svelte';
  import type { IconName } from '../../icons/Icon.svelte';
  import type { PluginSettingTab } from '../../../core/plugins/types';
  import { isDesktop } from '../../../platform/system/desktop';
  import { methodsInOrder } from '../../../core/lyrics/lyrics-tools';
  const ui = useModel();
  let methods = $derived(methodsInOrder(ui.settings.values.translationOrder));
  function moveMethod(index: number, step: number) {
    const next = [...methods];
    [next[index], next[index + step]] = [next[index + step]!, next[index]!];
    ui.settings.set('translationOrder', next.join(','));
  }
  type SettingsTab = PluginSettingTab | 'debug';
  const pluginSettings = ui.api.plugins ? import('../../settings/PluginSettings.svelte') : undefined;
  let developer = $state(false); let taps = 0;
  // Tabs: each built-in settings section belongs to one tab; plugins pick a tab for their settings.
  const tabs: { id: SettingsTab; icon: IconName }[] = [
    { id: 'appearance', icon: 'sun' }, { id: 'playback', icon: 'play' }, { id: 'sound', icon: 'sliders' }, { id: 'sources', icon: 'music' },
    { id: 'sync', icon: 'share' }, { id: 'storage', icon: 'download' }, { id: 'app', icon: 'settings' }, { id: 'debug', icon: 'bell' },
  ];
  const tabOf: Record<string, SettingsTab> = { appearance: 'appearance', home: 'appearance', library: 'appearance', playback: 'playback', sound: 'sound', sources: 'sources', lyrics: 'playback', files: 'storage', offline: 'storage', sync: 'sync', updates: 'app', plugins: 'app', debug: 'debug' };
  const groups: { id: string; tabs: SettingsTab[] }[] = [
    { id: 'look', tabs: ['appearance', 'playback'] }, { id: 'music', tabs: ['sound', 'sources', 'sync'] }, { id: 'system', tabs: ['storage', 'app', 'debug'] },
  ];
  const iconOf = Object.fromEntries(tabs.map(item => [item.id, item.icon])) as Record<SettingsTab, IconName>;
  // Search also finds items that are not schema settings.
  const extras: { key: string; label: string; tab: SettingsTab }[] = [
    { key: 'background', label: 'background.title', tab: 'playback' }, { key: 'soundPresets', label: 'settings.soundPresets', tab: 'sound' },
    { key: 'lyricsSources', label: 'lyricsSources.title', tab: 'playback' }, { key: 'lyricsMethods', label: 'lyrics.methods', tab: 'playback' }, { key: 'yandex', label: 'source.ya', tab: 'sources' },
    { key: 'waveCache', label: 'wave.cache', tab: 'storage' }, { key: 'offlineCache', label: 'cache.clear', tab: 'storage' },
    { key: 'updates', label: 'update.title', tab: 'app' }, { key: 'import', label: 'import.title', tab: 'app' }, { key: 'reset', label: 'settings.reset', tab: 'app' }, { key: 'diagnostics', label: 'diagnostics.title', tab: 'debug' },
  ];
  let tab = $state<SettingsTab>((ui.nav.view.settingsTab as SettingsTab) ?? 'appearance');
  let opened = $state(Boolean(ui.nav.view.settingsOpen));
  $effect(() => { ui.nav.view.settingsTab = tab; ui.nav.view.settingsOpen = opened; });
  let width = $state(typeof window === 'undefined' ? 0 : window.innerWidth);
  let wide = $derived(width >= 600);
  let direction = $state<'forward' | 'back'>('forward');
  let query = $state(''), flash = $state('');
  const matches = (text: string, value: string) => text.toLocaleLowerCase().includes(value);
  let sections = $derived(ui.contributions('settingsSections').filter(section => ui.settingDefinitions.some(definition => definition.section === section.section && !definition.hidden)));
  const isDebugRow = (key: string) => key === 'debugPanel' || key.startsWith('debugShow');
  let definitions = $derived(ui.settingDefinitions.filter(definition => (definition.key !== 'waveCacheLimit' || !!ui.api.waveCache) && (definition.section !== 'offline' || !!ui.api.offline) && (definition.key !== 'wifiOnly' || !isDesktop()) && (!isDebugRow(definition.key) || !!ui.debug && (definition.key === 'debugPanel' || ui.settings.values.debugPanel === true))));
  let needle = $derived(query.trim().toLocaleLowerCase());
  let foundTabs = $derived(tabs.map(item => item.id).filter(id => !needle || matches(ui.t(`settings.tab.${id}`), needle) || matches(ui.t(`settings.tab.${id}.hint`), needle)));
  let foundSettings = $derived(needle ? [
    ...definitions.filter(definition => !definition.hidden && (matches(ui.t(definition.label), needle) || (definition.hint && matches(ui.t(definition.hint), needle)))).map(definition => ({ key: definition.key, label: definition.label, tab: tabOf[definition.section] ?? 'app' })),
    ...extras.filter(item => matches(ui.t(item.label), needle)),
  ].slice(0, 30) : []);
  function openTab(id: SettingsTab, key?: string) {
    direction = 'forward'; tab = id; opened = true;
    if (!wide) ui.nav.scrollElement?.scrollTo({ top: 0 });
    if (key) setTimeout(() => {
      const target = document.querySelector(`[data-search="${key}"]`);
      if (!target) return;
      target.scrollIntoView({ block: 'center', behavior: 'smooth' }); flash = key; setTimeout(() => { if (flash === key) flash = ''; }, 1600);
    }, 60);
  }
  function closeTab() { direction = 'back'; opened = false; query = ''; }
  onMount(() => ui.nav.onBack({ can: () => !wide && opened && ui.nav.state.route.name === 'settings', run: closeTab }));
  let swipe: { x: number; y: number } | null = null;
  function swipeStart(event: PointerEvent) { swipe = !wide && opened && !(event.target as Element).closest('input, select, textarea, [role="slider"]') ? { x: event.clientX, y: event.clientY } : null; }
  function swipeEnd(event: PointerEvent) { if (swipe && event.clientX - swipe.x > 80 && Math.abs(event.clientY - swipe.y) < 50) closeTab(); swipe = null; }
  // Items shown for the first time on this device are marked new (see new-badges.ts).
  $effect.pre(() => { noteFeatures([...definitions.filter(definition => !definition.hidden && !isDebugRow(definition.key)).map(definition => definition.key), ...(ui.api.plugins ? ['screen.plugins'] : []), 'lyricsOrder']); });
  let waveStats = $state<{ bytes: number; count: number } | null>(null), clearingWaves = $state(false);
  let powerState = $state<PlaybackPowerState>();
  onMount(() => {
    const power = ui.api.playbackPower; if (!power) return;
    void power.getStatus().then(value => powerState = value).catch(() => {});
    return power.subscribe(value => powerState = value);
  });
  $effect(() => { if (ui.api.waveCache) void ui.api.waveCache.getStats().then(value => waveStats = value).catch(() => {}); });
  // Lyrics providers: the order breaks ties between equally precise texts; each can be turned off.
  let lyricsRevision = $state(0);
  onMount(() => ui.api.extensions.events.on('registry:change', value => { if (value.registry === 'lyrics') lyricsRevision++; }));
  let lyricsProviders = $derived.by(() => { void lyricsRevision; void ui.settings.values.lyricsOrder; return ui.api.extensions.lyrics.ordered(); });
  function saveLyrics(list: readonly { id: string; enabled: boolean }[]) { ui.settings.set('lyricsOrder', list.map(item => `${item.enabled ? '' : '-'}${item.id}`).join(',')); }
  function moveLyrics(index: number, step: -1 | 1) {
    const list = lyricsProviders.map(item => ({ id: item.provider.id, enabled: item.enabled })), target = index + step;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target]!, list[index]!]; saveLyrics(list);
  }
  function toggleSetting(key: string) {
    ui.settings.set(key, !ui.settings.values[key]);
  }
  function restartInterface() {
    try { sessionStorage.setItem('ss_settings_after_reload', tab); } catch { /* Optional navigation state. */ }
    void ui.api.restartInterface?.();
  }
  function toggleLyrics(index: number) { saveLyrics(lyricsProviders.map((item, i) => ({ id: item.provider.id, enabled: i === index ? !item.enabled : item.enabled }))); }
  const providerName = (key: string) => { const text = ui.t(key); return text.replace(/^(?:Текст|Lyrics):\s*/, ''); };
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
  let clearingCache = $state(false);
  async function clearCache() {
    const offline = ui.api.offline; if (!offline || clearingCache) return;
    clearingCache = true;
    try {
      const liked = new Set((ui.library?.tracks ?? []).filter(track => track.liked).map(track => track.id));
      const ids = offline.getSnapshot().entries.filter(entry => entry.manual === false && !liked.has(entry.id)).map(entry => entry.id);
      for (let i = 0; i < ids.length; i += 20) await Promise.all(ids.slice(i, i + 20).map(id => offline.remove(id)));
      if (ui.api.waveCache) { await ui.api.waveCache.clear(); waveStats = await ui.api.waveCache.getStats(); }
      ui.notify('cache.cleared');
    } catch { ui.notify('wave.cacheError'); }
    finally { clearingCache = false; }
  }
  async function clearWaves() {
    if (!ui.api.waveCache || clearingWaves) return;
    clearingWaves = true;
    try { await ui.api.waveCache.clear(); waveStats = await ui.api.waveCache.getStats(); ui.notify('wave.cacheCleared'); }
    catch { ui.notify('wave.cacheError'); }
    finally { clearingWaves = false; }
  }

</script>
<section class="screen" aria-label={ui.t('nav.settings')} bind:clientWidth={width} onpointerdown={swipeStart} onpointerup={swipeEnd} onpointercancel={() => swipe = null}>
  <header class="screen-header" class:stacked={!wide && opened}>{#if !wide && opened}<button class="back" data-testid="settings-back" onclick={closeTab}><Icon name="chevron-left" size="s" /><span>{ui.t('nav.settings')}</span></button>{/if}<h1 class="screen-title" data-testid={!wide && opened ? 'settings-title' : undefined}>{!wide && opened ? ui.t(`settings.tab.${tab}`) : ui.t('nav.settings')}</h1></header>
  <div class="layout" class:wide>
  {#if wide || !opened}<nav class="menu" class:list={!wide} class:back-in={!wide && direction === 'back'}>
    <label class="search"><Icon name="search" size="s" /><input type="search" bind:value={query} placeholder={ui.t('settings.search')} aria-label={ui.t('settings.search')} /></label>
    <div role="tablist" aria-orientation="vertical" aria-label={ui.t('nav.settings')}>
    {#each groups as group}{@const items = group.tabs.filter(id => foundTabs.includes(id))}{#if items.length}
      <div class="group-title">{ui.t(`settings.group.${group.id}`)}</div>
      <div class="items">{#each items as id}<button role="tab" aria-label={ui.t(`settings.tab.${id}`)} aria-selected={wide && tab === id} class:active={wide && tab === id} onclick={() => openTab(id)}><span class="tile"><Icon name={iconOf[id]} size="s" /></span><span class="name">{ui.t(`settings.tab.${id}`)}{#if !wide}<small>{ui.t(`settings.tab.${id}.hint`)}</small>{/if}</span>{#if !wide}<Icon name="chevron-right" size="s" />{/if}</button>{/each}</div>
    {/if}{/each}
    </div>
    {#if foundSettings.length}<div class="group-title">{ui.t('settings.found')}</div><div class="items found">{#each foundSettings as item (item.tab + item.key)}<button onclick={() => openTab(item.tab, item.key)}><span class="name">{ui.t(item.label)}<small>{ui.t(`settings.tab.${item.tab}`)}</small></span><Icon name="chevron-right" size="s" /></button>{/each}</div>{/if}
    {#if needle && !foundTabs.length && !foundSettings.length}<p class="empty">{ui.t('settings.searchEmpty')}</p>{/if}
  </nav>{/if}
  {#if wide || opened}<div class="content" class:push={!wide} use:motion={{ group: 'general', key: tab }}>{#if wide}<h2 class="tab-title" data-testid="settings-title">{ui.t(`settings.tab.${tab}`)}</h2>{/if}<div class="tab-hint">{ui.t(`settings.tab.${tab}.hint`)}</div>
  {#if tab === 'playback' && ui.api.playbackPower}<section class="settings-section" class:flash={flash === 'background'} data-search="background"><div class="group"><div class="setting action"><div class="setting-label"><span class="label">{ui.t('background.title')}<small class="setting-hint">{ui.t(powerState?.unrestricted ? 'background.unrestricted' : 'background.restricted')}</small></span></div><Button variant="secondary" onclick={() => ui.nav.sheet({ kind: 'playbackPower' })}>{ui.t('background.configure')}</Button></div></div></section>{/if}
  {#if tab === 'sources' && ui.api.account}<section class="settings-section" class:flash={flash === 'yandex'} data-search="yandex"><header><h2>{ui.t('source.ya')}</h2></header><YandexAccount onconnected={() => ui.nav.go({ name: 'import', source: 'ya' })} /></section>{/if}
  {#each sections.filter(item => (tabOf[item.section] ?? 'app') === tab && !definitions.filter(s => s.section === item.section && !s.hidden).every(s => s.disabled)) as contribution}{@const section = contribution.section}<section class="settings-section">{#if ui.t(contribution.titleKey) !== ui.t(`settings.tab.${tab}`)}<header><h2>{ui.t(contribution.titleKey)}</h2></header>{/if}<div class="group">
    {#each definitions.filter(s => s.section === section && !s.hidden) as definition}
      <div class="setting" class:flash={flash === definition.key} data-search={definition.key} class:disabled={definition.disabled} class:slider={definition.type === 'slider'}>
        <div class="setting-label"><label for={`setting-${definition.key}`}>{ui.t(definition.label)}{#if definition.beta}<span class="new-badge beta-badge">{ui.t('settings.beta')}</span>{/if}{#if isNew(definition.key)}<span class="new-badge">{ui.t('settings.new')}</span>{/if}{#if definition.hint}<small class="setting-hint">{ui.t(definition.hint)}</small>{/if}</label>{#if definition.type === 'slider'}<output for={`setting-${definition.key}`}>{definition.key === 'crossfade' && ui.settings.values.crossfade === 0 ? ui.t('appearance.motion.off') : `${ui.settings.values[definition.key]}${definition.unit ? ` ${ui.t(definition.unit)}` : ''}`}</output>{/if}</div>
        {#if definition.type === 'appearance' && definition.axis}<AppearanceControl axis={definition.axis} />{:else if definition.type === 'toggle'}<button id={`setting-${definition.key}`} class="switch-hit" role="switch" aria-checked={!!ui.settings.values[definition.key]} aria-label={ui.t(definition.label)} disabled={definition.disabled} onclick={() => toggleSetting(definition.key)}><span class="switch" data-state={ui.settings.values[definition.key] ? "on" : "off"} class:on={!!ui.settings.values[definition.key]}><i></i></span></button>
        {:else if definition.type === 'select'}<Select id={`setting-${definition.key}`} label={ui.t(definition.label)} value={String(ui.settings.values[definition.key])} options={(definition.options ?? []).map(option => ({ value: option.value, label: ui.t(option.label) }))} disabled={definition.disabled} onchange={value => ui.settings.set(definition.key, value)} />
        {:else if definition.type === 'slider'}<input id={`setting-${definition.key}`} aria-label={ui.t(definition.label)} type="range" min={definition.min} max={definition.max} step={definition.step} value={Number(ui.settings.values[definition.key])} disabled={definition.disabled} oninput={event => ui.settings.set(definition.key, Number(event.currentTarget.value))} />
        {:else}<input id={`setting-${definition.key}`} aria-label={ui.t(definition.label)} type="text" value={String(ui.settings.values[definition.key])} placeholder={ui.t('settings.soon')} disabled={definition.disabled} onchange={event => ui.settings.set(definition.key, event.currentTarget.value)} />{/if}
      </div>
    {/each}
  </div></section>{/each}
  {#if tab === 'playback' && lyricsProviders.length}<section class="settings-section" class:flash={flash === 'lyricsSources'} data-search="lyricsSources" data-testid="lyrics-sources"><header><h2>{ui.t('lyricsSources.title')}{#if isNew('lyricsOrder')}<span class="new-badge">{ui.t('settings.new')}</span>{/if}</h2></header><p class="hint section-hint">{ui.t('lyricsSources.hint')}</p><div class="group">
    {#each lyricsProviders as item, index (item.provider.id)}<div class="setting lyrics-source" class:off={!item.enabled}>
      <span class="order">{index + 1}</span><span class="label name">{providerName(item.provider.titleKey)}</span>
      <button class="icon-button move up" aria-label={ui.t('lyricsSources.up', { name: providerName(item.provider.titleKey) })} disabled={index === 0} onclick={() => moveLyrics(index, -1)}><Icon name="chevron-down" size="s" /></button>
      <button class="icon-button move" aria-label={ui.t('lyricsSources.down', { name: providerName(item.provider.titleKey) })} disabled={index === lyricsProviders.length - 1} onclick={() => moveLyrics(index, 1)}><Icon name="chevron-down" size="s" /></button>
      <button class="switch-hit" role="switch" aria-checked={item.enabled} aria-label={providerName(item.provider.titleKey)} onclick={() => toggleLyrics(index)}><span class="switch" class:on={item.enabled}><i></i></span></button>
    </div>{/each}
  </div></section>{/if}
  {#if tab === 'playback'}<section class="settings-section" class:flash={flash === 'lyricsMethods'} data-search="lyricsMethods"><header><h2>{ui.t('lyrics.methods')}</h2></header><div class="group">
    {#each methods as method, index}<div class="setting lyrics-source"><span class="order">{index + 1}</span><span class="label name">{ui.t('lyrics.method.' + method)}</span>
      {#each [-1, 1] as step}<button class="icon-button move" class:up={step < 0} disabled={!methods[index + step]} aria-label={ui.t(step < 0 ? 'lyricsSources.up' : 'lyricsSources.down', { name: ui.t('lyrics.method.' + method) })} onclick={() => moveMethod(index, step)}><Icon name="chevron-down" size="s" /></button>{/each}
    </div>{/each}</div></section>{/if}
  {#if tab === 'playback' && ui.api.clearLyricsCache}<Button variant="secondary" onclick={() => ui.api.clearLyricsCache?.()}>{ui.t('lyrics.clearCache')}</Button>{/if}
  {#if (tab === 'app' || tab === 'debug') && ui.api.restartInterface && (Boolean(ui.settings.values.debugTools) !== Boolean(ui.api.diagnostics) || Boolean(ui.settings.values.plugins) !== Boolean(ui.api.plugins))}
    <Button onclick={restartInterface}>{ui.t('settings.restartInterface')}</Button>
  {/if}
  {#if tab === 'sound' && ui.api.capabilities?.soundProcessing !== false}<section class="settings-section" class:flash={flash === 'soundPresets'} data-search="soundPresets"><div class="group"><div class="setting action"><div class="setting-label"><span class="label">{ui.t('settings.soundPresets')}<small class="setting-hint">{ui.t('settings.soundHint')}</small></span></div><Button variant="secondary" onclick={() => ui.nav.sheet({ kind: 'sound' })}>{ui.t('settings.open')}</Button></div></div></section>{/if}
  {#if tab === 'sync'}<SyncSection />{/if}
  {#if pluginSettings && tab !== 'debug'}{#await pluginSettings then { default: PluginSettings }}<PluginSettings {tab} />{/await}{/if}
  {#if tab === 'debug' && ui.api.diagnostics}<div class="group links" class:flash={flash === 'diagnostics'} data-search="diagnostics"><button class="link-row" onclick={() => ui.nav.go({ name: 'diagnostics' })}><Icon name="bell" size="s" /><span>{ui.t('diagnostics.title')}</span><Icon name="chevron-right" size="s" /></button></div>{/if}
  {#if tab === 'storage' && ui.api.offline}<section class="settings-section" class:flash={flash === 'offlineCache'} data-search="offlineCache"><div class="group">
    <div class="setting"><div class="setting-label"><span class="label">{ui.t('cache.used')}<small class="setting-hint">{ui.t('cache.breakdown', { cached: size(usage.cached), cachedCount: usage.cachedCount, saved: size(usage.saved), savedCount: usage.savedCount, waves: size(waveStats?.bytes ?? 0) })}</small></span></div><output class="usage">{size(usage.cached + usage.saved + (waveStats?.bytes ?? 0))}</output></div>
    <div class="setting action"><div class="setting-label"><span class="label">{ui.t('cache.clear')}<small class="setting-hint">{ui.t('cache.clearHint')}</small></span></div><Button variant="secondary" disabled={clearingCache} onclick={clearCache}>{ui.t('settings.clear')}</Button></div>
  </div></section>{/if}
  {#if tab === 'storage' && ui.api.waveCache}<section class="settings-section" class:flash={flash === 'waveCache'} data-search="waveCache"><div class="group"><div class="setting action"><div class="setting-label"><span class="label">{ui.t('wave.cache')}<small class="setting-hint">{ui.t('wave.cacheHint', { count: waveStats?.count ?? 0, size: ((waveStats?.bytes ?? 0) / 1024).toFixed(1) })}</small></span></div><Button variant="secondary" disabled={clearingWaves} onclick={clearWaves}>{ui.t('settings.clear')}</Button></div></div></section>{/if}
  {#if tab === 'app'}
  <p class="hint">{ui.t('settings.localHint')}</p>{#if !ui.api.settings.isPersistent()}<p class="hint">{ui.t('settings.storageUnavailable')}</p>{/if}
  <div class="group links">
    <button data-search="updates" class:flash={flash === 'updates'} class="link-row" onclick={() => ui.nav.go({ name: 'updates' })}><Icon name="download" size="s" /><span>{ui.t(ui.updateState?.phase === 'available' ? 'update.availableMenu' : 'update.title')}</span><Icon name="chevron-right" size="s" /></button>
    <button data-search="import" class:flash={flash === 'import'} class="link-row" onclick={() => ui.nav.go({ name: 'import' })}><Icon name="plus" size="s" /><span>{ui.t('import.title')}</span><Icon name="chevron-right" size="s" /></button>
    {#if ui.api.plugins}<button class="link-row" onclick={() => ui.nav.go({ name: 'plugins' })}><Icon name="sliders" size="s" /><span>{ui.t('plugins.title')}{#if isNew('screen.plugins')}<span class="new-badge">{ui.t('settings.new')}</span>{/if}</span><Icon name="chevron-right" size="s" /></button>{/if}
    <button data-search="reset" class:flash={flash === 'reset'} class="link-row danger" onclick={() => { ui.settings.reset(); ui.notify('settings.resetDone'); }}><Icon name="close" size="s" /><span>{ui.t('settings.reset')}</span></button>
  </div>
  {#if import.meta.env.DEV && developer}<Select label={ui.t('dev.title')} value={ui.environment?.scenario ?? 'normal'} options={scenarios.map(value => ({ value, label: ui.t(value.startsWith('import-') ? `import.error.${value.slice(7)}.title` : `dev.${value}`) }))} onchange={value => ui.api.environment.setScenario(value)} />{/if}
  <footer><button onclick={() => { if (import.meta.env.DEV && ++taps >= 5) developer = !developer; }}>{ui.t('app.name')}</button><span>{APP_VERSION}</span></footer>
  {/if}
  </div>{/if}</div>
</section>
<style>
  .screen { --content-width: var(--form-width); container: settings / inline-size; }
  .layout.wide { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: var(--space-6); align-items: start; }
  .layout.wide .menu { position: sticky; top: var(--space-2); }
  .content { transform-origin: top center; }
  .search { display: flex; align-items: center; gap: var(--space-2); min-height: var(--touch-size); padding: 0 var(--space-3); margin-bottom: var(--space-2); border-radius: var(--radius-m); background: var(--color-surface-1); color: var(--color-text-muted); }
  .search input { flex: 1; min-width: 0; border: 0; background: var(--color-clear); color: var(--color-text); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  .search input:focus { outline: none; }
  .group-title { margin: var(--space-4) var(--space-3) var(--space-2); color: var(--color-text-subtle); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-weight: var(--font-weight-semibold); text-transform: uppercase; letter-spacing: .06em; }
  .items { display: flex; flex-direction: column; gap: 2px; }
  .items button { display: flex; align-items: center; gap: var(--space-3); width: 100%; min-height: var(--touch-size); padding: var(--space-1) var(--space-3); border-radius: var(--radius-m); color: var(--color-text-muted); text-align: start; font-size: calc(var(--font-size-sm) * var(--font-scale)); font-weight: var(--font-weight-medium); }
  .items button:hover { color: var(--color-text); background: var(--color-surface-1); }
  .items button.active { color: var(--color-text); background: var(--color-surface-2); }
  .items button:focus:not(:focus-visible) { outline: none; }
  .tile { display: grid; place-items: center; flex: none; width: 30px; height: 30px; border-radius: var(--radius-s); background: var(--color-surface-2); color: var(--color-accent); transition: background var(--motion-general-duration), color var(--motion-general-duration); }
  .items button.active .tile { background: var(--color-accent); color: var(--color-on-accent); }
  .name { flex: 1; min-width: 0; }
  .name small { display: block; margin-top: 2px; color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-weight: normal; line-height: var(--line-height-body); }
  .items :global(svg:last-child:not(.tile *)) { color: var(--color-text-subtle); }
  /* Narrow: the menu is a full list of sections, a section opens on top of it. */
  .menu.list .items { background: var(--color-surface-1); border-radius: var(--radius-m); padding: var(--space-1); }
  .menu.list .items button { min-height: calc(var(--touch-size) + var(--space-3)); color: var(--color-text); }
  .menu.list .tile { width: 38px; height: 38px; border-radius: var(--radius-m); background: var(--color-accent); color: var(--color-on-accent); }
  .found button { color: var(--color-text); }
  .empty { margin: var(--space-6) 0; text-align: center; color: var(--color-text-muted); }
  .back { display: inline-flex; align-items: center; gap: var(--space-1); margin-bottom: var(--space-1); color: var(--color-accent); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  .tab-title { margin-bottom: var(--space-1); font-size: calc(var(--font-size-l) * var(--font-scale)); }
  .push { animation: from-right var(--motion-general-duration) var(--motion-general-easing); }
  .back-in { animation: from-left var(--motion-general-duration) var(--motion-general-easing); }
  @keyframes from-right { from { transform: translateX(var(--space-8)); opacity: 0; } }
  @keyframes from-left { from { transform: translateX(calc(var(--space-8) * -1)); opacity: 0; } }
  .flash { animation: flash 1.6s var(--motion-general-easing); border-radius: var(--radius-s); }
  @keyframes flash { 0%, 50% { background: var(--color-surface-3); box-shadow: 0 0 0 var(--space-2) var(--color-surface-3); } 100% { background: var(--color-clear); box-shadow: 0 0 0 var(--space-2) var(--color-clear); } }
  .stacked { flex-direction: column; align-items: start; justify-content: start; }
  @media (prefers-reduced-motion: reduce) { .push, .back-in, .flash { animation: none; } }
  .tab-hint { color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); margin: 0 0 var(--space-4); line-height: var(--line-height-body); }
  .setting.action { gap: var(--space-4); padding: var(--space-3) 0; }
  .setting.action .label { display: block; }
  .group.links { padding: 0; overflow: hidden; }
  .link-row { display: flex; align-items: center; gap: var(--space-3); width: 100%; min-height: calc(var(--touch-size) + var(--space-2)); padding: 0 var(--space-4); text-align: start; border-bottom: var(--border-width) solid var(--color-border); }
  .link-row:last-child { border-bottom: 0; }
  .link-row > span { flex: 1; }
  .link-row:hover { background: var(--color-surface-2); }
  .link-row.danger { color: var(--color-danger); }

  .setting-hint { display: block; margin-top: var(--space-1); font-size: calc(var(--font-size-xs) * var(--font-scale)); color: var(--color-text-muted); font-weight: normal; line-height: var(--line-height-body); }

  .new-badge { display: inline-block; margin-left: var(--space-2); padding: 0 var(--space-2); border-radius: var(--radius-full); background: var(--color-accent); color: var(--color-on-accent); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-weight: var(--font-weight-semibold); line-height: 1.6; vertical-align: middle; }
  .new-badge.beta-badge { background: var(--color-surface-3); color: var(--color-text); }
  .settings-section { margin-bottom: var(--space-6); }
  .settings-section header { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--space-3); }
  h2 { font-size: calc(var(--font-size-m) * var(--font-scale)); font-weight: var(--font-weight-semibold); }
  .group { background: var(--color-surface-1); border-radius: var(--radius-m); padding: 0 var(--space-4); }
  .setting { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: calc(var(--touch-size) + var(--space-4)); padding: var(--space-2) 0; border-bottom: var(--border-width) solid var(--color-border); }
  .setting:last-child { border-bottom: 0; }
  .setting-label { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex: 1; }
  label { font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); }
  .slider { flex-direction: column; align-items: stretch; padding: var(--space-4) 0 var(--space-2); gap: var(--space-1); }
  output { font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); }
  input[type='range'] { width: 100%; min-height: var(--touch-size); margin: 0; }
  input[type='text'] { border: 0; background: var(--color-clear); width: 44%; min-height: var(--touch-size); font-size: calc(var(--font-size-s) * var(--font-scale)); text-align: end; }
  .switch-hit { min-height: var(--touch-size); min-width: var(--touch-size); display: flex; align-items: center; justify-content: end; }
  .switch { position: relative; width: var(--switch-width); height: var(--switch-height); background: var(--color-surface-3); border-radius: var(--radius-full); transition: opacity var(--motion-general-duration); }
  .switch i { position: absolute; left: var(--switch-inset); top: var(--switch-inset); width: var(--switch-knob); height: var(--switch-knob); border-radius: var(--radius-full); background: var(--color-text-muted); transform: translateX(0); transition: transform var(--motion-general-duration) var(--motion-general-easing); }
  .switch.on { background: var(--color-accent); }
  .switch.on i { background: var(--color-on-accent); transform: translateX(calc(var(--switch-width) - var(--switch-knob) - var(--switch-inset) * 2)); }
  .disabled label { opacity: var(--opacity-disabled); }
  .usage { color: var(--color-text); font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .section-hint { margin: 0 0 var(--space-3); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .lyrics-source { justify-content: start; gap: var(--space-1); }
  .lyrics-source .order { min-width: var(--space-5); color: var(--color-text-subtle); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-variant-numeric: tabular-nums; }
  .lyrics-source .name { flex: 1; font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .lyrics-source.off .name, .lyrics-source.off .order { opacity: var(--opacity-disabled); }
  .lyrics-source .move:disabled { opacity: var(--opacity-disabled); }
  .lyrics-source .move.up :global(svg) { transform: rotate(180deg); }
  .hint { font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); line-height: var(--line-height-body); margin: var(--space-5) 0; }
  footer { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); margin-top: var(--space-8); color: var(--color-text-muted); }
  footer button { color: var(--color-text); font-size: calc(var(--font-size-m) * var(--font-scale)); }
  footer span { font-size: calc(var(--font-size-xs) * var(--font-scale)); }
</style>
