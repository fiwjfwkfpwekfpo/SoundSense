<script lang="ts">
  /** A code to read out or type on another device. */
  let { value, label }: { value: string; label: string } = $props();
</script>
<output aria-label={label}>{value}</output>
<style>
  output { display: block; padding: var(--space-4); border-radius: var(--radius-m); background: var(--color-surface-2); font-family: var(--font-mono); font-size: calc(var(--font-size-xl) * var(--font-scale)); letter-spacing: var(--letter-spacing-heading); text-align: center; overflow-wrap: anywhere; user-select: all; }
</style>
