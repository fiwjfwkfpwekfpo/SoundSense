<script lang="ts">
  import Icon from '../../icons/Icon.svelte';
  /** A section heading that opens the full list. */
  let { title, class: name, onclick }: { title: string; class?: string; onclick: () => void } = $props();
</script>
<button class={['section-heading', name]} {onclick}><h2>{title}</h2><Icon name="chevron-right" size="s" /></button>
