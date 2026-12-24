<script lang="ts">
  import { formatTime } from '../../../core/format';
  import { useModel } from '../../state/context.svelte';
  import ActionRow from '../common/ActionRow.svelte';
  const ui = useModel();
  function set(value: number | 'track' | null) { ui.api.player.setSleepTimer(value); ui.nav.dismissSheet(); }
</script>
{#if ui.clock.sleepTimer}<p class="hint">{ui.t('sleep.remaining', { time: formatTime(Math.ceil(ui.clock.sleepTimer.remaining)) })}</p>{/if}
{#each [15, 30, 45, 60] as minutes}<ActionRow icon="clock" label={ui.t('sleep.minutes', { count: minutes })} onclick={() => set(minutes)} />{/each}
<ActionRow icon="music" label={ui.t('sleep.track')} onclick={() => set('track')} />
{#if ui.player?.sleepTimer}<ActionRow icon="close" label={ui.t('sleep.off')} onclick={() => set(null)} />{/if}
<style>
  .hint { margin-bottom: var(--space-5); }
</style>
