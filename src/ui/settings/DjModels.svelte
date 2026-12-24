<script lang="ts">
  import Button from '../components/common/Button.svelte';
  import { useModel } from '../state/context.svelte';
  import SettingRow from './SettingRow.svelte';
  /** What the DJ mode has downloaded. */
  const ui = useModel(), dj = ui.api.dj!;
  let models = $state.raw(dj.getSnapshot());
  $effect(() => dj.subscribe(value => models = value));
  const mb = (bytes: number) => Math.round(bytes / 1e6);
</script>
{#if ui.settings.values.dj === true || models.bytes > 0}
  <SettingRow label={ui.t('dj.models')} hint={ui.t(`dj.${models.phase}`, { done: mb(models.bytes), size: mb(models.total) })}>
    {#if models.phase === 'ready'}<Button variant="secondary" onclick={() => dj.remove()}>{ui.t('dj.remove')}</Button>
    {:else if models.phase === 'loading'}<Button variant="secondary" onclick={() => dj.cancel()}>{ui.t('dj.cancel')}</Button>
    {:else}<Button variant="secondary" onclick={() => dj.download()}>{ui.t('dj.download')}</Button>{/if}
  </SettingRow>
{/if}
