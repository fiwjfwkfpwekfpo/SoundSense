<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import ActionRow from '../common/ActionRow.svelte';
  import Button from '../common/Button.svelte';
  /** Playlist menu and, with `deleting`, the only confirmation in the app. */
  let { playlistId, deleting = false }: { playlistId: string; deleting?: boolean } = $props();
  const ui = useModel();
  function remove() { ui.api.library.deletePlaylist(playlistId); ui.nav.dismissSheet(); ui.nav.back(); }
  function shuffle() { ui.play(ui.api.library.getPlaylistTracks(playlistId).map(track => track.id)); ui.api.player.setShuffle(true); ui.nav.dismissSheet(); }
</script>
{#if deleting}
  <p class="hint">{ui.t('playlist.deleteConfirm')}</p>
  <Button wide onclick={remove}>{ui.t('playlist.delete')}</Button><Button variant="ghost" wide onclick={() => ui.nav.dismissSheet()}>{ui.t('common.cancel')}</Button>
{:else}
  <ActionRow icon="plus" label={ui.t('playlist.importLink')} onclick={() => ui.nav.go({ name: 'import', destination: playlistId })} />
  {#if playlistId !== 'liked'}<ActionRow icon="close" label={ui.t('playlist.delete')} onclick={() => ui.nav.replaceSheet({ kind: 'deletePlaylist', playlistId })} />{/if}
  <ActionRow icon="shuffle" label={ui.t('playlist.shuffle')} onclick={shuffle} />
  <ActionRow icon="library" label={ui.t('nav.library')} chevron onclick={() => ui.nav.go({ name: 'library', tab: 'playlists' })} />
{/if}
<style>
  .hint { margin-bottom: var(--space-5); }
</style>
