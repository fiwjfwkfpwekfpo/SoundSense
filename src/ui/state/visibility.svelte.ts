/**
 * Whether anyone can see the app. The desktop window runs without background throttling, so
 * document.hidden stays false while it is minimised or in the tray; its shell reports that
 * with the window events app:window-hidden and app:window-shown.
 */
class Visibility {
  hidden = $state(false);
  private away = false;
  constructor() {
    if (typeof document === 'undefined') return;
    const update = () => { this.hidden = document.hidden || this.away; };
    document.addEventListener('visibilitychange', update);
    window.addEventListener('app:window-hidden', () => { this.away = true; update(); });
    window.addEventListener('app:window-shown', () => { this.away = false; update(); });
    update();
  }
}
export const visibility = new Visibility();
