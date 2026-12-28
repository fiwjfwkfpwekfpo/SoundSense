import { test, expect } from '@playwright/test';
import { goTab, ready } from '../helpers';

test('demanding settings are marked, the others are not', async ({ page }) => {
  await ready(page); await goTab(page, 'Настройки');
  if (!await page.locator('[data-search="beatParticles"]').count()) await page.getByRole('tab', { name: 'Оформление', exact: true }).click();
  const row = (key: string) => page.locator(`[data-search="${key}"]`);
  await expect(row('beatParticles').getByTestId('load-mark')).toHaveText('Нагрузка 5/10');
  await expect(row('fontSize').getByTestId('load-mark')).toHaveCount(0);
  await expect(page.getByText('«Нагрузка» показывает')).toBeVisible();
  await page.waitForTimeout(400); await page.screenshot({ path: 'artifacts/tests/screens/load-marks.png', fullPage: false });
});
