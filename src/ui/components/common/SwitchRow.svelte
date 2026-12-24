<script lang="ts">
  import Switch from './Switch.svelte';
  /** A whole row that works as one switch. `card` gives it a surface of its own, outside a list. */
  const uid = $props.id();
  let { label, hint, checked, disabled = false, card = false, onchange }: {
    label: string; hint?: string; checked: boolean; disabled?: boolean; card?: boolean; onchange: (checked: boolean) => void;
  } = $props();
</script>
<button class="row" class:card type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={hint ? uid : undefined} {disabled} onclick={() => onchange(!checked)}>
  <span class="text">{label}{#if hint}<small id={uid}>{hint}</small>{/if}</span><Switch {checked} />
</button>
<style>
  .row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); width: 100%; min-height: calc(var(--touch-size) + var(--space-2)); text-align: start; font-size: calc(var(--font-size-sm) * var(--font-scale)); border-bottom: var(--border-width) solid var(--color-border); }
  .row:last-child { border-bottom: 0; }
  .card { min-height: var(--track-height); padding: var(--space-3) var(--space-4); border-radius: var(--radius-m); background: var(--color-surface-1); border-bottom: 0; }
  .text { min-width: 0; line-height: var(--line-height-body); overflow-wrap: anywhere; }
  small { display: block; margin-top: var(--space-1); color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
</style>
