<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Artwork } from '../../../core/types';
  import Cover from './Cover.svelte';
  /** Small cover, title and a line under it. Rows of playable tracks are TrackRow; this one is for everything else. */
  let { artwork, title, subtitle, round = false, heart = false, active = false, disabled = false, leading, trailing, onclick }: {
    artwork?: Artwork; title: string; subtitle?: string; round?: boolean; heart?: boolean; active?: boolean; disabled?: boolean; leading?: Snippet; trailing?: Snippet; onclick?: () => void;
  } = $props();
</script>
{#snippet content()}{@render leading?.()}<span class="art" class:round>{#if artwork}<Cover {artwork} {round} {heart} />{/if}</span><span class="text"><strong>{title}</strong>{#if subtitle}<small>{subtitle}</small>{/if}</span>{@render trailing?.()}{/snippet}
{#if onclick}<button class="row" class:active {disabled} {onclick}>{@render content()}</button>{:else}<div class="row" class:active>{@render content()}</div>{/if}
<style>
  .row { display: flex; align-items: center; gap: var(--space-3); width: 100%; min-width: 0; min-height: var(--track-height); border-radius: var(--radius-s); text-align: start; }
  .art { flex: none; width: var(--cover-row); height: var(--cover-row); border-radius: var(--radius-s); overflow: hidden; }
  .art.round { border-radius: var(--radius-full); }
  .text { display: grid; gap: var(--space-1); flex: 1; min-width: 0; }
  strong, .text small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  strong { font-size: calc(var(--font-size-m) * var(--font-scale)); font-weight: var(--font-weight-semibold); line-height: var(--line-height-heading); }
  small { color: var(--color-text-muted); font-size: calc(var(--font-size-sm) * var(--font-scale)); }
  .active strong { color: var(--palette-accentMutedText); }
</style>
