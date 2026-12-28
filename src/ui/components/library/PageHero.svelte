<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Artwork } from '../../../core/types';
  import Cover from './Cover.svelte';
  /** Top of a playlist or artist page: the cover beside the title. `children` go below, on a wide screen under the title. */
  let { artwork, title, detail, note, heart = false, round = false, children }: {
    artwork: Artwork; title: string; detail?: string; note?: string; heart?: boolean; round?: boolean; children?: Snippet;
  } = $props();
</script>
<div class="page-hero" class:round><span class="cover"><Cover {artwork} {heart} {round} /></span><div class="heading"><h1>{title}</h1>{#if detail}<p>{detail}</p>{/if}{#if note}<span>{note}</span>{/if}</div>{#if children}<div class="below">{@render children()}</div>{/if}</div>
<style>
  .page-hero { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: var(--space-5) var(--space-4); margin-bottom: var(--space-5); }
  .cover { width: var(--cover-playlist); height: var(--cover-playlist); border-radius: var(--radius-l); }
  .round .cover { border-radius: var(--radius-full); }
  .heading { min-width: 0; }
  .below { grid-column: 1 / -1; }
  h1 { font-size: calc(var(--font-size-2xl) * var(--font-scale)); line-height: var(--line-height-tight); letter-spacing: var(--letter-spacing-tight); overflow-wrap: anywhere; }
  p { font-size: calc(var(--font-size-m) * var(--font-scale)); color: var(--color-text-muted); margin-top: var(--space-2); }
  .heading > span { display: block; margin-top: var(--space-2); font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); }
  @media (min-width: 700px) {
    .page-hero:has(.below) { row-gap: var(--space-4); column-gap: var(--space-6); }
    .page-hero:has(.below) .cover { grid-row: span 2; }
    .page-hero:has(.below) .heading { align-self: end; }
    .below { grid-column: 2; align-self: start; }
  }
  @media (min-width: 900px) { .cover { width: calc(var(--cover-playlist) * 1.5); height: calc(var(--cover-playlist) * 1.5); } }
</style>
