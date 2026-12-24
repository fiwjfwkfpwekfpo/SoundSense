<script lang="ts">
  import { scenarios } from '../../core/system/environment';
  import { APP_VERSION } from '../../core/updates/version';
  import ActionRow from '../components/common/ActionRow.svelte';
  import Badge from '../components/common/Badge.svelte';
  import Select from '../components/common/Select.svelte';
  import { useModel } from '../state/context.svelte';
  import { isNew } from '../state/new-badges';
  import SettingsSection from './SettingsSection.svelte';
  /** The end of the "App" tab: updates, import, plugins, reset and the version. */
  let { flash = '' }: { flash?: string } = $props();
  const ui = useModel();
  let developer = $state(false), taps = 0;
</script>
{#snippet badge()}{#if isNew('screen.plugins')}<Badge accent>{ui.t('settings.new')}</Badge>{/if}{/snippet}
<p class="hint">{ui.t('settings.localHint')}</p>{#if !ui.api.settings.isPersistent()}<p class="hint">{ui.t('settings.storageUnavailable')}</p>{/if}
<SettingsSection links>
  <ActionRow variant="list" icon="download" label={ui.t(ui.updateState?.phase === 'available' ? 'update.availableMenu' : 'update.title')} chevron search="updates" flash={flash === 'updates'} onclick={() => ui.nav.go({ name: 'updates' })} />
  <ActionRow variant="list" icon="plus" label={ui.t('import.title')} chevron search="import" flash={flash === 'import'} onclick={() => ui.nav.go({ name: 'import' })} />
  {#if ui.api.plugins}<ActionRow variant="list" icon="sliders" label={ui.t('plugins.title')} {badge} chevron onclick={() => ui.nav.go({ name: 'plugins' })} />{/if}
  <ActionRow variant="list" icon="close" label={ui.t('settings.reset')} danger search="reset" flash={flash === 'reset'} onclick={() => { ui.settings.reset(); ui.notify('settings.resetDone'); }} />
</SettingsSection>
{#if import.meta.env.DEV && developer}<Select label={ui.t('dev.title')} value={ui.environment?.scenario ?? 'normal'} options={scenarios.map(value => ({ value, label: ui.t(value.startsWith('import-') ? `import.error.${value.slice(7)}.title` : `dev.${value}`) }))} onchange={value => ui.api.environment.setScenario(value)} />{/if}
<footer><button onclick={() => { if (import.meta.env.DEV && ++taps >= 5) developer = !developer; }}>{ui.t('app.name')}</button><span>{APP_VERSION}</span></footer>
<style>
  .hint { margin: var(--space-5) 0; font-size: calc(var(--font-size-s) * var(--font-scale)); }
  footer { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); margin-top: var(--space-8); color: var(--color-text-muted); }
  footer button { color: var(--color-text); font-size: calc(var(--font-size-m) * var(--font-scale)); }
  footer span { font-size: calc(var(--font-size-xs) * var(--font-scale)); }
</style>
