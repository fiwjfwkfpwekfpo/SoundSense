<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from '../../icons/Icon.svelte';
  import type { IconName } from '../../icons/Icon.svelte';
  /** A round button with only an icon. `hint` also shows its label on hover. */
  let { icon, label, size = 'm', filled = false, surface = false, accent = false, pressed, hint = false, title, class: name, ...rest }: Omit<HTMLButtonAttributes, 'children' | 'aria-label' | 'aria-pressed'> & {
    icon: IconName; label: string; size?: 's' | 'm' | 'l'; filled?: boolean; surface?: boolean; accent?: boolean; pressed?: boolean; hint?: boolean;
  } = $props();
</script>
<button type="button" {...rest} class={['icon-button', name, { surface, accent }]} aria-label={label} aria-pressed={pressed} title={hint ? label : title}><Icon name={icon} {size} {filled} /></button>
