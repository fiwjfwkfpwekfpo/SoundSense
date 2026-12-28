<script lang="ts">
  import { useModel } from '../state/context.svelte';
  /** How much a setting asks of the device, from 1 (hardly noticeable) to 10 (too much for weak hardware). */
  let { level }: { level: number } = $props();
  const ui = useModel();
</script>
<span class="load" class:medium={level >= 4} class:high={level >= 8} data-testid="load-mark" title={ui.t(`load.${level >= 8 ? 'high' : level >= 4 ? 'medium' : 'low'}`)}><i aria-hidden="true"></i>{ui.t('load.mark', { level })}</span>
<style>
  .load { --level: var(--palette-success); display: inline-flex; align-items: center; gap: var(--space-1); margin-left: var(--space-2); color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .medium { --level: var(--palette-warning); }
  .high { --level: var(--palette-danger); color: var(--color-text); font-weight: var(--font-weight-semibold); }
  i { width: var(--space-2); height: var(--space-2); border-radius: var(--radius-full); background: var(--level); }
</style>
