<script lang="ts">
  import { untrack } from 'svelte';
  import { useModel } from '../../state/context.svelte';
  import { visibility } from '../../state/visibility.svelte';
  /**
   * Motion artwork over the player cover: a Yandex Music track video (plain MP4) or an
   * Apple Music album video (HLS). It fades in only once the
   * video really plays, so a slow or missing video never hides the static cover.
   * Muted, looping, paused while the app is in the background; a track that starts there
   * gets its video when the app is back.
   */
  const ui = useModel();
  let url = $state<string>(), shown = $state(false), video = $state<HTMLVideoElement>();
  let hls: import('hls.js').default | undefined;
  let trackId = $derived(ui.track?.id);
  let services = $derived(`${ui.settings.values.liveCovers === true ? 'apple' : ''}${ui.settings.values.liveCoversYandex === true ? 'yandex' : ''}`);
  // The track to show a video for; none while a change waits for the app to come back.
  let wanted = $state<string>();
  $effect(() => { const id = trackId; if (!visibility.hidden) wanted = id; else if (untrack(() => wanted) !== id) wanted = undefined; });
  $effect(() => {
    const id = wanted, track = id ? untrack(() => ui.api.library.getTrack(id)) : undefined; url = undefined; shown = false;
    if (!track || !services || !ui.api.liveCovers) return;
    const controller = new AbortController();
    // Not during a quick skip through the queue.
    const timer = setTimeout(() => { void ui.api.liveCovers!.find(track, controller.signal).then(value => { if (!controller.signal.aborted) url = value; }).catch(() => {}); }, 500);
    return () => { clearTimeout(timer); controller.abort(); };
  });
  $effect(() => {
    const element = video, source = url; hls?.destroy(); hls = undefined;
    if (!element || !source) return;
    let cancelled = false;
    // A plain video file plays directly; only HLS playlists need hls.js.
    if (!/\.m3u8(?:$|\?)/i.test(source)) { element.src = source; play(element); return () => { element.removeAttribute('src'); element.load(); }; }
    // hls.js first: it can cap the rendition to the cover's size (Apple's masters go up to 4K).
    void import('hls.js').then(({ default: Hls }) => {
      if (cancelled) return;
      if (!Hls.isSupported()) { if (element.canPlayType('application/vnd.apple.mpegurl')) { element.src = source; play(element); } return; }
      // Lowest rendition that is still sharp at cover size: the video is small on screen.
      hls = new Hls({ capLevelToPlayerSize: true, maxBufferLength: 12, startLevel: -1 });
      hls.loadSource(source); hls.attachMedia(element); play(element);
    }).catch(() => {});
    return () => { cancelled = true; hls?.destroy(); hls = undefined; element.removeAttribute('src'); element.load(); };
  });
  function play(element: HTMLVideoElement) { if (!untrack(() => visibility.hidden)) void element.play().catch(() => {}); }
  $effect(() => { const hidden = visibility.hidden, element = untrack(() => video); if (!element) return; if (hidden) element.pause(); else play(element); });
</script>
{#if url}<video class="live" class:shown bind:this={video} muted loop playsinline autoplay={!visibility.hidden} disablepictureinpicture aria-hidden="true" onplaying={() => shown = true} onerror={() => { shown = false; url = undefined; }}></video>{/if}
<style>
  .live { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: inherit; opacity: 0; transition: opacity var(--motion-cover-duration) var(--motion-cover-easing); pointer-events: none; }
  .live.shown { opacity: 1; }
</style>
