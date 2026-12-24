<script lang="ts">
  /** Placeholder for a list of tracks that is still loading. */
  let { count = 6 }: { count?: number } = $props();
</script>
{#each Array(count) as _}<div class="row" aria-hidden="true"><i></i><span><b></b><b></b></span></div>{/each}
<style>
  .row { display: flex; align-items: center; gap: var(--space-3); height: var(--track-height); }
  i, b { display: block; background: var(--color-surface-2); border-radius: var(--radius-s); animation: breathe 1.2s ease-in-out infinite alternate; }
  i { flex: none; width: var(--cover-row); height: var(--cover-row); }
  span { flex: 1; display: grid; gap: var(--space-2); }
  b { width: 85%; height: var(--space-3); } b:last-child { width: 55%; }
  @keyframes breathe { to { opacity: var(--opacity-muted); } }
  @media (prefers-reduced-motion: reduce) { i, b { animation: none; } }
</style>
