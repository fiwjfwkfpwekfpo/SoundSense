import { test, expect } from '@playwright/test';
import { openPlayer, ready } from '../helpers';

test('the shift moves the whole text of an ordinary track and is taken back', async ({ page }) => {
  await ready(page);
  await page.evaluate(async () => {
    const lyrics = '/src/mock/lyrics.ts';
    const { mockLyrics } = await import(lyrics);
    mockLyrics.getLyrics = () => Promise.resolve({ trackId: 'track-1', language: 'en', creditKey: 'lyrics.original', lines: Array.from({ length: 40 }, (_, i) => ({ time: i * 4, text: `Verse ${i}` })) });
  });
  await openPlayer(page); await page.getByTestId('player').getByRole('button', { name: 'Текст песни', exact: true }).click();
  const value = page.getByRole('button', { name: 'Сброс', exact: true }), earlier = page.getByRole('button', { name: 'Раньше', exact: true });
  await expect(value).toHaveText('0.0'); await page.locator('.lines button').nth(16).click();
  for (let i = 0; i < 5; i++) await earlier.click();
  await expect(value).toHaveText('-0.5'); await page.locator('.lines button').nth(2).click(); await expect(page.locator('.lines button').nth(2)).toHaveClass(/active/);
  await expect(value).toHaveText('-0.5'); await value.click(); await expect(value).toHaveText('0.0');
});
