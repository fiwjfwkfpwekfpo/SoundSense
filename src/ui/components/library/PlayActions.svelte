<script lang="ts">
  import type { Track } from '../../../core/types';
  import { flyToMini } from '../../appearance/motion/runtime';
  import { useModel } from '../../state/context.svelte';
  import Button from '../common/Button.svelte';
  import IconButton from '../common/IconButton.svelte';
  import Icon from '../../icons/Icon.svelte';
  /** Play a list in order or shuffled. */
  let { tracks }: { tracks: readonly Track[] } = $props();
  const ui = useModel();
  function listen(shuffle = false) {
    const ids = tracks.map(t => t.id);
    if (shuffle) for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j]!, ids[i]!]; }
    ui.play(ids); if (shuffle) ui.api.player.setShuffle(true);
  }
  // The shuffle button shows the player's shuffle while this list is playing; there it switches shuffle, elsewhere it starts the list shuffled.
  let playingHere = $derived(!!ui.track && tracks.some(track => track.id === ui.track!.id));
  let shuffled = $derived(playingHere && !!ui.player?.shuffle);
</script>
<div class="actions"><Button wide onclick={event => { listen(); flyToMini(event.currentTarget as HTMLElement); }} disabled={!tracks.length}><Icon name="play" size="s" />{ui.t('playlist.listen')}</Button><IconButton icon="shuffle" surface class="shuffle" label={ui.t('playlist.shuffle')} pressed={shuffled} disabled={!tracks.length} onclick={() => { if (playingHere) ui.api.player.setShuffle(!shuffled); else listen(true); }} /></div>
<style>
  .actions { display: flex; align-items: center; gap: var(--space-3); width: 100%; }
  .actions :global(.shuffle) { min-width: calc(var(--touch-size) + var(--space-5)); position: relative; }
  /* On: accent icon, tinted round, accent outline and a dot, so it reads at a glance. */
  .actions :global(.shuffle[aria-pressed='true']) { color: var(--color-accent); border-color: var(--color-accent); background: color-mix(in srgb, var(--color-accent) 22%, var(--color-surface-2)); }
  .actions :global(.shuffle[aria-pressed='true'])::after { content: ''; position: absolute; bottom: calc(var(--space-1) / 2); left: 50%; transform: translateX(-50%); width: var(--space-1); height: var(--space-1); border-radius: var(--radius-full); background: var(--color-accent); }
  @media (min-width: 700px) { .actions { max-width: 420px; } }
  @media (min-width: 900px) { .actions { max-width: 300px; } }
</style>
