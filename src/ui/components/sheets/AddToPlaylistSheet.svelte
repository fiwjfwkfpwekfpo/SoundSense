<script lang="ts">
  import type { Track } from '../../../core/types';
  import Icon from '../../icons/Icon.svelte';
  import { useModel } from '../../state/context.svelte';
  import Button from '../common/Button.svelte';
  import MediaRow from '../library/MediaRow.svelte';
  let { track }: { track: Track } = $props();
  const ui = useModel();
  let name = $state('');
  function add(playlistId: string) { ui.api.library.addToPlaylist(playlistId, track.id); ui.notify('track.addedPlaylist'); ui.nav.dismissSheet(); }
</script>
{#snippet plus()}<Icon name="plus" size="s" />{/snippet}
<form onsubmit={event => { event.preventDefault(); if (name.trim()) add(ui.api.library.createPlaylist(name)); }}>
  <label class="field">{ui.t('playlist.create')}<input bind:value={name} placeholder={ui.t('playlist.name')} maxlength="160" /></label>
  <Button wide disabled={!name.trim()}>{ui.t('playlist.createAndAdd')}</Button>
</form>
{#each ui.library?.playlists ?? [] as playlist (playlist.id)}<MediaRow artwork={playlist.artwork} heart={playlist.kind === 'liked'} title={ui.playlistTitle(playlist)} subtitle={ui.count(playlist.trackIds.length)} trailing={plus} onclick={() => add(playlist.id)} />{/each}
<style>
  form { margin-bottom: var(--space-4); }
</style>
