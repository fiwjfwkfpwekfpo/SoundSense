import { desktop } from '../../platform/system/desktop';
/** What closing the desktop window does: ask each time, hide to the tray (music goes on) or quit. */
export type CloseAction = 'ask' | 'tray' | 'quit';
export function closeWindow(action: Exclude<CloseAction, 'ask'>, t: (key: string) => string): void {
  const controls = desktop?.window;
  if (action === 'tray' && controls?.hide) controls.hide({ show: t('window.trayShow'), quit: t('window.trayQuit') });
  else controls?.quit?.();
}
