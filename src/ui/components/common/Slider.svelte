<script lang="ts">
  /** The app's horizontal slider: a thin line filled up to the knob. A double click brings back `initial`. */
  let { value, min, max, step = 1, label, id, disabled = false, initial, oninput }: {
    value: number; min: number; max: number; step?: number; label?: string; id?: string; disabled?: boolean; initial?: number; oninput: (value: number) => void;
  } = $props();
</script>
<input {id} type="range" aria-label={label} {min} {max} {step} {value} {disabled} style:--fill={`${Math.max(0, Math.min(1, (value - min) / (max - min || 1))) * 100}%`}
  oninput={event => oninput(Number(event.currentTarget.value))} ondblclick={() => { if (initial !== undefined) oninput(initial); }} />
<style>
  /* The line is thin, the area that takes the finger is not. */
  input { appearance: none; display: block; width: 100%; height: var(--space-8); margin: 0; padding: 0; border: 0; background: none; cursor: pointer; }
  input::-webkit-slider-runnable-track { height: var(--space-1); border-radius: var(--radius-full); background: linear-gradient(90deg, var(--color-accent) var(--fill), var(--color-surface-3) var(--fill)); }
  input::-webkit-slider-thumb { appearance: none; width: calc(var(--space-4) + 2px); height: calc(var(--space-4) + 2px); margin-top: calc((var(--space-1) - var(--space-4) - 2px) / 2); border-radius: var(--radius-full); background: var(--color-text); box-shadow: var(--shadow-nav); }
</style>
