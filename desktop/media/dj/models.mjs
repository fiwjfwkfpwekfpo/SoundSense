import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
/*
 * The neural networks of the DJ mode are downloaded when the mode is turned on: both, or in the
 * light variant only the one that finds beats. A broken
 * download continues where it stopped; a file is used only after its size and SHA-256 match.
 */
const ADDRESS = 'https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/download/v1.7.0/';
export const MODELS = [
  { name: 'beat.onnx', size: 40860084, sha256: '78b687fb42555dd6925d8bb358ccd527360395eeac0d9ce4bd625de1705f903d' },
  { name: 'vocals.onnx', size: 84608141, sha256: '349d5b7512e9b440f3d21ef5672eccacfe7e6b281a91bd0ac16d0514425de846' },
];
const RETRIES = 5, PROGRESS_EVERY = 250;

/** @param {{ directory: string, fetch: typeof globalThis.fetch, onChange?: (state: object) => void, models?: { name: string, size: number, sha256: string }[], address?: string, pause?: number }} options */
export function createModels({ directory, fetch, onChange = () => {}, models: all = MODELS, address = ADDRESS, pause = 3000 }) {
  let models = all, total = 0;
  let phase = 'missing', done = 0, running, controller, checked;
  const file = model => join(directory, model.name), size = path => stat(path).then(info => info.size, () => 0);
  const state = () => ({ phase, bytes: phase === 'ready' ? total : done, total });
  const change = next => { phase = next; onChange(state()); };
  /** Files keep their final name only after the hash was checked, so the size is enough at start. */
  const check = () => checked ??= (async () => {
    let ready = true; done = 0; total = models.reduce((sum, model) => sum + model.size, 0);
    for (const model of models) { if (await size(file(model)) === model.size) done += model.size; else { ready = false; done += Math.min(model.size, await size(`${file(model)}.part`)); } }
    if (phase !== 'loading') phase = ready ? 'ready' : 'missing';
  })();
  async function hash(path) { const sum = createHash('sha256'); for await (const chunk of createReadStream(path)) sum.update(chunk); return sum.digest('hex'); }
  async function load(model, before, signal) {
    const part = `${file(model)}.part`; let at = await size(part), last = 0;
    if (at > model.size) { await rm(part, { force: true }); at = 0; }
    if (at < model.size) {
      const response = await fetch(address + model.name, { signal, credentials: 'omit', redirect: 'follow', headers: at ? { Range: `bytes=${at}-` } : {} });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      if (response.status !== 206) at = 0;
      const handle = await open(part, at ? 'a' : 'w');
      try {
        for await (const chunk of response.body) {
          at += chunk.length; if (at > model.size) throw new Error('Larger than expected');
          await handle.write(chunk); done = before + at;
          if (Date.now() - last > PROGRESS_EVERY) { last = Date.now(); onChange(state()); }
        }
      } finally { await handle.close(); }
      if (at !== model.size) throw new Error('Incomplete download');
    }
    if (await hash(part) !== model.sha256) { await rm(part, { force: true }); throw new Error('Damaged download'); }
    await rename(part, file(model));
  }
  return {
    /** The files that are needed now; the others stay where they are. */
    async select(names) { const next = all.filter(model => names.includes(model.name)); if (next.length === models.length) return; await this.cancel(); models = next; checked = undefined; },
    async state() { await check(); return state(); },
    async ready() { await check(); return phase === 'ready'; },
    download() {
      return running ??= (async () => {
        await check(); if (phase === 'ready') return true;
        controller = new AbortController(); const { signal } = controller;
        try {
          await mkdir(directory, { recursive: true }); change('loading');
          let before = 0;
          for (const model of models) {
            for (let attempt = 1; await size(file(model)) !== model.size; attempt++) {
              try { await load(model, before, signal); break; }
              catch (error) { if (signal.aborted || attempt >= RETRIES) throw error; await new Promise(resolve => setTimeout(resolve, pause * attempt)); if (signal.aborted) throw error; }
            }
            before += model.size; done = before;
          }
          change('ready'); return true;
        } catch { change(signal.aborted ? 'missing' : 'error'); return false; }
        finally { running = undefined; }
      })();
    },
    async cancel() { controller?.abort(); await running; },
    async remove() {
      await this.cancel();
      for (const name of await readdir(directory).catch(() => [])) await rm(join(directory, name), { force: true });
      done = 0; change('missing');
    },
  };
}
