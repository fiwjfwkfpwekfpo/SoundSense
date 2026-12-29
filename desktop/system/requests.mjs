/*
 * Large downloads over a connection that may break: a silent server counts as a lost one, and a lost
 * connection is tried again after a pause, from the byte it stopped at. Used for tracks and app updates.
 */
const PAUSES = [500, 2000, 5000, 10_000], SILENCE = 25_000;
/** Trying again would not help. */
export class Refused extends Error {}
/** The error for an unwanted status: a client error stays, a busy or failing server may recover. */
export const badStatus = status => status >= 400 && status < 500 && status !== 408 && status !== 429 ? new Refused(`HTTP ${status}`) : new Error(`HTTP ${status}`);

/**
 * @param {{ fetch: Function, signal: AbortSignal, received?: () => number, hopeless?: () => boolean, pauses?: number[], silence?: number }} options
 *   `received`: bytes so far, progress gives the full patience back; `hopeless`: fail at once instead of waiting.
 */
export function createRequests({ fetch, signal, received = () => 0, hopeless = () => false, pauses = PAUSES, silence = SILENCE }) {
  /** One request; `take` reads the answer, passing every wait through `guard` and calling `alive` when data comes. */
  async function request(url, headers, take) {
    signal.throwIfAborted();
    const attempt = new AbortController(), stop = () => attempt.abort(signal.reason); signal.addEventListener('abort', stop, { once: true });
    let quiet; const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => attempt.abort(new Error('No data')), silence); };
    const ended = new Promise((_, reject) => { attempt.signal.addEventListener('abort', () => reject(attempt.signal.reason), { once: true }); }); ended.catch(() => {});
    const guard = promise => Promise.race([promise, ended]); alive();
    try { const response = await guard(fetch(url, { headers, credentials: 'omit', signal: attempt.signal })); alive(); return await take(response, guard, alive); }
    finally { clearTimeout(quiet); signal.removeEventListener('abort', stop); if (!attempt.signal.aborted) attempt.abort(new Error('Done')); }
  }
  const pause = ms => new Promise(resolve => { const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(undefined); }, timer = setTimeout(done, ms); signal.addEventListener('abort', done, { once: true }); });
  async function patiently(task) {
    for (let tries = 0, before = received();; tries++) {
      try { return await task(); }
      catch (error) {
        if (signal.aborted || error instanceof Refused || hopeless()) throw error;
        if (received() > before) { tries = 0; before = received(); }
        if (tries >= pauses.length) throw error;
        await pause(pauses[tries]); signal.throwIfAborted();
      }
    }
  }
  /** Reads a body chunk by chunk into `write`. */
  async function drain(response, guard, alive, write) {
    for (const reader = response.body.getReader();;) { const { done, value } = await guard(reader.read()); if (done) return; alive(); await write(value); }
  }
  return { request, patiently, drain };
}
/** Whether an answer to `Range: bytes=<from>-` continues the same file. */
export function continues(response, from, size) {
  if (response.status === 200) throw new Refused('Cannot resume: size and position are not kept');
  if (response.status !== 206 || !response.body) throw badStatus(response.status);
  if (response.headers.get('content-range') !== `bytes ${from}-${size - 1}/${size}`) throw new Refused('The file has changed');
}
