<script lang="ts">
  import type { Snippet } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import Icon from '../../icons/Icon.svelte';
  /** Header of an inner screen: back, the title in the middle, an optional action. `eyebrow` names the kind of page when the title is in the page itself. */
  let { title, eyebrow, children }: { title?: string; eyebrow?: string; children?: Snippet } = $props();
  const ui = useModel();
</script>
<header class="inner-header">
  <button class="icon-button" aria-label={ui.t('nav.back')} onclick={() => ui.nav.back()}><Icon name="chevron-left" /></button>
  {#if title !== undefined}<h1>{title}</h1>{:else}<span class="eyebrow">{eyebrow}</span>{/if}
  {#if children}{@render children()}{:else}<span class="spacer"></span>{/if}
</header>
<style>
  /* The arrow lines up with the text below it, and stays in the same place on every inner screen. */
  .inner-header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin: calc(-1 * var(--space-3)) calc(-1 * var(--space-3)) var(--space-5); }
  h1 { min-width: 0; font-size: calc(var(--font-size-xl) * var(--font-scale)); letter-spacing: var(--letter-spacing-heading); text-align: center; overflow-wrap: anywhere; }
  .spacer { flex: none; width: var(--touch-size); }
</style>
