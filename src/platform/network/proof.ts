import type { Solve } from '../../core/lyrics/publish';
/** Half of the processor at most: music keeps playing meanwhile. */
export const solveChallenge: Solve = (prefix, target, signal) => new Promise((resolve, reject) => {
  const count = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
  const workers = Array.from({ length: count }, () => new Worker(new URL('./proof-worker.ts', import.meta.url), { type: 'module' }));
  const stop = () => { for (const worker of workers) worker.terminate(); signal?.removeEventListener('abort', abort); };
  const abort = () => { stop(); reject(signal!.reason); };
  workers.forEach((worker, from) => {
    worker.onmessage = ({ data }: MessageEvent<number>) => { stop(); resolve(data); };
    worker.onerror = event => { event.preventDefault(); stop(); reject(new Error(event.message || 'Worker failed')); };
    worker.postMessage({ prefix, target, from, step: count });
  });
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
});
