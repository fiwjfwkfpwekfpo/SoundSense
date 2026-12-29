<script lang="ts" generics="T">
  import type { TransitionConfig } from 'svelte/transition';
  import { motionElement } from '../../appearance/loader';
  import { readMotion, motionEasing } from '../../appearance/motion/runtime';
  import { untrack, type Snippet } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  let { items, itemKey, children, scroller, animateChanges = false }: { items: readonly T[]; itemKey: (item: T) => string; children: Snippet<[T, number]>; scroller?: HTMLElement; animateChanges?: boolean } = $props();
  const ui = useModel();
  let container: HTMLDivElement;
  let rowHeight = $state(68); let start = $state(0); let end = $state(25);
  const overscan = 6;
  let itemCount = $derived(items.length);
  let visible = $derived(items.slice(start, Math.max(start, end)));
  // Keep the membership delta for the update that actually changed the collection.
  // Mounts and unmounts caused only by virtual scrolling keep their normal zero cost.
  let previousIds: Set<string> | undefined;
  let previous: Set<string> | undefined, current: Set<string> | undefined;
  $effect.pre(() => {
    if (!animateChanges) return;
    const ids = new Set(items.map(itemKey));
    previous = previousIds; current = previousIds = ids;
    const frame = requestAnimationFrame(() => { previous = current; });
    return () => cancelAnimationFrame(frame);
  });
  function membership(node: HTMLElement, key: string) {
    return (context?: {direction: 'in' | 'out'}): TransitionConfig => {
      if (!previous || !current || previous.has(key) === current.has(key)) return {duration: 0};
      const selected = readMotion(node, 'general');
      if (!selected.duration || matchMedia('(prefers-reduced-motion: reduce)').matches) return {duration: 0};
      const out = context?.direction === 'out';
      node.inert = out;
      return {duration:selected.duration, easing:motionEasing(selected.easing), css:t => `opacity:${t};translate:${selected.effect === 'fade' ? 0 : (out ? -12 : 12) * (1-t)}px 0`};
    };
  }
  $effect(() => {
    const host = scroller ?? ui.scrollElement; if (!host || !container) return;
    const count = itemCount;
    let viewport = 0, top = 0, frame = 0;
    const range = () => {
      // Scrolling only reads scrollTop. Geometry and CSS are stable between
      // resizes/themes, and crossing a row boundary is the only reactive write.
      const offset = host.scrollTop - top, height = untrack(() => rowHeight);
      start = Math.max(0, Math.min(count, Math.floor(offset / height) - overscan));
      // Not cut to the count: a list that grows would drop its last row for a moment, and Svelte fails on a row that returns while it leaves.
      end = Math.max(0, Math.ceil((offset + viewport) / height)) + overscan;
    };
    const measure = () => {
      if (host.closest('[aria-hidden="true"]')) return;
      viewport = host.clientHeight;
      // Offset geometry excludes animated transforms. Measuring a scaled route's
      // rectangle here can displace an entire virtual window by thousands of pixels.
      const offsetTop = (element: HTMLElement) => {
        let value = 0;
        for (let box: HTMLElement | null = element; box; box = box.offsetParent as HTMLElement | null) value += box.offsetTop;
        return value;
      };
      top = offsetTop(container) - offsetTop(host);
      rowHeight = parseFloat(document.documentElement.style.getPropertyValue('--track-height')) || 68;
      if (count && host.scrollTop > top + count * untrack(() => rowHeight)) host.scrollTop = Math.max(0, top);
      range();
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure(); }); };
    measure(); host.addEventListener('scroll', range, { passive: true });
    const observer = new ResizeObserver(measure); observer.observe(host); observer.observe(container);
    if (container.parentElement) observer.observe(container.parentElement);
    window.addEventListener('app:theme', schedule); window.addEventListener('app:appearance', schedule);
    return () => { cancelAnimationFrame(frame); host.removeEventListener('scroll', range); observer.disconnect(); window.removeEventListener('app:theme', schedule); window.removeEventListener('app:appearance', schedule); };
  });
</script>
<div bind:this={container} class="virtual-list" use:motionElement={{id:'list',parameters:ui.appearance.elements.list}} style:height={`${items.length * rowHeight}px`} data-testid="virtual-list" data-total={items.length}>
  {#each visible as item, offset (itemKey(item))}<div class="virtual-row" transition:membership={itemKey(item)} style:height={`${rowHeight}px`} style:transform={`translateY(${(start + offset) * rowHeight}px)`}>{@render children(item, start + offset)}</div>{/each}
</div>
<style>
  .virtual-list { position: relative; width: 100%; overflow-anchor: none; }
  .virtual-row { position: absolute; inset: 0 0 auto; contain: layout style; }
</style>
