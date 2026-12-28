import { test, expect } from '@playwright/test';
import { openPlayer, ready } from '../helpers';

test('seconds are counted down to the first line', async ({ page }) => {
  await ready(page);
  await page.evaluate(async () => {
    const module = '/src/mock/lyrics.ts', { mockLyrics } = await import(module);
    mockLyrics.getLyrics = () => Promise.resolve({ trackId: 'track-1', language: 'en', creditKey: 'lyrics.original', lines: Array.from({ length: 8 }, (_, i) => ({ time: 72 + i * 4, text: `Verse ${i}` })) });
  });
  await openPlayer(page); const player = page.getByTestId('player');
  await player.getByRole('button', { name: 'Текст песни', exact: true }).click();
  const countdown = page.getByTestId('lyrics-countdown'), left = async () => Number((await countdown.textContent())!.trim());
  await expect(countdown).toBeVisible(); const before = await left(); expect(before).toBeGreaterThan(2); expect(before).toBeLessThan(7);
  await page.waitForTimeout(400); await page.screenshot({ path: 'artifacts/tests/screens/lyrics-countdown.png' });
  const line = page.locator('.lines button').first(), top = (await line.evaluate(element => (element as HTMLElement).offsetTop));
  await page.getByRole('button', { name: 'Воспроизвести', exact: true }).last().click();
  await expect.poll(left).toBe(before - 2);
  await expect(countdown).not.toHaveClass(/waiting/, { timeout: 9000 });
  await expect(line).toHaveClass(/active/); expect(await line.evaluate(element => (element as HTMLElement).offsetTop)).toBe(top);
});
