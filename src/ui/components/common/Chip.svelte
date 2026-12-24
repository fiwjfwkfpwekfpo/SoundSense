<script lang="ts">
  import type { Snippet } from 'svelte';
  /** One of several choices in a scrolling `.chips` row. */
  let { active = false, onclick, children }: { active?: boolean; onclick: () => void; children: Snippet } = $props();
</script>
<button type="button" class="chip" class:active aria-pressed={active} {onclick}>{@render children()}</button>
