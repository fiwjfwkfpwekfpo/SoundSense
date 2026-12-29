import { describe, expect, it, vi } from 'vitest';
import type { ServiceAnswer } from '../../../src/core/diagnostics/diagnostics';
import { HttpFailure } from '../../../src/core/system/http';
import { createConnectivity } from '../../../src/debug/connectivity';

describe('service check', () => {
  it('tells an answer, a refusal and silence apart', async () => {
    const answers: Record<string, () => Promise<string>> = { 'lrclib.net': async () => 'ok', 'api-v2.soundcloud.com': async () => { throw new HttpFailure(404, ''); }, 'genius.com': async () => { throw new HttpFailure(403, ''); }, 'api.deezer.com': async () => { throw new HttpFailure(502, ''); } };
    const record = vi.fn(), seen: ServiceAnswer[] = [];
    await createConnectivity({ text: url => (answers[new URL(url).host] ?? (async () => { throw new Error('net::ERR_CONNECTION_RESET'); }))() }, { record } as never).check(result => seen.push(result));
    const state = Object.fromEntries(seen.map(item => [item.id, item.state]));
    expect(state).toMatchObject({ lrclib: 'ok', sc: 'ok', genius: 'refused', deezer: 'refused', yt: 'silent' });
    expect(seen.find(item => item.id === 'yt')?.message).toContain('RESET'); expect(record).toHaveBeenCalledTimes(seen.length);
  });
});
