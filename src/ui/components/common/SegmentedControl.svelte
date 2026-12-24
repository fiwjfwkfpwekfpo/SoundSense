<script lang="ts">
  /** One choice out of a few, all visible at once. `tabs` switches what is shown below, otherwise it is a group of buttons. */
  let { value, options, label, tabs = false, small = false, onchange }: {
    value: string; options: readonly { value: string; label: string; disabled?: boolean }[]; label: string; tabs?: boolean; small?: boolean; onchange: (value: string) => void;
  } = $props();
  function key(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const target = items[items.indexOf(event.target as HTMLButtonElement) + (event.key === 'ArrowLeft' ? -1 : 1)];
    if (target) { event.preventDefault(); target.focus(); target.click(); }
  }
</script>
<div class="segments" class:small role={tabs ? 'tablist' : 'group'} aria-label={label} tabindex="-1" onkeydown={key}>
  {#each options as option (option.value)}{@const active = option.value === value}
    <button type="button" role={tabs ? 'tab' : undefined} aria-selected={tabs ? active : undefined} aria-pressed={tabs ? undefined : active} class:active disabled={option.disabled} onclick={() => onchange(option.value)}>{option.label}</button>
  {/each}
</div>
<style>
  .segments { display: flex; gap: var(--space-2); min-width: 0; padding: var(--space-1); border-radius: var(--radius-full); background: var(--color-surface-1); }
  button { flex: 1; min-height: calc(var(--touch-size) - var(--space-2)); border-radius: var(--radius-full); color: var(--color-text-muted); font-weight: var(--font-weight-medium); }
  .active { background: var(--color-surface-3); color: var(--color-text); }
  .small { gap: 0; padding: calc(var(--space-1) / 2); background: var(--color-surface-2); }
  .small button { min-height: calc(var(--touch-size) - var(--space-3)); color: var(--color-text); font-size: calc(var(--font-size-s) * var(--font-scale)); font-weight: inherit; }
</style>
