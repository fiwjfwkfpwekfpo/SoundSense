<script lang="ts">
  import type { Snippet } from 'svelte';
  /** One line of a settings card: a label with a hint on the left, a control on the right. `stacked` puts the control under the label. */
  let { label, hint, value, for: target, badge, stacked = false, disabled = false, search, flash = false, children }: {
    label: string; hint?: string; value?: string; for?: string; badge?: Snippet; stacked?: boolean; disabled?: boolean; search?: string; flash?: boolean; children?: Snippet;
  } = $props();
</script>
{#snippet text()}{label}{@render badge?.()}{#if hint}<small>{hint}</small>{/if}{/snippet}
<div class="setting" class:stacked class:disabled class:flash data-search={search}>
  <div class="setting-label">{#if target}<label for={target}>{@render text()}</label>{:else}<span class="label">{@render text()}</span>{/if}{#if value !== undefined}<output for={target}>{value}</output>{/if}</div>
  {@render children?.()}
</div>
<style>
  .setting { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: calc(var(--touch-size) + var(--space-4)); padding: var(--space-2) 0; border-bottom: var(--border-width) solid var(--color-border); }
  .setting:last-child { border-bottom: 0; }
  .stacked { flex-direction: column; align-items: stretch; padding: var(--space-4) 0 var(--space-2); gap: var(--space-1); }
  .setting-label { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex: 1; min-width: 0; }
  label, .label { font-size: calc(var(--font-size-sm) * var(--font-scale)); line-height: var(--line-height-body); min-width: 0; overflow-wrap: anywhere; }
  label :global(.badge), .label :global(.badge) { margin-left: var(--space-2); }
  small { display: block; margin-top: var(--space-1); color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  output { flex: none; color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); font-variant-numeric: tabular-nums; }
  .disabled label { opacity: var(--opacity-disabled); }
</style>
