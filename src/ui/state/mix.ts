import { formatTime } from '../../core/format';
import type { UiModel } from './context.svelte';
/** What the DJ mode is doing with the playing track: mixing now, or a transition that is ready ahead. */
export function mixStatus(ui: UiModel): { mixing: boolean; text: string } | undefined {
  const state = ui.player; if (!ui.api.dj || !state) return undefined;
  if (state.crossfade?.beats) return { mixing: true, text: ui.t('dj.mixing') };
  const next = state.queue[state.currentIndex + 1]?.trackId, mix = state.trackId && next && state.repeat !== 'one' ? ui.api.dj.plan(state.trackId, next) : null;
  return mix && ui.clock.position < mix.at ? { mixing: false, text: ui.t('dj.ahead', { time: formatTime(ui.shown(mix.at)) }) } : undefined;
}
