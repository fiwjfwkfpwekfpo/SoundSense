import type { UiModel } from './context.svelte';

/** Shown in the hints of the buttons that do the same. */
export const shortcutKeys: Readonly<Record<string, string>> = { toggle: 'Space', previous: 'Ctrl + ←', next: 'Ctrl + →', like: 'L', mute: 'M' };
const STEP = 5, VOLUME = .05;
const TYPING = 'input:not([type=range]), textarea, select, [contenteditable]';
/** These use the arrows themselves. */
const ARROWS = 'input, [role=slider], [role=tablist], [role=listbox], [role=radiogroup]';

/** Playback from the keyboard. Letters go by their place on the keyboard, so the layout does not matter. */
export function bindShortcuts(ui: UiModel): () => void {
  // The browser counts any focused button as reached by keyboard once a key is pressed, so clicks are remembered here.
  let clicked = false;
  const pointer = () => { clicked = true; };
  function run(event: KeyboardEvent, target: Element | null): (() => void) | undefined {
    const { code, ctrlKey: ctrl } = event;
    if (ctrl && code === 'KeyF') return () => ui.openSearch();
    if (target?.closest(TYPING) || event.shiftKey || !ui.track) return;
    if (code.startsWith('Arrow')) {
      if (target?.closest(ARROWS)) return;
      if (ctrl) switch (code) {
        case 'ArrowLeft': return () => { if (!event.repeat) ui.api.player.previous(); };
        case 'ArrowRight': return () => { if (!event.repeat) ui.api.player.next(); };
        case 'ArrowUp': return () => ui.changeVolume(VOLUME);
        case 'ArrowDown': return () => ui.changeVolume(-VOLUME);
      }
      // The list of versions is paged with the arrows.
      if (ctrl || ui.nav.state.route.name === 'updates' && !ui.nav.overlay) return;
      const step = code === 'ArrowLeft' ? -STEP : code === 'ArrowRight' ? STEP : 0;
      return step ? () => ui.seek(Math.max(0, ui.position + step)) : undefined;
    }
    if (ctrl) return;
    switch (code) {
      // A button reached with Tab is pressed by the space bar as usual; one that was only clicked is not.
      case 'Space': return !clicked && target?.closest('button, a, summary, [role=button]') ? undefined : () => { if (!event.repeat) ui.api.player.toggle(); };
      case 'KeyL': return () => { if (!event.repeat && ui.track) ui.like(ui.track); };
      case 'KeyM': return () => { if (!event.repeat) ui.toggleMute(); };
    }
  }
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Tab') clicked = false;
    if (event.defaultPrevented || event.altKey || event.metaKey || event.isComposing || ui.nav.state.sheet || !ui.settings.values.onboardingDone) return;
    const action = run(event, event.target instanceof Element ? event.target : null);
    if (action) { event.preventDefault(); action(); }
  };
  window.addEventListener('keydown', key); window.addEventListener('pointerdown', pointer, true);
  return () => { window.removeEventListener('keydown', key); window.removeEventListener('pointerdown', pointer, true); };
}
