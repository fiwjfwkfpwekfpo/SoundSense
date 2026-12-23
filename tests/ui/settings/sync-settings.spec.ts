import { settingsTab } from '../helpers';
import { expect, test } from '@playwright/test';

for (const { language, width, mobile } of [
  { language: 'ru', width: 360, mobile: false },
  { language: 'en', width: 390, mobile: true },
]) {
  test.describe(`sync categories at ${width}px (${language})`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });

    test('categories are switch rows that fit the width and toggle', async ({ page }) => {
      const strings = language === 'en'
        ? { sync: 'Sync', group: 'What to sync', playback: 'Continue playback' }
        : { sync: 'Синхронизация', group: 'Что синхронизировать', playback: 'Продолжить воспроизведение' };
      await page.routeWebSocket('**/*', socket => socket.close());
      await page.addInitScript(locale => {
        localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone: true, language: locale }));
        localStorage.setItem('ss_sync_v1', JSON.stringify({
          device: { id: 'test-device', name: 'Test device', kind: 'web' },
          group: { id: 'test-group', secret: 'test-secret' }, members: {}, meta: {},
        }));
      }, language);
      await page.goto('/');
      await page.getByRole('navigation').getByRole('button', { name: language === 'en' ? 'Settings' : 'Настройки', exact: true }).click();
      await settingsTab(page, strings.sync);

      const group = page.getByRole('group', { name: strings.group, exact: true });
      const switches = group.getByRole('switch');
      await expect(switches).toHaveCount(7);
      const boxes = await switches.evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { width: Math.round(r.width), overflow: node.scrollWidth > node.clientWidth }; }));
      expect(new Set(boxes.map(box => box.width)).size).toBe(1);
      expect(boxes.every(box => !box.overflow)).toBe(true);
      const playback = group.getByRole('switch', { name: strings.playback, exact: true });
      await expect(playback).toHaveAttribute('aria-checked', 'true');
      await playback.click();
      await expect(playback).toHaveAttribute('aria-checked', 'false');
    });
  });
}
