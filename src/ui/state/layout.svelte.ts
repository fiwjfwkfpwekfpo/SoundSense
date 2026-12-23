import { isDesktop } from '../../platform/system/desktop';
/**
 * Window layout shared by the shell, the player and the lyrics on a desktop. From 900 px the app has a
 * player bar; with enough height as well, the player shows the lyrics in a second column.
 */
class Layout {
  wide = $state(false);
  split = $state(false);
  constructor() {
    if (!isDesktop() || typeof matchMedia === 'undefined') return;
    this.follow('(min-width: 900px)', value => { this.wide = value; });
    this.follow('(min-width: 900px) and (min-height: 600px)', value => { this.split = value; });
  }
  private follow(text: string, apply: (matches: boolean) => void) {
    const query = matchMedia(text);
    apply(query.matches);
    query.addEventListener('change', () => apply(query.matches));
  }
}
export const layout = new Layout();
