<script lang="ts">
  import type { Playlist } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import Cover from './Cover.svelte';
  const ui = useModel();
  let { playlist }: { playlist: Playlist } = $props();
</script>
<button onclick={() => ui.nav.go({ name: 'playlist', id: playlist.id })} aria-label={`${ui.playlistTitle(playlist)}, ${ui.count(playlist.trackIds.length)}`}><span class="art"><Cover artwork={playlist.artwork} heart={playlist.kind === 'liked'} /></span><strong>{ui.playlistTitle(playlist)}</strong><span class="count">{ui.count(playlist.trackIds.length)}</span></button>
<style>
  /* A strip gives the card its own size; a grid (.card-grid) stretches it to the column. */
  button { display: flex; flex-direction: column; flex-shrink: 0; width: var(--card-size, var(--cover-card)); min-width: 0; text-align: start; }
  .art { width: 100%; aspect-ratio: 1; border-radius: var(--radius-m); margin-bottom: var(--space-2); }
  strong { width: 100%; font-size: calc(var(--font-size-m) * var(--font-scale)); font-weight: var(--font-weight-semibold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .count { font-size: calc(var(--font-size-s) * var(--font-scale)); color: var(--color-text-muted); margin-top: var(--space-1); }
</style>
