<script lang="ts" generics="Item extends { id: string }">
  import { onMount, type Snippet } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { layout } from '../../state/layout.svelte';
  import SectionLink from '../common/SectionLink.svelte';
  /** A titled set of cards: a strip on a narrow screen, one row on a wide one. The heading opens all of them in place. */
  let { id, title, items, card }: { id: string; title: string; items: readonly Item[]; card: Snippet<[Item]> } = $props();
  const STRIP = 12;
  const view = useModel().nav.view;
  // svelte-ignore state_referenced_locally
  const openKey = `open:${id}`, scrollKey = `scroll:${id}`;
  let open = $state(!!view[openKey]), columns = $state(4), width = $state(0);
  let row = $state<HTMLElement>();
  let grid = $derived(open || layout.wide);
  let shown = $derived(open ? items : items.slice(0, layout.wide ? columns : STRIP));
  let more = $derived(items.length > (layout.wide ? columns : 2));
  $effect(() => { void width; if (row && grid) columns = getComputedStyle(row).gridTemplateColumns.split(' ').length; });
  onMount(() => { if (row && !grid) row.scrollLeft = Number(view[scrollKey] ?? 0); });
</script>
<section>
  <SectionLink {title} count={items.length} {open} onclick={more ? () => { open = !open; view[openKey] = open; } : undefined} />
  <div class={grid ? 'card-grid' : 'card-strip'} bind:this={row} bind:clientWidth={width} onscroll={() => { if (row && !grid) view[scrollKey] = row.scrollLeft; }}>{#each shown as item (item.id)}{@render card(item)}{/each}</div>
</section>
<style>
  section { margin-top: var(--space-5); }
</style>
