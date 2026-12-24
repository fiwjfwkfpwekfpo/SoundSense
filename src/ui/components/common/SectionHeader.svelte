<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import Icon from '../../icons/Icon.svelte';
  /** Heading of a block that is loaded from the network and can be asked again. */
  let { title, hint, busy = false, onrefresh }: { title: string; hint?: string; busy?: boolean; onrefresh?: () => void } = $props();
  const ui = useModel();
</script>
<div class="heading"><div><h2>{title}</h2>{#if hint}<p>{hint}</p>{/if}</div>{#if onrefresh}<button class="icon-button" aria-label={ui.t('common.refresh')} disabled={busy} onclick={onrefresh}><Icon name="repeat" size="s" /></button>{/if}</div>
<style>
  .heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-3); }
  h2 { font-size: calc(var(--font-size-l) * var(--font-scale)); }
  p { margin-top: var(--space-1); color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); line-height: var(--line-height-body); }
</style>
