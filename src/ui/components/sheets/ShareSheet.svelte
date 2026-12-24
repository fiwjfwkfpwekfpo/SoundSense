<script lang="ts">
  import type { Track } from '../../../core/types';
  import { useModel } from '../../state/context.svelte';
  import Button from '../common/Button.svelte';
  import ShareTrack from '../library/ShareTrack.svelte';
  let { track }: { track: Track } = $props();
  const ui = useModel();
  let field: HTMLTextAreaElement;
  let text = $derived(ui.t('track.shareText', { title: track.title, artist: track.artist.name }));
  async function copy() {
    try { await navigator.clipboard.writeText(text); ui.notify('track.shared'); ui.nav.dismissSheet(); }
    catch { field.select(); }
  }
</script>
<ShareTrack {track} />
<textarea bind:this={field} data-share-text readonly aria-label={ui.t('track.shareTitle')}>{text}</textarea>
<Button wide onclick={copy}>{ui.t('share.copyText')}</Button>
<style>
  textarea { width: 100%; min-height: var(--cover-row); background: var(--color-surface-2); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-s); padding: var(--space-3); margin-bottom: var(--space-4); font-size: calc(var(--font-size-m) * var(--font-scale)); resize: none; }
</style>
