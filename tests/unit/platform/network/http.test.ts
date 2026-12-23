import { describe, expect, it, vi } from 'vitest';
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false }, CapacitorHttp: {} }));
vi.mock('../../../../src/platform/network/cloud', () => ({ nativeCloud: {} }));
vi.mock('../../../../src/platform/system/desktop', () => ({ desktop: undefined }));
const { abortable } = await import('../../../../src/platform/network/http');

describe('abortable', () => {
  it('stops waiting for a request that never settles once the signal aborts', async () => {
    const controller = new AbortController();
    const waiting = abortable(new Promise(() => {}), controller.signal);
    controller.abort();
    await expect(waiting).rejects.toThrow();
  });
  it('rejects at once for an aborted signal and passes results through', async () => {
    await expect(abortable(Promise.resolve(1), AbortSignal.abort())).rejects.toThrow();
    await expect(abortable(Promise.resolve(2), new AbortController().signal)).resolves.toBe(2);
    await expect(abortable(Promise.reject(new Error('x')))).rejects.toThrow('x');
  });
  it('gives up on a timeout signal', async () => {
    await expect(abortable(new Promise(() => {}), AbortSignal.timeout(20))).rejects.toThrow();
  });
});
