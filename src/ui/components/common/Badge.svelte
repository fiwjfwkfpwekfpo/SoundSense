<script lang="ts">
  import type { Snippet } from 'svelte';
  let { children, accent = false }: { children: Snippet; accent?: boolean } = $props();
</script>
<span class="badge" class:accent>{@render children()}</span>
<style>
  .badge { display: inline-block; padding: 0 var(--space-2); border-radius: var(--radius-full); background: var(--color-surface-3); color: var(--color-text); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-weight: var(--font-weight-semibold); line-height: 1.6; vertical-align: middle; white-space: nowrap; }
  .accent { background: var(--color-accent); color: var(--color-on-accent); }
</style>
