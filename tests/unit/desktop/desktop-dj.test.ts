import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { barLevels, findKey, fitGrid, lowBand } from '../../../desktop/media/dj/features.mjs';
import { createModels } from '../../../desktop/media/dj/models.mjs';

describe('track features', () => {
  const beats = Array.from({ length: 300 }, (_, index) => .4 + index * .5).filter(time => time < 60 || time > 71);
  it('fits one grid across a break without beats', () => {
    const noisy = beats.map((time, index) => time + (index % 3 - 1) * .006), grid = fitGrid(noisy, noisy.filter((_, index) => Math.round((beats[index]! - .4) / .5) % 4 === 1))!;
    expect(grid.steady).toBe(true); expect(grid.period).toBeCloseTo(.5, 4); expect(grid.offset).toBeCloseTo(.9, 2);
  });
  it('rejects a drifting tempo', () => {
    let time = 0; const drifting = Array.from({ length: 300 }, (_, index) => time += .5 + .1 * Math.sin(index / 20));
    expect(fitGrid(drifting, drifting.filter((_, index) => index % 4 === 0))?.steady ?? false).toBe(false);
  });
  it('hears the key and the bass', () => {
    const rate = 22050, sine = (...notes: number[]) => Float32Array.from({ length: rate * 4 }, (_, i) => notes.reduce((sum, hz) => sum + Math.sin(2 * Math.PI * hz * i / rate), 0) / notes.length);
    expect(findKey(sine(220, 261.63, 329.63, 440, 523.25, 659.25), rate)).toEqual({ tonic: 9, minor: true });
    const mono = sine(60, 2000), { full, low } = barLevels({ mono, low: lowBand(mono, rate), rate, bar: 1, offset: 0, from: 0, to: 4, reference: .5 });
    expect(full).toHaveLength(4); expect(low[1]! / full[1]!).toBeCloseTo(Math.SQRT1_2, 1);
  });
});

describe('network files', () => {
  let folder = ''; afterEach(() => rm(folder, { recursive: true, force: true }));
  const data = Buffer.from('0123456789'), models = [{ name: 'a.onnx', size: 10, sha256: createHash('sha256').update(data).digest('hex') }];
  const serve = (replies: ((range: string | null) => Response)[]) => { const ranges: (string | null)[] = []; return { ranges, fetch: (async (_url: string, options: RequestInit) => { const range = new Headers(options.headers).get('range'); ranges.push(range); return (replies.shift() ?? replies[0]!)(range); }) as typeof fetch }; };
  it('continues a broken download and checks the result', async () => {
    folder = await mkdtemp(join(tmpdir(), 'dj-'));
    const broken = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(data.subarray(0, 4)); controller.close(); } })), rest = (range: string | null) => new Response(data.subarray(Number(/\d+/.exec(range!)![0])), { status: 206 });
    const { ranges, fetch } = serve([broken, rest]), store = createModels({ directory: folder, fetch, models, address: 'https://x/', pause: 1 });
    expect(await store.download()).toBe(true);
    expect(ranges).toEqual([null, 'bytes=4-']); expect(await readFile(join(folder, 'a.onnx'), 'utf8')).toBe('0123456789');
    expect(await store.ready()).toBe(true);
    await store.remove(); expect((await store.state() as { phase: string }).phase).toBe('missing');
  });
  it('refuses a file with other content', async () => {
    folder = await mkdtemp(join(tmpdir(), 'dj-'));
    const wrong = () => new Response('abcdefghij'), store = createModels({ directory: folder, fetch: serve([wrong, wrong, wrong, wrong, wrong]).fetch, models, address: 'https://x/', pause: 1 });
    expect(await store.download()).toBe(false); expect(await store.ready()).toBe(false);
  });
});
