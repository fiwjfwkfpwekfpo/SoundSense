<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../../icons/Icon.svelte';
  import type { IconName } from '../../icons/Icon.svelte';
  /** An action or a link with an icon. `menu` is for sheets, `list` goes inside a card, `card` is a card of its own. */
  let { icon, label, hint, note, filled = false, danger = false, chevron = false, variant = 'menu', flash = false, search, badge, onclick }: {
    icon: IconName; label: string; hint?: string; note?: string; filled?: boolean; danger?: boolean; chevron?: boolean; variant?: 'menu' | 'list' | 'card'; flash?: boolean; search?: string; badge?: Snippet; onclick: () => void;
  } = $props();
</script>
<button class={['row', variant, { danger, flash }]} data-search={search} {onclick}>
  <Icon name={icon} size={variant === 'list' ? 's' : 'm'} {filled} />
  <span>{label}{@render badge?.()}{#if hint}<small>{hint}</small>{/if}</span>
  {#if note}<small>{note}</small>{/if}{#if chevron}<Icon name="chevron-right" size="s" />{/if}
</button>
<style>
  .row { display: flex; align-items: center; gap: var(--space-4); width: 100%; min-height: calc(var(--touch-size) + var(--space-2)); text-align: start; }
  span { flex: 1; min-width: 0; }
  small { color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
  span small { display: block; margin-top: var(--space-1); line-height: var(--line-height-body); }
  .menu { font-size: calc(var(--font-size-m) * var(--font-scale)); }
  .menu > :global(svg) { color: var(--color-text-muted); }
  .list { gap: var(--space-3); padding: 0 var(--space-4); border-bottom: var(--border-width) solid var(--color-border); }
  .list:last-child { border-bottom: 0; }
  .list:hover { background: var(--color-surface-2); }
  .card { min-height: var(--track-height); padding: var(--space-4); background: var(--color-surface-1); border-radius: var(--radius-m); }
  .danger, .danger > :global(svg) { color: var(--color-danger); }
</style>
