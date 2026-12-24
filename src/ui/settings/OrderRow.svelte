<script lang="ts">
  import Switch from '../components/common/Switch.svelte';
  import Icon from '../icons/Icon.svelte';
  import { useModel } from '../state/context.svelte';
  /** An item of a list the user puts in order; with `ontoggle` it can also be turned off. */
  let { name, index, count, enabled = true, onmove, ontoggle }: { name: string; index: number; count: number; enabled?: boolean; onmove: (step: -1 | 1) => void; ontoggle?: () => void } = $props();
  const ui = useModel();
</script>
<div class="row" class:off={!enabled}>
  <span class="order">{index + 1}</span><span class="name">{name}</span>
  <button class="icon-button up" aria-label={ui.t('lyricsSources.up', { name })} disabled={index === 0} onclick={() => onmove(-1)}><Icon name="chevron-down" size="s" /></button>
  <button class="icon-button" aria-label={ui.t('lyricsSources.down', { name })} disabled={index === count - 1} onclick={() => onmove(1)}><Icon name="chevron-down" size="s" /></button>
  {#if ontoggle}<Switch label={name} checked={enabled} onchange={ontoggle} />{/if}
</div>
<style>
  .row { display: flex; align-items: center; gap: var(--space-1); min-height: calc(var(--touch-size) + var(--space-4)); padding: var(--space-2) 0; border-bottom: var(--border-width) solid var(--color-border); }
  .row:last-child { border-bottom: 0; }
  .order { min-width: var(--space-5); color: var(--color-text-subtle); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-variant-numeric: tabular-nums; }
  .name { flex: 1; min-width: 0; font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); }
  .off .name, .off .order { opacity: var(--opacity-disabled); }
  .up :global(svg) { transform: rotate(180deg); }
</style>
