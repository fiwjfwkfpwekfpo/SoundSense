<script lang="ts">
  import type { AlbumGroup } from './library-groups';
  import { useModel } from '../../state/context.svelte';
  import MediaCard from './MediaCard.svelte';
  const ui = useModel();
  let { album }: { album: AlbumGroup } = $props();
</script>
<MediaCard artwork={album.artwork} title={album.title} detail={`${album.artist}${album.year ? ` · ${album.year}` : ''}`} label={`${album.title}, ${album.artist}`} onclick={() => ui.nav.go({ name: 'album', id: album.id })} />
