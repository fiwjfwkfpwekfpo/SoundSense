<script lang="ts">
  import AppearancePanel from '../../appearance/AppearancePanel.svelte';
  import { useModel } from '../../state/context.svelte';
  import { layout } from '../../state/layout.svelte';
  import type { SheetState } from '../../state/navigation.svelte';
  import Button from '../common/Button.svelte';
  import Sheet from '../common/Sheet.svelte';
  import ReplaceTrack from '../library/ReplaceTrack.svelte';
  import AudioSettings from '../player/AudioSettings.svelte';
  import LyricsEditor from '../player/LyricsEditor.svelte';
  import TrimEditor from '../player/TrimEditor.svelte';
  import AddToPlaylistSheet from './AddToPlaylistSheet.svelte';
  import CloseWindowSheet from './CloseWindowSheet.svelte';
  import PlaylistSheet from './PlaylistSheet.svelte';
  import ShareSheet from './ShareSheet.svelte';
  import SleepTimerSheet from './SleepTimerSheet.svelte';
  import TrackSheet from './TrackSheet.svelte';
  import UpdateSheet from './UpdateSheet.svelte';
  const ui = useModel();
  const titles: Record<Exclude<SheetState['kind'], 'appearance' | 'update'>, string> = {
    track: 'common.menu', playerMenu: 'player.menu', playlistMenu: 'playlist.menu', deletePlaylist: 'playlist.delete', addPlaylist: 'common.selectPlaylist',
    share: 'track.shareTitle', replace: 'track.replace', trim: 'trim.title', lyricsEditor: 'lyricsEdit.title', sound: 'player.sound', sleepTimer: 'sleep.title', playbackPower: 'background.title', closeWindow: 'window.closeTitle',
  };
  let sheet = $derived(ui.nav.state.sheet);
  let track = $derived(sheet && 'trackId' in sheet ? ui.api.library.getTrack(sheet.trackId) : ui.track);
  let title = $derived(!sheet ? '' : sheet.kind === 'update' ? ui.t('update.phase.available', { version: ui.updateState?.manifest?.version ?? '' }) : ui.t(sheet.kind === 'appearance' ? `appearance.axis.${sheet.axis}` : titles[sheet.kind]));
  function allowBackground() { ui.nav.dismissSheet(); void ui.api.playbackPower?.request().catch(() => ui.notify('background.failed')); }
</script>
{#if sheet}
  <Sheet {title} menu={['track', 'playerMenu', 'playlistMenu'].includes(sheet.kind)} wide={sheet.kind === 'trim' || sheet.kind === 'lyricsEditor'} dialog={sheet.kind === 'closeWindow'} panel={sheet.kind === 'sound' && layout.wide}>
    {#if (sheet.kind === 'track' || sheet.kind === 'playerMenu') && track}<TrackSheet {track} player={sheet.kind === 'playerMenu'} />
    {:else if sheet.kind === 'addPlaylist' && track}<AddToPlaylistSheet {track} />
    {:else if sheet.kind === 'replace' && track}{#key track.id}<ReplaceTrack {track} />{/key}
    {:else if sheet.kind === 'trim' && track}{#key track.id}<TrimEditor {track} />{/key}
    {:else if sheet.kind === 'lyricsEditor' && track}{#key track.id}<LyricsEditor {track} />{/key}
    {:else if sheet.kind === 'share' && track}{#key track.id}<ShareSheet {track} />{/key}
    {:else if sheet.kind === 'playlistMenu' || sheet.kind === 'deletePlaylist'}<PlaylistSheet playlistId={sheet.playlistId} deleting={sheet.kind === 'deletePlaylist'} />
    {:else if sheet.kind === 'sleepTimer'}<SleepTimerSheet />
    {:else if sheet.kind === 'sound'}<AudioSettings />
    {:else if sheet.kind === 'appearance'}{#key sheet.axis}<AppearancePanel axis={sheet.axis} />{/key}
    {:else if sheet.kind === 'update'}<UpdateSheet />
    {:else if sheet.kind === 'closeWindow'}<CloseWindowSheet />
    {:else if sheet.kind === 'playbackPower'}<p class="hint">{ui.t('background.hint')}</p><Button wide onclick={allowBackground}>{ui.t('background.configure')}</Button><Button variant="ghost" wide onclick={() => ui.nav.dismissSheet()}>{ui.t('background.later')}</Button>{/if}
  </Sheet>
{/if}
<style>
  .hint { margin-bottom: var(--space-5); }
</style>
