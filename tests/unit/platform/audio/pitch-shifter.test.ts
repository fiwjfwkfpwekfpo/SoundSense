import { expect, it } from 'vitest';
import { loadPitchShifter, playbackPlan } from '../../../../src/platform/audio/pitch-shifter';

type Shifter = { process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: { ratio: number[] }): boolean };
const RATE = 48_000, BLOCK = 128;
async function worklet(): Promise<Shifter> {
  let code = ''; expect(await loadPitchShifter({ audioWorklet: { addModule: async (url: string) => { code = await (await fetch(url)).text(); } } } as unknown as AudioContext)).toBe(true);
  let Processor!: new () => Shifter; new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', code)(class { port = {}; }, (_name: string, value: typeof Processor) => { Processor = value; }, RATE); return new Processor();
}
/** What comes out for a second of a tone, and how many times it crosses zero upwards. */
async function play(ratio: number, tone = 440) {
  const shifter = await worklet(), out: number[] = [];
  for (let at = 0; at < RATE; at += BLOCK) { const input = Float32Array.from({ length: BLOCK }, (_, i) => Math.sin((at + i) / RATE * tone * 2 * Math.PI)), target = [new Float32Array(BLOCK), new Float32Array(BLOCK)]; expect(shifter.process([[input]], [target], { ratio: [ratio] })).toBe(true); expect(target[1]!.every((value, i) => Math.abs(value - target[0]![i]!) < .06)).toBe(true); out.push(...target[0]!); }
  const steady = out.slice(RATE / 4); return { out, frequency: steady.filter((value, i) => i > 0 && value >= 0 && steady[i - 1]! < 0).length / .75, peak: Math.max(...out.map(Math.abs)) };
}
it('leaves the sound untouched at the normal pitch', async () => {
  const { out } = await play(1); expect(out[1000]).toBeCloseTo(Math.sin(1000 / RATE * 440 * 2 * Math.PI), 6);
});
it('raises and lowers the tone without making it louder', async () => {
  for (const ratio of [.5, .8, 1.25, 2]) { const { frequency, peak } = await play(ratio); expect(Math.abs(frequency / (440 * ratio) - 1), String(ratio)).toBeLessThan(.04); expect(peak).toBeLessThanOrEqual(1.001); }
});
it('says so when the browser has no worklets', async () => { expect(await loadPitchShifter({} as AudioContext)).toBe(false); });
it('shifts only a pitch that speed does not give by itself', () => {
  expect(playbackPlan(1.25, 1.25)).toEqual({ rate: 1.25, preservesPitch: false, shift: 1 }); expect(playbackPlan(1.25, 1)).toEqual({ rate: 1.25, preservesPitch: true, shift: 1 }); expect(playbackPlan(1, .8)).toEqual({ rate: 1, preservesPitch: true, shift: .8 });
});
