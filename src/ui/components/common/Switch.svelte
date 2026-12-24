<script lang="ts">
  /** The app's only switch. With `onchange` it is a button; without it, the knob of a row that is a switch itself. */
  let { checked, label, id, disabled = false, onchange }: {
    checked: boolean; label?: string; id?: string; disabled?: boolean; onchange?: (checked: boolean) => void;
  } = $props();
</script>
{#snippet knob()}<span class="switch" class:on={checked} data-state={checked ? 'on' : 'off'}><i></i></span>{/snippet}
{#if onchange}<button {id} class="hit" type="button" role="switch" aria-checked={checked} aria-label={label} {disabled} onclick={() => onchange(!checked)}>{@render knob()}</button>
{:else}{@render knob()}{/if}
<style>
  .hit { display: flex; align-items: center; justify-content: end; flex: none; }
  .switch { position: relative; flex: none; width: var(--switch-width); height: var(--switch-height); background: var(--color-surface-3); border-radius: var(--radius-full); transition: opacity var(--motion-general-duration); }
  i { position: absolute; left: var(--switch-inset); top: var(--switch-inset); width: var(--switch-knob); height: var(--switch-knob); border-radius: var(--radius-full); background: var(--color-text-muted); transform: translateX(0); transition: transform var(--motion-general-duration) var(--motion-general-easing); }
  .on { background: var(--color-accent); }
  .on i { background: var(--color-on-accent); transform: translateX(calc(var(--switch-width) - var(--switch-knob) - var(--switch-inset) * 2)); }
</style>
