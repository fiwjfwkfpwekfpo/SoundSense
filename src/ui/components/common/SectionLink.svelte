<script lang="ts">
  import Icon from '../../icons/Icon.svelte';
  /** A section heading that opens the full list: on another screen, or in place when `open` is given. Without `onclick` it is only a heading. */
  let { title, count, open, class: name, onclick }: { title: string; count?: number; open?: boolean; class?: string; onclick?: () => void } = $props();
</script>
{#snippet heading()}<h2>{title}{#if count !== undefined}<span class="count">{count}</span>{/if}</h2>{/snippet}
{#if onclick}<button class={['section-heading', name]} class:open aria-expanded={open} {onclick}>{@render heading()}<Icon name="chevron-right" size="s" /></button>
{:else}<div class={['section-heading', name]}>{@render heading()}</div>{/if}
<style>
  .count { margin-left: var(--space-2); color: var(--color-text-muted); font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; }
  button :global(svg) { transition: transform var(--motion-general-duration) var(--motion-general-easing); }
  .open :global(svg) { transform: rotate(90deg); }
</style>
