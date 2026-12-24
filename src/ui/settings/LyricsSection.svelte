<script lang="ts">
  import { onMount } from 'svelte';
  import { methodsInOrder } from '../../core/lyrics/lyrics-tools';
  import Badge from '../components/common/Badge.svelte';
  import Button from '../components/common/Button.svelte';
  import { useModel } from '../state/context.svelte';
  import { isNew } from '../state/new-badges';
  import OrderRow from './OrderRow.svelte';
  import SettingsSection from './SettingsSection.svelte';
  /** Where lyrics and their translation come from, and in what order. */
  let { flash = '' }: { flash?: string } = $props();
  const ui = useModel();
  function moved<T>(list: readonly T[], index: number, step: -1 | 1): T[] {
    const next = [...list];
    [next[index], next[index + step]] = [next[index + step]!, next[index]!];
    return next;
  }
  let methods = $derived(methodsInOrder(ui.settings.values.translationOrder));
  // The order breaks ties between equally precise texts; each provider can be turned off.
  let revision = $state(0);
  onMount(() => ui.api.extensions.events.on('registry:change', value => { if (value.registry === 'lyrics') revision++; }));
  let providers = $derived.by(() => { void revision; void ui.settings.values.lyricsOrder; return ui.api.extensions.lyrics.ordered().map(item => ({ id: item.provider.id, enabled: item.enabled, name: ui.t(item.provider.titleKey).replace(/^(?:Текст|Lyrics):\s*/, '') })); });
  function clearCache() { ui.api.clearLyricsCache?.(); ui.notify('cache.cleared'); }
  function save(list: readonly { id: string; enabled: boolean }[]) { ui.settings.set('lyricsOrder', list.map(item => `${item.enabled ? '' : '-'}${item.id}`).join(',')); }
</script>
{#snippet badge()}{#if isNew('lyricsOrder')}<Badge accent>{ui.t('settings.new')}</Badge>{/if}{/snippet}
{#if providers.length}
  <SettingsSection title={ui.t('lyricsSources.title')} hint={ui.t('lyricsSources.hint')} {badge} search="lyricsSources" flash={flash === 'lyricsSources'} testid="lyrics-sources">
    {#each providers as item, index (item.id)}
      <OrderRow name={item.name} {index} count={providers.length} enabled={item.enabled} onmove={step => save(moved(providers, index, step))} ontoggle={() => save(providers.map((other, i) => i === index ? { ...other, enabled: !other.enabled } : other))} />
    {/each}
  </SettingsSection>
{/if}
<SettingsSection title={ui.t('lyrics.methods')} search="lyricsMethods" flash={flash === 'lyricsMethods'}>
  {#each methods as method, index (method)}<OrderRow name={ui.t(`lyrics.method.${method}`)} {index} count={methods.length} onmove={step => ui.settings.set('translationOrder', moved(methods, index, step).join(','))} />{/each}
</SettingsSection>
{#if ui.api.clearLyricsCache}<Button variant="secondary" onclick={clearCache}>{ui.t('lyrics.clearCache')}</Button>{/if}
