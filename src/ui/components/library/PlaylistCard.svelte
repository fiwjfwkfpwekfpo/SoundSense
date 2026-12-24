<script lang="ts">
  import type { Playlist } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import MediaCard from './MediaCard.svelte';
  const ui = useModel();
  let { playlist }: { playlist: Playlist } = $props();
  let count = $derived(playlist.link ? playlist.count : playlist.trackIds.length);
  let details = $derived([playlist.author, count === undefined ? '' : ui.count(count)].filter(Boolean).join(' · '));
</script>
<MediaCard artwork={playlist.artwork} heart={playlist.kind === 'liked'} title={ui.playlistTitle(playlist)} detail={details} label={[ui.playlistTitle(playlist), details].filter(Boolean).join(', ')} onclick={() => ui.nav.go(playlist.link ? { name: 'collection', id: playlist.id, playlist } : { name: 'playlist', id: playlist.id })} />
