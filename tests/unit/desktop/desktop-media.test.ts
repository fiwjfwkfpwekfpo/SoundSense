import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fetched = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ net: { fetch: fetched } }));
const { mediaHandler } = await import('../../../desktop/media/media.mjs');
const root = mkdtempSync(join(tmpdir(), 'ss-media-')), paths = { data: join(root, 'data'), cache: join(root, 'cache') }, song = join(root, 'a song #1.mp3');
mkdirSync(paths.data); mkdirSync(paths.cache); writeFileSync(song, '0123456789'); writeFileSync(join(root, 'notes.txt'), 'secret'); writeFileSync(join(root, 'photo.jpg'), 'private'); writeFileSync(join(paths.data, 'cover.jpg'), 'cover'); writeFileSync(join(root, 'empty.mp3'), '');
afterAll(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => fetched.mockReset());
const cache = { stream: vi.fn(async () => new Response('cached')), serve: vi.fn(async () => new Response('whole')), serveHls: vi.fn(async () => new Response('playlist')) };
const ask = (url: string, headers: Record<string, string> = {}) => mediaHandler(paths, cache)(new Request(url, { headers })) as Promise<Response>;
const file = (path: string, range?: string) => ask(`ss-media://file/?p=${encodeURIComponent(path)}`, range ? { range } : {});

it('serves a whole audio file with its type and length', async () => {
  const answer = await file(song); expect([answer.status, answer.headers.get('content-type'), answer.headers.get('content-length'), await answer.text()]).toEqual([200, 'audio/mpeg', '10', '0123456789']);
});
it('serves the part that is asked for, from the end as well, and never past it', async () => {
  for (const [range, part, place] of [['bytes=2-4', '234', '2-4'], ['bytes=7-', '789', '7-9'], ['bytes=-3', '789', '7-9'], ['bytes=8-100', '89', '8-9'], ['bytes=-100', '0123456789', '0-9']] as const) {
    const answer = await file(song, range); expect([answer.status, await answer.text(), answer.headers.get('content-range')], range).toEqual([206, part, `bytes ${place}/10`]);
  }
  for (const range of ['bytes=10-', 'bytes=5-2']) { const answer = await file(song, range); expect([answer.status, answer.headers.get('content-range')], range).toEqual([416, 'bytes */10']); }
  expect((await file(join(root, 'empty.mp3'), 'bytes=0-')).status).toBe(416);
});
it('gives out audio and its own covers, and nothing else of the disk', async () => {
  expect(await (await file(join(paths.data, 'cover.jpg'))).text()).toBe('cover');
  for (const path of [join(root, 'notes.txt'), join(root, 'photo.jpg'), join(paths.data, '../photo.jpg'), 'relative.mp3', '/etc/passwd', '']) expect((await file(path)).status, path).toBe(403);
  expect((await file(join(root, 'gone.mp3'))).status).toBe(404); mkdirSync(join(root, 'folder.mp3')); expect((await file(join(root, 'folder.mp3'))).status).toBe(404);
  symlinkSync(song, join(root, 'link.mp3')); expect((await file(join(root, 'link.mp3'))).status).toBe(200);
});
it('passes a stream on with the headers it needs, but no cookies', async () => {
  fetched.mockResolvedValue(new Response('sound', { status: 206, headers: { 'content-type': 'audio/mp4', 'content-range': 'bytes 0-4/5', 'set-cookie': 'a=1' } }));
  const answer = await ask(`ss-media://stream/?${new URLSearchParams({ u: 'https://cdn.example/a', h: JSON.stringify({ 'User-Agent': 'Player', Cookie: 'x', Host: 'other', 'Bad Name': 'y' }) })}`, { range: 'bytes=0-4' });
  const [url, options] = fetched.mock.calls[0]!, sent = Object.fromEntries((options.headers as Headers).entries());
  expect([url, options.credentials, sent]).toEqual(['https://cdn.example/a', 'omit', { 'user-agent': 'Player', range: 'bytes=0-4' }]);
  expect([answer.status, await answer.text(), answer.headers.get('content-range'), answer.headers.get('set-cookie')]).toEqual([206, 'sound', 'bytes 0-4/5', null]);
});
it('refuses addresses that are not plain https', async () => {
  for (const [target, status] of [['http://cdn.example/a', 403], ['file:///etc/passwd', 403], ['https://user:pass@cdn.example/a', 403], ['nonsense', 400]] as const) expect((await ask(`ss-media://stream/?u=${encodeURIComponent(target)}`)).status, target).toBe(status);
  expect((await ask('ss-media://stream/?u=https%3A%2F%2Fcdn.example%2Fa&h=%7B')).status).toBe(400); expect((await ask('ss-media://elsewhere/')).status).toBe(404); expect(fetched).not.toHaveBeenCalled();
});
it('sends tracks of the library through the cache', async () => {
  expect(await (await ask('ss-media://stream/?u=https%3A%2F%2Fcdn.example%2Fa&id=sc-1')).text()).toBe('cached'); expect(await (await ask('ss-media://cache/?id=sc-1')).text()).toBe('whole'); expect(await (await ask('ss-media://hls/x/index.m3u8')).text()).toBe('playlist');
});
