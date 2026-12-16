import { settingsTab } from './helpers';
import { expect, test } from '@playwright/test';

for (const { language, width, mobile } of [
  { language: 'ru', width: 360, mobile: false },
  { language: 'en', width: 390, mobile: true },
]) {
  test.describe(`sync categories at ${width}px (${language})`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });

    test('all category checkboxes keep the standard square size', async ({ page }) => {
      const strings = language === 'en'
        ? { settings: 'Settings', sync: 'Sync', group: 'What to sync', playback: 'Continue playback' }
        : { settings: 'Настройки', sync: 'Синхронизация', group: 'Что синхронизировать', playback: 'Продолжить воспроизведение' };
      await page.routeWebSocket('**/*', socket => socket.close());
      await page.addInitScript(locale => {
        localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone: true, language: locale }));
        localStorage.setItem('ss_sync_v1', JSON.stringify({
          device: { id: 'test-device', name: 'Test device', kind: 'web' },
          group: { id: 'test-group', secret: 'test-secret' }, members: {}, meta: {},
        }));
      }, language);
      await page.goto('/');
      await page.getByRole('navigation').getByRole('button', { name: strings.settings, exact: true }).click();
      await settingsTab(page, strings.sync);

      const group = page.getByRole('group', { name: strings.group, exact: true });
      const playback = group.getByRole('checkbox', { name: strings.playback, exact: true });
      await expect(playback).toBeVisible();
      const checkboxes = group.getByRole('checkbox');
      await expect(checkboxes).toHaveCount(7);
      const sizes = await checkboxes.evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node);
        const { width, height } = style;
        const token = parseFloat(style.getPropertyValue('--space-5'));
        return { width: parseFloat(width), height: parseFloat(height), token };
      }));
      const [reference] = sizes;
      expect(reference!.width).toBeGreaterThan(0);
      expect(reference!.width).toBe(reference!.token);
      expect(reference!.height).toBe(reference!.token);
      expect(sizes).toEqual(Array(7).fill(reference));
    });
  });
}
