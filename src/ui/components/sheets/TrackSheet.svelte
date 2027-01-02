<script lang="ts">
  import { formatTime } from '../../../core/format';
  import type { Track } from '../../../core/types';
  import type { IconName } from '../../icons/Icon.svelte';
  import { useModel } from '../../state/context.svelte';
  import ActionRow from '../common/ActionRow.svelte';
  import MediaRow from '../library/MediaRow.svelte';
  /** What can be done with a track, from a list or from the player. */
  let { track, player = false }: { track: Track; player?: boolean } = $props();
  const ui = useModel();
  let local = $derived(track.sources.some(source => source.kind === 'local'));
  let replaceable = $derived(!!ui.api.replaceTrack && !local && ui.api.library.getTrack(track.id) !== undefined);
  let actions = $derived(ui.contributions('trackMenu').filter(item => (item.command !== 'replace' || replaceable) && (item.command !== 'download' || ui.api.capabilities?.downloads !== false && !local)));
  let demo = $derived(ui.api.offline ? undefined : ui.t('common.mock'));
  let route = $derived(ui.nav.state.route);
  const titles = (command: string, key: string) => ui.t(command === 'like' && track.liked ? 'track.unlike' : command === 'download' && track.downloaded ? 'track.removeDownload' : key);
  function enqueue(next: boolean) { ui.api.player.enqueue(track.id, next); ui.notify(next ? 'track.willPlayNext' : 'track.enqueued'); }
  function download() {
    const offline = ui.api.offline, had = track.downloaded;
    if (offline) void (had ? offline.remove(track.id) : offline.download(track)).then(() => ui.notify(had ? 'offline.removed' : 'offline.queued')).catch(() => ui.notify('offline.failed'));
    else { ui.api.library.setDownloaded(track.id, !had); if (!had) ui.notify('track.downloaded'); }
  }
  function run(command: string) {
    // These open something of their own, which also closes this sheet.
    if (command === 'playlist') { ui.nav.replaceSheet({ kind: 'addPlaylist', trackId: track.id }); return; }
    if (command === 'share' || command === 'replace') { ui.nav.replaceSheet({ kind: command, trackId: track.id }); return; }
    if (command === 'artist') { ui.nav.go({ name: 'artist', id: track.artist.id }); return; }
    if (command === 'like') ui.like(track);
    else if (command === 'next' || command === 'enqueue') enqueue(command === 'next');
    else if (command === 'download') download();
    else ui.api.extensions.events.emit('ui:command', { command, slot: 'trackMenu', trackId: track.id });
    ui.nav.dismissSheet();
  }
  function removeFromPlaylist() { if (route.name === 'playlist') ui.removeFromPlaylist(route.id, track.id); ui.nav.dismissSheet(); }
</script>
{#snippet source()}<small class="source">{ui.t(`source.${track.sources[0]?.kind ?? 'local'}`)}</small>{/snippet}
<div class="summary"><MediaRow artwork={track.artwork} title={track.title} subtitle={track.artist.name} trailing={source} /></div>
{#if player}
  <ActionRow icon="clock" label={ui.t('sleep.title')} note={ui.clock.sleepTimer ? formatTime(Math.ceil(ui.clock.sleepTimer.remaining)) : undefined} onclick={() => ui.nav.replaceSheet({ kind: 'sleepTimer' })} />
  <ActionRow icon="queue" label={ui.t('queue.title')} chevron onclick={() => ui.nav.open('queue')} />
  {#if ui.api.capabilities?.soundProcessing !== false}<ActionRow icon="sliders" label={ui.t('player.sound')} onclick={() => ui.nav.replaceSheet({ kind: 'sound' })} />{/if}
  {#if ui.api.trims && track.duration > 1}<ActionRow icon="scissors" label={ui.t('trim.title')} note={ui.cuts(track.id).length ? `−${formatTime(Math.round(track.duration - ui.length(track)))}` : undefined} onclick={() => ui.nav.replaceSheet({ kind: 'trim', trackId: track.id })} />{/if}
  {#if ui.api.ownLyrics}<ActionRow icon="lyrics" label={ui.t('lyricsEdit.title')} onclick={() => ui.nav.replaceSheet({ kind: 'lyricsEditor', trackId: track.id })} />{/if}
  {#if ui.api.capabilities?.downloads !== false && !local}<ActionRow icon="download" label={titles('download', 'track.download')} note={demo} onclick={() => run('download')} />{/if}
  <ActionRow icon="artist" label={ui.t('track.artist')} onclick={() => run('artist')} />
  {#if replaceable}<ActionRow icon="sort" label={ui.t('track.replace')} onclick={() => run('replace')} />{/if}
  <ActionRow icon="share" label={ui.t('track.share')} onclick={() => run('share')} />
{:else}
  {#each actions as item (item.id)}<ActionRow icon={item.icon as IconName} filled={item.command === 'like' && track.liked} label={titles(item.command, item.titleKey)} note={item.command === 'download' ? demo : undefined} onclick={() => run(item.command)} />{/each}
  {#if route.name === 'playlist'}<ActionRow icon="close" label={ui.t('playlist.removeTrack')} onclick={removeFromPlaylist} />{/if}
{/if}
<style>
  .summary { padding-bottom: var(--space-2); margin-bottom: var(--space-2); border-bottom: var(--border-width) solid var(--color-border); }
  .source { flex: none; color: var(--color-text-muted); font-size: calc(var(--font-size-xs) * var(--font-scale)); }
</style>
