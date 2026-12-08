export const bandFrequencies = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export interface AudioEffects { bands: readonly number[]; room: number; mix: number }
export const flatBands: readonly number[] = Object.freeze(bandFrequencies.map(() => 0));
export const defaultEffects: AudioEffects = { bands: flatBands, room: .45, mix: 0 };
export const eqPresets = {
  flat: flatBands,
  bass: [5, 4, 3, 1, 0, 0, 0, 0, 0, 0],
  vocal: [-3, -2, -1, 0, 1, 3, 3, 1, 0, -1],
} as const;
function limit(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
export function normalizeEffects(value?: Partial<AudioEffects>): AudioEffects {
  return {
    bands: bandFrequencies.map((_, i) => limit(value?.bands?.[i], -12, 12, 0)),
    room: limit(value?.room, 0, 1, defaultEffects.room),
    mix: limit(value?.mix, 0, 1, 0),
  };
}
