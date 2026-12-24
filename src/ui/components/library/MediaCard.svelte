<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Artwork } from '../../../core/types';
  import Cover from './Cover.svelte';
  /** Cover with a caption: playlists, albums, singles, artists. A strip gives the card its own size, a `.card-grid` stretches it to the column. */
  let { artwork, title, detail, label, round = false, heart = false, busy = false, overlay, onclick }: {
    artwork: Artwork; title: string; detail?: string; label?: string; round?: boolean; heart?: boolean; busy?: boolean; overlay?: Snippet; onclick: () => void;
  } = $props();
</script>
<button class:round aria-label={label} aria-busy={busy || undefined} {onclick}><span class="art"><Cover {artwork} {round} {heart} />{@render overlay?.()}</span><strong>{title}</strong>{#if detail}<small>{detail}</small>{/if}</button>
<style>
  button { display: flex; flex-direction: column; flex-shrink: 0; width: var(--card-size, var(--cover-card)); min-width: 0; text-align: start; }
  .art { position: relative; width: 100%; aspect-ratio: 1; border-radius: var(--radius-m); margin-bottom: var(--space-2); }
  strong, small { width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  strong { font-size: calc(var(--font-size-m) * var(--font-scale)); font-weight: var(--font-weight-semibold); }
  small { margin-top: var(--space-1); color: var(--color-text-muted); font-size: calc(var(--font-size-s) * var(--font-scale)); }
  .round { align-items: center; text-align: center; }
  .round .art { width: min(100%, var(--card-width)); border-radius: var(--radius-full); margin-bottom: var(--space-4); }
  [aria-busy='true'] .art { opacity: .5; }
</style>
