import { expect, it, vi } from 'vitest';
import { badStatus, continues, createRequests, Refused } from '../../../desktop/system/requests.mjs';

const body = (...parts: (string | 'silence' | 'cut')[]) => new ReadableStream<Uint8Array>({ async pull(controller) { const part = parts.shift(); if (part === undefined) controller.close(); else if (part === 'cut') controller.error(new Error('cut')); else if (part === 'silence') await new Promise(() => {}); else controller.enqueue(new TextEncoder().encode(part)); } });
/** Downloads the way tracks and updates do: from the byte it has. */
function download(answers: ((range: string | undefined) => Response)[], options: Partial<Parameters<typeof createRequests>[0]> = {}) {
  let text = ''; const asked: (string | undefined)[] = [];
  const fetch = vi.fn(async (_url: string, init: { headers: Record<string, string> }) => { asked.push(init.headers.Range); const next = answers.shift(); if (!next) throw new Error('offline'); return next(init.headers.Range); });
  const { request, patiently, drain } = createRequests({ fetch, signal: new AbortController().signal, received: () => text.length, pauses: [1, 1, 1], silence: 40, ...options });
  const done = patiently(() => request('https://cdn.example/a', text ? { Range: `bytes=${text.length}-` } : {}, async (response: Response, guard: <T>(wait: Promise<T>) => Promise<T>, alive: () => void) => { if (text) continues(response, text.length, 6); else if (!response.ok) throw badStatus(response.status); await drain(response, guard, alive, async (value: Uint8Array) => { text += new TextDecoder().decode(value); }); if (text.length < 6) throw new Error('short'); }));
  return { done, asked, fetch, text: () => text };
}
const rest = (from: number, ...parts: string[]) => () => new Response(body(...parts), { status: 206, headers: { 'content-range': `bytes ${from}-5/6` } });

it('goes on from the byte where the connection was cut', async () => {
  const { done, asked, text } = download([() => new Response(body('ab', 'cut')), rest(2, 'cd'), rest(4, 'ef')]);
  await done; expect(text()).toBe('abcdef'); expect(asked).toEqual([undefined, 'bytes=2-', 'bytes=4-']);
});
it('takes a silent server for a lost one', async () => {
  const { done, text } = download([() => new Response(body('abc', 'silence')), rest(3, 'def')]); await done; expect(text()).toBe('abcdef');
});
it('gives up after several fruitless tries, but every step forward gives the patience back', async () => {
  const lost = download([]); await expect(lost.done).rejects.toThrow('offline'); expect(lost.fetch).toHaveBeenCalledTimes(4);
  const cut = () => { throw new Error('offline'); }, slow = download([() => new Response(body('a', 'cut')), cut, cut, rest(1, 'b', 'cut'), cut, cut, rest(2, 'cdef')]); await slow.done; expect(slow.text()).toBe('abcdef');
});
it('does not repeat what cannot get better', async () => {
  for (const status of [403, 404, 410]) { const { done, fetch } = download([() => new Response('', { status })]); await expect(done).rejects.toBeInstanceOf(Refused); expect(fetch).toHaveBeenCalledTimes(1); }
  for (const status of [408, 429, 500, 503]) expect(badStatus(status)).not.toBeInstanceOf(Refused);
  const hopeless = download([], { hopeless: () => true }); await expect(hopeless.done).rejects.toThrow(); expect(hopeless.fetch).toHaveBeenCalledTimes(1);
});
it('never glues parts of two different files', async () => {
  for (const other of [() => new Response(body('abcdef')), () => new Response(body('zz'), { status: 206, headers: { 'content-range': 'bytes 2-7/8' } })]) { const { done, text } = download([() => new Response(body('ab', 'cut')), other]); await expect(done).rejects.toBeInstanceOf(Refused); expect(text()).toBe('ab'); }
});
it('stops at once when it is cancelled, in the middle of a pause too', async () => {
  const controller = new AbortController(), { done, fetch } = download([], { signal: controller.signal, pauses: [60_000] }); setTimeout(() => controller.abort(new Error('cancelled')), 5);
  await expect(done).rejects.toThrow('cancelled'); expect(fetch).toHaveBeenCalledTimes(1);
});
