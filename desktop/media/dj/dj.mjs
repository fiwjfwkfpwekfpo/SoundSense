import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { constants, setPriority } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModels } from './models.mjs';
/*
 * DJ mode on the computer: keeps the networks and the track profiles (data/dj) and runs the
 * analysis in a separate process, one track at a time. The window decides what to analyse.
 */
const VERSION = 1, IDLE = 20_000, VOCAL_HEAD = 40, VOCAL_TAIL = 48;
const here = dirname(fileURLToPath(import.meta.url));
// The package carries ONNX Runtime next to its resources; development uses the copy in .toolchain.
const RUNTIME = [process.env.SS_ONNX, process.resourcesPath && join(process.resourcesPath, 'onnx'), join(here, '..', '..', '..', '.toolchain', `onnx-${process.platform}`)].find(path => path && existsSync(path));

/** A track that cannot be analysed is treated like one without a steady beat. */
const UNREADABLE = { start: 0, end: 0, beat: 0, tonic: 0, minor: false, head: { first: 0, full: [], low: [] }, tail: { first: 0, full: [], low: [] } };

export function createDj({ paths, music, fetch, fork, onChange }) {
  const directory = join(paths.data, 'dj'), models = createModels({ directory: join(directory, 'models'), fetch, onChange });
  const known = new Map(), waiting = new Map(); let worker, idle, sequence = 0, tail = Promise.resolve();
  const file = id => join(directory, `${createHash('sha256').update(String(id)).digest('hex').slice(0, 40)}.json`);
  async function read(id) {
    if (known.has(id)) return known.get(id);
    try { const value = JSON.parse(await readFile(file(id), 'utf8')); if (value.version === VERSION) { known.set(id, value); return value; } } catch { /* Not analysed yet. */ }
    return null;
  }
  async function write(id, value) { known.set(id, value); await mkdir(directory, { recursive: true }); await writeFile(`${file(id)}.tmp`, JSON.stringify(value)); await rename(`${file(id)}.tmp`, file(id)); }
  function stop() { clearTimeout(idle); const child = worker; worker = undefined; child?.kill(); for (const { reject } of waiting.values()) reject(new Error('Analysis stopped')); waiting.clear(); }
  function start() {
    clearTimeout(idle); if (worker) return worker;
    const child = worker = fork(join(here, 'dj-worker.mjs'));
    child.on('spawn', () => { try { setPriority(child.pid, constants.priority.PRIORITY_LOW); } catch { /* Normal priority then. */ } });
    child.on('message', ({ id, value, error }) => { const job = waiting.get(id); waiting.delete(id); if (error) job?.reject(new Error(error)); else job?.resolve(value); });
    child.on('exit', () => { if (worker === child) stop(); });
    return child;
  }
  async function ask(chunks, request) {
    const child = start(), job = ++sequence;
    try {
      return await new Promise((resolve, reject) => {
        waiting.set(job, { resolve, reject });
        for (const chunk of chunks) child.postMessage({ chunk });
        child.postMessage({ id: job, folder: { runtime: RUNTIME, models: join(directory, 'models') }, ...request });
      });
    } finally { clearTimeout(idle); idle = setTimeout(stop, IDLE); idle.unref?.(); }
  }
  async function analyse(id, request) {
    const chunks = [], source = await music.bytes(id); if (!source) throw new Error('Not cached');
    for await (const chunk of source) chunks.push(chunk);
    return ask(chunks, request);
  }
  /** One track at a time; a request made meanwhile waits for its turn. */
  const queue = task => { const result = tail.then(task); tail = result.catch(() => {}); return result; };
  async function profile(id) {
    const saved = await read(id); if (saved) return saved;
    return queue(async () => {
      const again = await read(id); if (again) return again;
      const value = { version: VERSION, ...await analyse(id, { task: 'profile' }) };
      await write(id, value); return value;
    });
  }
  let works, lite;
  /** The light variant uses only the beat network. */
  async function select(light) { if (light === lite) return; lite = light; works = undefined; await models.select(light ? ['beat.onnx'] : ['beat.onnx', 'vocals.onnx']); }
  /** Whether the networks can run on this computer at all; asked once per start. */
  const usable = () => works ??= queue(() => ask([], { task: 'check', light: lite })).then(() => true, () => false);
  /** `check` starts the networks, so it is asked for only while the mode is on. */
  const state = async (light, check) => { await select(light); const value = await models.state(); return check && value.phase === 'ready' && !await usable() ? { ...value, phase: 'unsupported' } : value; };
  const available = async id => !!RUNTIME && await models.ready() && await usable() && (await music.source(id)).available;
  return {
    supported: !!RUNTIME,
    state, async download(light) { await select(light); const done = await models.download(); works = undefined; onChange(await state(light, true)); return done; }, cancel: () => models.cancel(),
    async remove() { stop(); await models.remove(); },
    /** Profiles that are ready, without starting an analysis. */
    async known(ids) { const found = {}; for (const id of ids) { const value = await read(String(id)); if (value) found[id] = value; } return found; },
    /** @param {string} id @param {'head' | 'tail'} [vocals] the end where the voice matters */
    async profile(id, vocals) {
      id = String(id); if (lite === undefined || !await available(id)) return null;
      try {
        const base = await profile(id); if (!vocals || lite || !base.beat || base[vocals].vocal) return base;
        return await queue(async () => {
          const current = await read(id), bars = current[vocals]; if (bars.vocal) return current;
          const bar = current.beat * 4, from = vocals === 'head' ? current.start : Math.max(current.start, current.end - VOCAL_TAIL), to = vocals === 'head' ? Math.min(current.end, current.start + VOCAL_HEAD) : current.end;
          const vocal = await analyse(id, { task: 'vocals', bars, bar, reference: current.reference, from, to });
          const value = { ...current, [vocals]: { ...bars, vocal } }; await write(id, value); return value;
        });
      } catch { return UNREADABLE; }
    },
    dispose: stop,
  };
}
