<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { motionTransition } from '../../appearance/motion/runtime';
  import Icon from '../../icons/Icon.svelte';
  import type { IconName } from '../../icons/Icon.svelte';
  // Dropdown that opens right at its button. The list is placed in the app root so a clipped parent cannot hide it.
  const uid = $props.id();
  let { id = uid, value, options, label, onchange, compact = false, icon = 'chevron-down', disabled = false }: {
    id?: string; value: string; options: readonly { value: string; label: string }[]; label: string;
    onchange: (value: string) => void; compact?: boolean; icon?: IconName; disabled?: boolean;
  } = $props();
  let open = $state(false), active = $state(0), up = $state(false);
  let place = $state({ left: 0, top: 0, width: 0, max: 0 });
  let button: HTMLButtonElement, list = $state<HTMLElement>();
  let current = $derived(options.find(option => option.value === value));
  // Inside a modal sheet the list must live in that sheet, or the sheet's top layer covers it.
  function host() { return button.closest<HTMLElement>('dialog') ?? button.closest<HTMLElement>('.device') ?? document.body; }
  function measure() {
    const root = host(), box = button.getBoundingClientRect(), frame = root.getBoundingClientRect(), gap = 6, edge = 8;
    const below = frame.bottom - box.bottom - gap - edge, above = box.top - frame.top - gap - edge;
    const wanted = Math.min(options.length * 44 + 12, 360);
    up = below < wanted && above > below;
    const width = Math.max(box.width, 180);
    const left = Math.min(Math.max(box.right - width, frame.left + edge), frame.right - width - edge) - frame.left;
    place = { left: left + root.scrollLeft, top: up ? frame.bottom - box.top + gap - root.scrollTop : box.bottom - frame.top + gap + root.scrollTop, width, max: Math.max(120, up ? above : below) };
    return box.bottom > frame.top && box.top < frame.bottom;
  }
  async function show() {
    if (disabled) return;
    measure(); active = Math.max(0, options.findIndex(option => option.value === value)); open = true;
    await tick(); list?.focus({ preventScroll: true });
    list?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }
  function close(focus = true) { if (!open) return; open = false; if (focus) button?.focus({ preventScroll: true }); }
  function pick(next: string) { close(); if (next !== value) onchange(next); }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); active = (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length; list?.children[active]?.scrollIntoView({ block: 'nearest' }); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); active = event.key === 'Home' ? 0 : options.length - 1; }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); const option = options[active]; if (option) pick(option.value); }
  }
  function buttonKey(event: KeyboardEvent) { if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); void show(); } }
  function outside(event: Event) { const target = event.target as Node; if (!button?.contains(target) && !list?.contains(target)) close(false); }
  // The list follows its button while the page scrolls and closes once the button is out of sight.
  function scrolled(event: Event) { const target = event.target; if ((target === document || (target instanceof Node && target.contains(button))) && !measure()) close(false); }
  $effect(() => {
    if (!open) return;
    document.addEventListener('pointerdown', outside, true); document.addEventListener('scroll', scrolled, true); window.addEventListener('resize', resized);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', resized); };
  });
  function resized() { measure(); }
  onDestroy(() => { open = false; });
  function portal(node: HTMLElement) { host().appendChild(node); return { destroy() { node.remove(); } }; }
</script>
<button {id} bind:this={button} class="picker" class:compact class:open aria-label={label} aria-haspopup="listbox" aria-expanded={open} {disabled} onclick={() => open ? close() : void show()} onkeydown={buttonKey}>
  {#if !compact}<span class="value">{current?.label}</span>{/if}<Icon name={icon} size="s" />
</button>
{#if open}
  <div class="pop" class:up bind:this={list} use:portal transition:motionTransition={{ group: 'general' }} role="listbox" tabindex="-1" aria-label={label} aria-activedescendant={`${uid}-${active}`} onkeydown={key}
    style:left={`${place.left}px`} style:top={up ? undefined : `${place.top}px`} style:bottom={up ? `${place.top}px` : undefined} style:min-width={`${place.width}px`} style:max-height={`${place.max}px`}>
    {#each options as option, index (option.value)}
      <button id={`${uid}-${index}`} class="option" class:active={index === active} role="option" aria-selected={option.value === value} tabindex="-1" onpointerenter={() => active = index} onclick={() => pick(option.value)}><span>{option.label}</span>{#if option.value === value}<Icon name="check" size="s" />{/if}</button>
    {/each}
  </div>
{/if}
<style>
  .picker { display: inline-flex; align-items: center; justify-content: end; gap: var(--space-2); min-height: calc(var(--touch-size) - var(--space-2)); max-width: 100%; padding: 0 var(--space-2) 0 var(--space-3); border-radius: var(--radius-full); background: var(--color-surface-1); border: var(--border-width) solid var(--color-border); color: var(--color-text); font-size: calc(var(--font-size-s) * var(--font-scale)); cursor: pointer; transition: transform var(--motion-button-duration) var(--motion-button-easing), opacity var(--motion-button-duration) var(--motion-button-easing), background var(--motion-button-duration), border-color var(--motion-button-duration); }
  .picker:hover:not(:disabled), .picker.open { background: var(--color-surface-2); border-color: var(--color-accent); }
  .picker:disabled { opacity: var(--opacity-muted); cursor: default; }
  .picker > :global(svg) { color: var(--color-text-muted); transition: rotate var(--motion-button-duration) var(--motion-button-easing); flex: none; }
  .picker.open:not(.compact) > :global(svg) { rotate: 180deg; }
  .value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .compact { width: var(--touch-size); height: var(--touch-size); min-height: 0; padding: 0; justify-content: center; border-color: transparent; }
  .pop { position: absolute; z-index: calc(var(--z-overlay) + 2); display: grid; align-content: start; gap: var(--space-1); padding: var(--space-1); overflow-y: auto; overscroll-behavior: contain; border-radius: var(--radius-m); background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); box-shadow: var(--shadow-sheet); outline: none; }
  .option { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: 40px; padding: 0 var(--space-3); border-radius: var(--radius-s); color: var(--color-text-muted); text-align: start; white-space: nowrap; font-size: calc(var(--font-size-s) * var(--font-scale)); cursor: pointer; }
  .option.active { background: var(--color-surface-3); color: var(--color-text); }
  .option[aria-selected='true'] { color: var(--color-text); font-weight: var(--font-weight-semibold); }
  .option > :global(svg) { color: var(--color-accent); flex: none; }
</style>
