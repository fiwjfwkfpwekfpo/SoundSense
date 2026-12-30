<script lang="ts">
  import { useModel } from '../../state/context.svelte';
  import IconButton from '../common/IconButton.svelte';
  import type { IconName } from '../../icons/Icon.svelte';
  import { desktop } from '../../../platform/system/desktop';
  import { shortcutKeys } from '../../state/shortcuts';
  /** A playback command with its icon, label and state. Commands the app does not know go to plugins. */
  let { command, icon, label, size = 'm', surface = false, accent = false, class: name }: {
    command: string; icon?: IconName; label?: string; size?: 's' | 'm' | 'l'; surface?: boolean; accent?: boolean; class?: string;
  } = $props();
  const ui = useModel();
  let view = $derived.by((): { icon: IconName; label: string; pressed?: boolean; filled?: boolean; run: () => void } => {
    const player = ui.api.player, state = ui.player;
    switch (command) {
      case 'toggle': return { icon: state?.playing ? 'pause' : 'play', label: ui.t(state?.playing ? 'player.pause' : 'player.play'), run: () => player.toggle() };
      case 'previous': return { icon: icon ?? 'previous', label: label ?? ui.t('player.previous'), run: () => player.previous() };
      case 'next': return { icon: icon ?? 'next', label: label ?? ui.t('player.next'), run: () => player.next() };
      case 'shuffle': return { icon: icon ?? 'shuffle', label: label ?? ui.t('player.shuffle'), pressed: !!state?.shuffle, run: () => player.setShuffle(!ui.player?.shuffle) };
      case 'repeat': return { icon: state?.repeat === 'one' ? 'repeat-one' : icon ?? 'repeat', label: ui.t(`player.repeat.${state?.repeat ?? 'off'}`), pressed: !!state && state.repeat !== 'off', run: () => player.cycleRepeat() };
      case 'like': return { icon: icon ?? 'heart', label: ui.t(ui.track?.liked ? 'track.unlike' : 'track.like'), pressed: !!ui.track?.liked, filled: !!ui.track?.liked, run: () => { if (ui.track) ui.like(ui.track); } };
      case 'lyrics': return { icon: icon ?? 'lyrics', label: label ?? ui.t('lyrics.title'), run: () => ui.nav.open('lyrics') };
      default: return { icon: icon ?? 'more', label: label ?? command, run: () => ui.api.extensions.events.emit('ui:command', { command, slot: 'playerButtons', trackId: ui.track?.id }) };
    }
  });
</script>
<IconButton icon={view.icon} label={view.label} title={desktop && shortcutKeys[command] ? `${view.label} (${shortcutKeys[command]})` : undefined} pressed={view.pressed} filled={view.filled} {size} {surface} {accent} class={name} onclick={view.run} />
