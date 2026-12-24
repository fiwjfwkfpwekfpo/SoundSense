import type { Tab } from '../../../core/playback/navigation';
import type { IconName } from '../../icons/Icon.svelte';

/** The main sections in the order of the bottom bar; the side menu puts search higher. */
export const bottomTabs: readonly { name: Tab; icon: IconName }[] = [
  { name: 'home', icon: 'home' }, { name: 'library', icon: 'library' }, { name: 'search', icon: 'search' }, { name: 'settings', icon: 'settings' },
];
export const sideTabs = (['home', 'search', 'library', 'settings'] as const).map(name => bottomTabs.find(tab => tab.name === name)!);
