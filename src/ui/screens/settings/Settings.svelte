<script lang="ts">
  import { onMount } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { noteFeatures } from '../../state/new-badges';
  import type { PlaybackPowerState } from '../../../core/api';
  import { isDesktop } from '../../../platform/system/desktop';
  import { motion } from '../../appearance/motion/runtime';
  import ActionRow from '../../components/common/ActionRow.svelte';
  import Button from '../../components/common/Button.svelte';
  import Icon from '../../icons/Icon.svelte';
  import AppSection from '../../settings/AppSection.svelte';
  import DjModels from '../../settings/DjModels.svelte';
  import LyricsSection from '../../settings/LyricsSection.svelte';
  import SettingField from '../../settings/SettingField.svelte';
  import SettingRow from '../../settings/SettingRow.svelte';
  import SettingsSection from '../../settings/SettingsSection.svelte';
  import StorageSection from '../../settings/StorageSection.svelte';
  import SyncSection from '../../settings/SyncSection.svelte';
  import YandexAccount from '../../settings/YandexAccount.svelte';
  import { searchExtras, settingsTabs, tabGroups, tabIcons, tabOf, type SettingsTab } from '../../settings/tabs';
  const ui = useModel();
  const pluginSettings = ui.api.plugins ? import('../../settings/PluginSettings.svelte') : undefined;
  let tab = $state<SettingsTab>((ui.nav.view.settingsTab as SettingsTab) ?? 'appearance');
  let opened = $state(Boolean(ui.nav.view.settingsOpen));
  $effect(() => { ui.nav.view.settingsTab = tab; ui.nav.view.settingsOpen = opened; });
  let width = $state(typeof window === 'undefined' ? 0 : window.innerWidth);
  let wide = $derived(width >= 600);
  let direction = $state<'forward' | 'back'>('forward');
  let query = $state(''), flash = $state('');
  const matches = (text: string, value: string) => text.toLocaleLowerCase().includes(value);
  const isDebugRow = (key: string) => key === 'debugPanel' || key.startsWith('debugShow');
  let definitions = $derived(ui.settingDefinitions.filter(definition => (definition.key !== 'waveCacheLimit' || !!ui.api.waveCache) && (definition.key !== 'waveformFixed' || ui.settings.values.waveform !== false && ui.settings.values.waveformZoom !== false) && (definition.section !== 'offline' || !!ui.api.offline) && (definition.key !== 'wifiOnly' || !isDesktop()) && (definition.section !== 'dj' || definition.key === 'dj' || ui.settings.values.dj === true) && (!isDebugRow(definition.key) || !!ui.debug && (definition.key === 'debugPanel' || ui.settings.values.debugPanel === true))));
  let visible = $derived(definitions.filter(definition => !definition.hidden));
  let sections = $derived(ui.contributions('settingsSections').map(item => ({ ...item, definitions: visible.filter(definition => definition.section === item.section) }))
    .filter(item => tabOf(item.section) === tab && item.definitions.some(definition => !definition.disabled)));
  let needle = $derived(query.trim().toLocaleLowerCase());
  const available = (key: string) => ({ background: !!ui.api.playbackPower, soundPresets: ui.api.capabilities?.soundProcessing !== false, yandex: !!ui.api.account, waveCache: !!ui.api.waveCache, offlineCache: !!ui.api.offline, diagnostics: !!ui.api.diagnostics } as Record<string, boolean>)[key] ?? true;
  let foundTabs = $derived(settingsTabs.filter(id => !needle || matches(ui.t(`settings.tab.${id}`), needle) || matches(ui.t(`settings.tab.${id}.hint`), needle)));
  let foundSettings = $derived(needle ? [
    ...visible.filter(definition => matches(ui.t(definition.label), needle) || (definition.hint && matches(ui.t(definition.hint), needle))).map(definition => ({ key: definition.key, label: definition.label, tab: tabOf(definition.section) })),
    ...searchExtras.filter(item => available(item.key) && matches(ui.t(item.label), needle)),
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
  $effect.pre(() => { noteFeatures([...visible.filter(definition => !isDebugRow(definition.key)).map(definition => definition.key), ...(ui.api.plugins ? ['screen.plugins'] : []), 'lyricsOrder']); });
  let powerState = $state<PlaybackPowerState>();
  onMount(() => {
    const power = ui.api.playbackPower; if (!power) return;
    void power.getStatus().then(value => powerState = value).catch(() => {});
    return power.subscribe(value => powerState = value);
  });
  let needsRestart = $derived(!!ui.api.restartInterface && (Boolean(ui.settings.values.debugTools) !== Boolean(ui.api.diagnostics) || Boolean(ui.settings.values.plugins) !== Boolean(ui.api.plugins)));
  function restartInterface() {
    try { sessionStorage.setItem('ss_settings_after_reload', tab); } catch { /* Optional navigation state. */ }
    void ui.api.restartInterface?.();
  }
</script>
<section class="screen" aria-label={ui.t('nav.settings')} bind:clientWidth={width} onpointerdown={swipeStart} onpointerup={swipeEnd} onpointercancel={() => swipe = null}>
  <header class="screen-header" class:stacked={!wide && opened}>{#if !wide && opened}<button class="back" data-testid="settings-back" onclick={closeTab}><Icon name="chevron-left" size="s" /><span>{ui.t('nav.settings')}</span></button>{/if}<h1 class="screen-title" data-testid={!wide && opened ? 'settings-title' : undefined}>{!wide && opened ? ui.t(`settings.tab.${tab}`) : ui.t('nav.settings')}</h1></header>
  <div class="layout" class:wide>
  {#if wide || !opened}<nav class="menu" class:list={!wide} class:back-in={!wide && direction === 'back'}>
    <label class="search"><Icon name="search" size="s" /><input type="search" bind:value={query} placeholder={ui.t('settings.search')} aria-label={ui.t('settings.search')} /></label>
    <div role="tablist" aria-orientation="vertical" aria-label={ui.t('nav.settings')}>
    {#each tabGroups as group}{@const items = group.tabs.filter(id => foundTabs.includes(id))}{#if items.length}
      <div class="group-title">{ui.t(`settings.group.${group.id}`)}</div>
      <div class="items">{#each items as id}<button role="tab" aria-label={ui.t(`settings.tab.${id}`)} aria-selected={wide && tab === id} class:active={wide && tab === id} onclick={() => openTab(id)}><span class="tile"><Icon name={tabIcons[id]} size="s" /></span><span class="name">{ui.t(`settings.tab.${id}`)}{#if !wide}<small>{ui.t(`settings.tab.${id}.hint`)}</small>{/if}</span>{#if !wide}<Icon name="chevron-right" size="s" />{/if}</button>{/each}</div>
    {/if}{/each}
    </div>
    {#if foundSettings.length}<div class="group-title">{ui.t('settings.found')}</div><div class="items found">{#each foundSettings as item (item.tab + item.key)}<button onclick={() => openTab(item.tab, item.key)}><span class="name">{ui.t(item.label)}<small>{ui.t(`settings.tab.${item.tab}`)}</small></span><Icon name="chevron-right" size="s" /></button>{/each}</div>{/if}
    {#if needle && !foundTabs.length && !foundSettings.length}<p class="empty">{ui.t('settings.searchEmpty')}</p>{/if}
  </nav>{/if}
  {#if wide || opened}<div class="content" class:push={!wide} use:motion={{ group: 'general', key: tab }}>{#if wide}<h2 class="tab-title" data-testid="settings-title">{ui.t(`settings.tab.${tab}`)}</h2>{/if}<div class="tab-hint">{ui.t(`settings.tab.${tab}.hint`)}{#if sections.some(section => section.definitions.some(definition => definition.load))}<p class="load-hint">{ui.t('load.hint')}</p>{/if}</div>
    {#if tab === 'playback' && ui.api.playbackPower}
      <SettingsSection search="background" flash={flash === 'background'}><SettingRow label={ui.t('background.title')} hint={ui.t(powerState?.unrestricted ? 'background.unrestricted' : 'background.restricted')}><Button variant="secondary" onclick={() => ui.nav.sheet({ kind: 'playbackPower' })}>{ui.t('background.configure')}</Button></SettingRow></SettingsSection>
    {:else if tab === 'sources' && ui.api.account}
      <SettingsSection bare title={ui.t('source.ya')} search="yandex" flash={flash === 'yandex'}><YandexAccount onconnected={() => ui.nav.go({ name: 'import', source: 'ya' })} /></SettingsSection>
    {/if}
    {#each sections as section (section.id)}{@const title = ui.t(section.titleKey)}
      <SettingsSection title={title === ui.t(`settings.tab.${tab}`) ? undefined : title}>{#each section.definitions as definition (definition.key)}<SettingField {definition} flash={flash === definition.key} />{/each}{#if section.section === 'dj'}<DjModels />{/if}</SettingsSection>
    {/each}
    {#if (tab === 'app' || tab === 'debug') && needsRestart}<div class="restart"><Button onclick={restartInterface}>{ui.t('settings.restartInterface')}</Button></div>{/if}
    {#if tab === 'playback'}<LyricsSection {flash} />
    {:else if tab === 'sound' && ui.api.capabilities?.soundProcessing !== false}
      <SettingsSection search="soundPresets" flash={flash === 'soundPresets'}><SettingRow label={ui.t('settings.soundPresets')} hint={ui.t('settings.soundHint')}><Button variant="secondary" onclick={() => ui.nav.sheet({ kind: 'sound' })}>{ui.t('settings.open')}</Button></SettingRow></SettingsSection>
    {:else if tab === 'sync'}<SyncSection />{/if}
    {#if pluginSettings && tab !== 'debug'}{#await pluginSettings then { default: PluginSettings }}<PluginSettings {tab} />{/await}{/if}
    {#if tab === 'debug' && ui.api.diagnostics}<SettingsSection links><ActionRow variant="list" icon="bell" label={ui.t('diagnostics.title')} chevron search="diagnostics" flash={flash === 'diagnostics'} onclick={() => ui.nav.go({ name: 'diagnostics' })} /></SettingsSection>
    {:else if tab === 'storage'}<StorageSection {flash} />
    {:else if tab === 'app'}<AppSection {flash} />{/if}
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
  .search:focus-within { outline: var(--focus-width) solid var(--color-focus); }
  .group-title { margin: var(--space-4) var(--space-3) var(--space-2); color: var(--color-text-subtle); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-weight: var(--font-weight-semibold); text-transform: uppercase; letter-spacing: .06em; }
  .items { display: flex; flex-direction: column; gap: 2px; }
  .items button { display: flex; align-items: center; gap: var(--space-3); width: 100%; min-height: var(--touch-size); padding: var(--space-1) var(--space-3); border-radius: var(--radius-m); color: var(--color-text-muted); text-align: start; font-size: calc(var(--font-size-sm) * var(--font-scale)); font-weight: var(--font-weight-medium); }
  .items button:hover { color: var(--color-text); background: var(--color-surface-1); }
  .items button.active { color: var(--color-text); background: var(--color-surface-2); }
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
  .stacked { flex-direction: column; align-items: start; justify-content: start; }
  .tab-title { margin-bottom: var(--space-1); font-size: calc(var(--font-size-l) * var(--font-scale)); font-weight: var(--font-weight-semibold); }
  .tab-hint { margin: 0 0 var(--space-4); color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); line-height: var(--line-height-body); }
  .load-hint { margin-top: var(--space-2); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  .restart { margin-bottom: var(--space-6); }
  .push { animation: from-right var(--motion-general-duration) var(--motion-general-easing); }
  .back-in { animation: from-left var(--motion-general-duration) var(--motion-general-easing); }
  @keyframes from-right { from { transform: translateX(var(--space-8)); opacity: 0; } }
  @keyframes from-left { from { transform: translateX(calc(var(--space-8) * -1)); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .push, .back-in { animation: none; } }
</style>
