<script lang="ts">
  import type { Snippet } from 'svelte';
  /** A titled card of settings: rows, or `links` that open something. `search` is the key the settings search jumps to. */
  let { title, hint, badge, icon, bare = false, links = false, search, flash = false, testid, children }: {
    title?: string; hint?: string; badge?: Snippet; icon?: string; bare?: boolean; links?: boolean; search?: string; flash?: boolean; testid?: string; children: Snippet;
  } = $props();
</script>
<section class="settings-section" class:flash data-search={search} data-testid={testid}>
  {#if title}<h2>{#if icon}<img src={icon} alt="" />{/if}<span>{title}{@render badge?.()}</span></h2>{/if}
  {#if hint}<p class="hint">{hint}</p>{/if}
  {#if bare}{@render children()}{:else}<div class="group" class:links>{@render children()}</div>{/if}
</section>
<style>
  .settings-section { margin-bottom: var(--space-6); }
  h2 { display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-3); font-size: calc(var(--font-size-m) * var(--font-scale)); font-weight: var(--font-weight-semibold); }
  h2 :global(.badge) { margin-left: var(--space-2); }
  img { width: var(--space-6); height: var(--space-6); border-radius: var(--radius-s, var(--radius-m)); }
  .hint { margin-bottom: var(--space-3); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  .group { padding: 0 var(--space-4); background: var(--color-surface-1); border-radius: var(--radius-m); }
  .links { padding: 0; overflow: hidden; }
</style>
