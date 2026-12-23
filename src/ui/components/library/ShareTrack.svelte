<script lang="ts">
  import { isDesktop } from '../../../platform/system/desktop';
  import { Capacitor } from '@capacitor/core';
  import { useModel } from '../../state/context.svelte';
  import { sourceLink, type ShareLink } from '../../../core/importing/share';
  import type { Track } from '../../../core/types';
  import ServiceIcon from '../common/ServiceIcon.svelte';
  let { track }: { track: Track } = $props();
  const ui = useModel();
  let links = $state.raw<ShareLink[]>([]), busy = $state(false);
  let protectedTrack = $derived(track.playbackHint === 'protected' || track.playbackHint === 'preview');
  $effect(() => {
    const controller = new AbortController();
    links = track.sources.flatMap(source => sourceLink(source) ?? []);
    void ui.api.shareLinks?.(track, value => links = value, controller.signal).catch(() => {});
    return () => controller.abort();
  });
  async function save(send: boolean) {
    if (busy || protectedTrack) return;
    busy = true;
    try { await ui.api.exportTrack?.(track, send); } catch { ui.notify('share.failed'); } finally { busy = false; }
  }
  async function copy(url: string) {
    try { await navigator.clipboard.writeText(url); ui.notify('track.shared'); } catch { ui.notify('share.copyFailed'); }
  }
</script>
<h3>{ui.t('share.file')}</h3>
<div class="row"><button disabled={busy || protectedTrack || !ui.api.exportTrack || !isDesktop() && !Capacitor.isNativePlatform()} onclick={() => save(false)}>{ui.t('share.save')}</button>
{#if Capacitor.isNativePlatform()}<button disabled={busy || protectedTrack} onclick={() => save(true)}>{ui.t('share.send')}</button>{/if}</div>
{#if protectedTrack}<p>{ui.t('share.protected')}</p>{/if}
<h3>{ui.t('share.links')}</h3>
{#each links as link (link.service)}<div class="row"><ServiceIcon service={link.service} /><strong>{ui.t('source.' + link.service)}</strong><button onclick={() => copy(link.url)}>{ui.t('track.copy')}</button><a href={link.url} target="_blank" rel="noreferrer">{ui.t('share.open')}</a></div>{/each}
<style>
  h3 { margin-block: var(--space-3); }
  .row { display: flex; align-items: center; gap: var(--space-3); min-height: var(--touch-size); }
  strong { flex: 1; }
  button, a { color: var(--color-text); padding: var(--space-2); }
</style>
