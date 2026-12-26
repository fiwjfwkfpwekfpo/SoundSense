import { test, expect } from '@playwright/test';
import { openPlayer, ready } from '../helpers';

// Manual: SS_LIVE=1 npm run test:ui -- tests/ui/player/waveform-soundcloud.spec.ts
test.skip(!process.env.SS_LIVE, 'reads real tracks from SoundCloud');

/** A song and an hour-long set: SoundCloud draws both waves with the same length. */
for (const [name, address] of [['song', 'forss/flickermood'], ['set', 'platform/fred-again-boiler-room-london']] as const) test(`a SoundCloud ${name} keeps the wave length and shape`, async ({ page }) => {
  const html = await (await fetch(`https://soundcloud.com/${address}`)).text();
  const duration = Number(/"full_duration":(\d+)/.exec(html)![1]) / 1000;
  const { samples } = await (await fetch(/"waveform_url":"([^"]+)"/.exec(html)![1]!)).json() as { samples: number[] };
  await page.route('**/src/main.ts*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/\bmount\(App,/, `api.library.getWaveform = async () => (${JSON.stringify({ samples })}); mount(App,`) });
  });
  await ready(page); await openPlayer(page);
  const wave = page.getByTestId('waveform');
  await expect(wave).toHaveAttribute('data-wave-samples', String(samples.length));
  await wave.focus(); await page.keyboard.press('Home'); await page.waitForTimeout(400);
  // Bar heights above the baseline, read back from the drawn strip.
  const drawn = await wave.locator('.bars > canvas').evaluate(node => {
    const canvas = node as HTMLCanvasElement, { width, height } = canvas, data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data, bars: number[] = [];
    for (let x = 2; x < width; x += 8) { let top = 0; while (top < height && !data[(top * width + x) * 4 + 3]) top++; bars.push(height - top); }
    return bars;
  });
  const box = (await wave.boundingBox())!, count = Math.ceil(box.width / 4 * 2), step = samples.length / count;
  const expected = drawn.slice(0, 80).map((_, i) => { const part = samples.slice(Math.floor(i * step), Math.ceil((i + 1) * step)); return part.reduce((sum, value) => sum + value, 0) / part.length; });
  const bars = drawn.slice(0, 80), mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length, a = mean(bars), b = mean(expected);
  const match = bars.reduce((sum, value, i) => sum + (value - a) * (expected[i]! - b), 0) / Math.sqrt(bars.reduce((sum, value) => sum + (value - a) ** 2, 0) * expected.reduce((sum, value) => sum + (value - b) ** 2, 0));
  console.log(name, `${Math.round(duration)} s`, `${samples.length} samples`, `${count * 4} px`, `match ${match.toFixed(3)}`);
  expect(match).toBeGreaterThan(.95);
  await page.screenshot({ path: `artifacts/tests/screens/soundcloud-${name}.jpg`, type: 'jpeg', quality: 75, scale: 'css' });
});
