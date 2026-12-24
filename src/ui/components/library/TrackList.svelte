<script lang="ts">
  import type { Track } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import TrackRow from './TrackRow.svelte';
  import VirtualList from './VirtualList.svelte';
  /** Tracks that play as one queue. `limit` shows only the first ones, the queue still holds them all. */
  let { tracks, limit, animateChanges = false }: { tracks: readonly Track[]; limit?: number; animateChanges?: boolean } = $props();
  const ui = useModel();
</script>
{#snippet row(track: Track, index: number)}<TrackRow {track} active={ui.player?.trackId === track.id} onplay={() => ui.play(tracks.map(item => item.id), index)} />{/snippet}
{#if limit === undefined}<VirtualList {animateChanges} items={tracks} itemKey={track => track.id} children={row} />
{:else}{#each tracks.slice(0, limit) as track, index (track.id)}{@render row(track, index)}{/each}{/if}
