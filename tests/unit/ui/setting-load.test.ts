import { describe, expect, it } from 'vitest';
import { defaultSettings, settingsSchema } from '../../../src/ui/settings/schema';

describe('load marks', () => {
  it('stay on the scale and follow the chosen variant', () => {
    for (const { load } of settingsSchema) for (const djMode of ['full', 'light']) for (const appearanceMotion of ['off', 'auto', 'spring']) {
      const level = typeof load === 'function' ? load({ ...defaultSettings, djMode, appearanceMotion }) : load ?? 0;
      expect(Number.isInteger(level) && level >= 0 && level <= 10).toBe(true);
    }
    const dj = settingsSchema.find(item => item.key === 'dj')!.load as (values: typeof defaultSettings) => number;
    expect(dj({ ...defaultSettings, djMode: 'light' })).toBeLessThan(dj(defaultSettings));
  });
});
