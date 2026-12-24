<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import Button from '../common/Button.svelte';
  const ui = useModel();
  let manifest = $derived(ui.updateState?.manifest), total = $derived(ui.updateState?.total);
  function open() { ui.nav.dismissSheet(); if (ui.api.updates?.supported) ui.installUpdate(); else ui.nav.go({ name: 'updates' }); }
</script>
{#if manifest}
  <ul>{#each manifest.notes[ui.locale === 'en' ? 'en' : 'ru'].slice(0, 6) as line}<li>{line}</li>{/each}</ul>
  {#if total}<p class="hint">{ui.t('update.downloadSize', { size: (total / 1024 / 1024).toFixed(1) })}</p>{/if}
{/if}
<Button wide onclick={open}>{ui.t(ui.api.updates?.supported ? 'update.now' : 'update.open')}</Button><Button variant="ghost" wide onclick={() => ui.nav.dismissSheet()}>{ui.t('update.later')}</Button>
<style>
  ul { padding-left: var(--space-5); margin-bottom: var(--space-4); color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); }
  li { margin: var(--space-2) 0; }
  .hint { margin-bottom: var(--space-5); }
</style>
