<script lang="ts">
  import type { SettingDescriptor } from '../../core/registries';
  import AppearanceControl from '../appearance/AppearanceControl.svelte';
  import Badge from '../components/common/Badge.svelte';
  import Select from '../components/common/Select.svelte';
  import Slider from '../components/common/Slider.svelte';
  import Switch from '../components/common/Switch.svelte';
  import { useModel } from '../state/context.svelte';
  import { isNew } from '../state/new-badges';
  import LoadMark from './LoadMark.svelte';
  import SettingRow from './SettingRow.svelte';
  /** A setting from the schema with the control its type needs. */
  let { definition, flash = false }: { definition: SettingDescriptor; flash?: boolean } = $props();
  const ui = useModel();
  let id = $derived(`setting-${definition.key}`), label = $derived(ui.t(definition.label)), value = $derived(ui.settings.values[definition.key]);
  let load = $derived(typeof definition.load === 'function' ? definition.load(ui.settings.values) : definition.load ?? 0);
  let shown = $derived(definition.type !== 'slider' ? undefined : ['crossfade', 'discover'].includes(definition.key) && value === 0 ? ui.t('appearance.motion.off') : `${value}${definition.unit ? ` ${ui.t(definition.unit)}` : ''}`);
</script>
{#snippet badge()}{#if definition.beta}<Badge>{ui.t('settings.beta')}</Badge>{/if}{#if isNew(definition.key)}<Badge accent>{ui.t('settings.new')}</Badge>{/if}{#if load}<LoadMark level={load} />{/if}{/snippet}
<SettingRow {label} hint={definition.hint && ui.t(definition.hint)} value={shown} for={id} {badge} stacked={definition.type === 'slider'} disabled={definition.disabled} search={definition.key} {flash}>
  {#if definition.type === 'appearance' && definition.axis}<AppearanceControl axis={definition.axis} />
  {:else if definition.type === 'toggle'}<Switch {id} {label} checked={!!value} disabled={definition.disabled} onchange={next => ui.settings.set(definition.key, next)} />
  {:else if definition.type === 'select'}<Select {id} {label} value={String(value)} options={(definition.options ?? []).map(option => ({ value: option.value, label: ui.t(option.label) }))} disabled={definition.disabled} onchange={next => ui.settings.set(definition.key, next)} />
  {:else if definition.type === 'slider'}<Slider {id} {label} min={definition.min ?? 0} max={definition.max ?? 100} step={definition.step} value={Number(value)} disabled={definition.disabled} oninput={next => ui.settings.set(definition.key, next)} />
  {:else}<input {id} aria-label={label} type="text" value={String(value)} placeholder={ui.t('settings.soon')} disabled={definition.disabled} onchange={event => ui.settings.set(definition.key, event.currentTarget.value)} />{/if}
</SettingRow>
<style>
  input { width: 44%; min-height: var(--touch-size); border: 0; background: var(--color-clear); font-size: calc(var(--font-size-s) * var(--font-scale)); text-align: end; }
</style>
