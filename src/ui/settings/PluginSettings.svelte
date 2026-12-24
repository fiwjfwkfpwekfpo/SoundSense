<script lang="ts">
  import { onMount } from 'svelte';
  import { useModel } from '../state/context.svelte';
  import type { PluginSettingTab, PluginState } from '../../core/plugins/types';
  import Badge from '../components/common/Badge.svelte';
  import PluginField from './PluginField.svelte';
  import SettingsSection from './SettingsSection.svelte';
  import { pluginIcon } from './plugin-icon';
  // Settings that enabled plugins place into a settings tab, marked with the plugin's icon and a "Plugin" badge.
  const ui = useModel();
  let { tab }: { tab: PluginSettingTab } = $props();
  let plugins = $state.raw<readonly PluginState[]>(ui.api.plugins?.getSnapshot() ?? []), version = $state(0);
  onMount(() => ui.api.plugins?.subscribe(value => { plugins = value; version++; }));
  let groups = $derived(plugins.filter(plugin => plugin.enabled).map(plugin => ({ plugin, settings: (plugin.manifest.settings ?? []).filter(setting => setting.tab === tab) })).filter(group => group.settings.length));
  const values = (id: string) => { void version; return ui.api.plugins?.getSettings(id) ?? {}; };
</script>
{#snippet badge()}<Badge>{ui.t('settings.plugin')}</Badge>{/snippet}
{#each groups as { plugin, settings } (plugin.manifest.id)}{@const id = plugin.manifest.id}{@const current = values(id)}
  <SettingsSection title={plugin.manifest.name} icon={pluginIcon(ui.api, id)} {badge} testid={`plugin-settings-${id}`}>
    {#each settings as setting (setting.key)}<PluginField plugin={id} {setting} value={current[setting.key]} />{/each}
  </SettingsSection>
{/each}
