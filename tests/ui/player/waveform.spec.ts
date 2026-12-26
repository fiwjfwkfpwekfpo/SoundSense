import { test, expect } from '@playwright/test';
import { openPlayer, ready } from '../helpers';

for (const fixed of [true, false]) test(`the alternative waveform is ${fixed ? 'on by default' : 'turned off in settings'}`, async ({ page }) => {
  if (!fixed) await page.addInitScript(() => localStorage.setItem('ss_settings_v1', JSON.stringify({ onboardingDone: true, waveformFixed: false })));
  await ready(page); await openPlayer(page);
  const wave = page.getByTestId('waveform');
  await expect(wave).toHaveClass(fixed ? /fixed/ : /^(?!.*fixed)/);
  const box = (await wave.boundingBox())!, duration = Number(await wave.getAttribute('aria-valuemax'));
  expect(Math.round(box.height)).toBe(fixed ? 106 : 86);
  await wave.focus(); await page.keyboard.press('Home');
  await expect.poll(async () => Number(await wave.getAttribute('aria-valuenow'))).toBeLessThan(3);
  await page.mouse.click(box.x + box.width * .75, box.y + box.height / 2);
  // A quarter of the widget is an eighth of a wave two widgets long.
  if (fixed) await expect.poll(async () => Math.abs(Number(await wave.getAttribute('aria-valuenow')) - duration / 8)).toBeLessThan(4);
  await page.screenshot({ path: `artifacts/tests/screens/wave-${fixed}.png` });
});
