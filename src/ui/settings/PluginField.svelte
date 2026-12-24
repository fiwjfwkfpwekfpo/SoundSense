<script lang="ts">
  import type { PluginSettingDefinition } from '../../core/plugins/types';
  import Select from '../components/common/Select.svelte';
  import Switch from '../components/common/Switch.svelte';
  import { useModel } from '../state/context.svelte';
  import SettingRow from './SettingRow.svelte';
  /** A plugin's own setting, both on the plugin's card and in the settings tab it asked for. */
  let { plugin, setting, value, scope = 'plugin' }: { plugin: string; setting: PluginSettingDefinition; value: unknown; scope?: string } = $props();
  const ui = useModel();
  let id = $derived(`${scope}-${plugin}-${setting.key}`);
  const set = (next: string | boolean) => ui.api.plugins?.setSetting(plugin, setting.key, next);
</script>
<SettingRow label={setting.label} for={id}>
  {#if setting.type === 'toggle'}<Switch {id} label={setting.label} checked={value === true} onchange={set} />
  {:else if setting.type === 'select'}<Select {id} label={setting.label} value={String(value)} options={setting.options} onchange={set} />
  {:else}<input {id} type={setting.secret ? 'password' : 'text'} value={String(value ?? '')} onchange={event => set(event.currentTarget.value)} />{/if}
</SettingRow>
<style>
  input { max-width: 55%; min-height: var(--touch-size); padding: 0 var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-m); background: var(--color-surface-2); color: var(--color-text); }
</style>
