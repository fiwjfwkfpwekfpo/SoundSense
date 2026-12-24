import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { FFMPEG } from '../ffmpeg.mjs';
import { audible, barLevels, findKey, fitGrid, localOffset, lowBand, peaks, rms } from './features.mjs';
/*
 * Track analysis in a process of its own, so neither the window nor file access ever waits for it.
 * Requests come one at a time: { id, task: 'check' | 'profile' | 'vocals', … }, with the encoded audio file
 * sent before as chunks.
 */
const RATE = 44100, BEAT_RATE = 22050, HOP = 441, WINDOW = 1500, BORDER = 6, SEGMENT = 343980;
const TAIL = 75, HEAD = 80, THREADS = 2;
// Electron ends a process that asks for one very large block of memory, so buffers are not planned as a whole.
const MEMORY = { enableCpuMemArena: false, enableMemPattern: false };
let runtime; const sessions = new Map();
async function session(folder, name) {
  runtime ??= createRequire(join(folder.runtime, 'package.json'))('onnxruntime-node');
  if (!sessions.has(name)) sessions.set(name, runtime.InferenceSession.create(join(folder.models, name), { executionProviders: ['cpu'], intraOpNumThreads: THREADS, interOpNumThreads: 1, ...MEMORY }));
  return sessions.get(name);
}
/** Raw float samples of a track. */
function decode(input, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', 'pipe:0', '-map', '0:a:0', '-vn', ...args, '-f', 'f32le', '-acodec', 'pcm_f32le', 'pipe:1'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = []; let size = 0;
    child.stdin.on('error', () => {}); child.stdin.end(input);
    child.stdout.on('data', chunk => { chunks.push(chunk); size += chunk.length; });
    child.on('error', reject);
    child.on('close', () => { if (!size) { reject(new Error('Audio cannot be decoded')); return; } const bytes = new Uint8Array(size - size % 4); let at = 0; for (const chunk of chunks) { bytes.set(chunk.subarray(0, bytes.length - at), at); at += chunk.length; } resolve(new Float32Array(bytes.buffer)); });
  });
}
async function detectBeats(folder, audio) {
  const model = await session(folder, 'beat.onnx'), frames = Math.floor(audio.length / HOP) + 1, starts = [];
  for (let start = -BORDER; start < frames - BORDER; start += WINDOW - 2 * BORDER) starts.push(start);
  if (frames > WINDOW - 2 * BORDER) starts[starts.length - 1] = frames - (WINDOW - BORDER);
  const beat = new Float32Array(frames).fill(-1000), downbeat = new Float32Array(frames).fill(-1000);
  // Windows overlap by their borders, where the model hears too little; earlier windows win.
  for (const start of starts.reverse()) {
    const end = Math.min(start + WINDOW, frames + BORDER), input = new Float32Array((end - start - 1) * HOP), at = start * HOP, from = Math.max(at, 0);
    input.set(audio.subarray(from, Math.min((end - 1) * HOP, audio.length)), from - at);
    const result = await model.run({ audio: new runtime.Tensor('float32', input, [input.length]) });
    for (const [target, values] of [[beat, result.beat.data], [downbeat, result.downbeat.data]]) target.set(values.subarray(BORDER, values.length - BORDER), start + BORDER);
  }
  return peaks(beat, downbeat);
}
/** The networks load here: a computer without the libraries they need says so before any track is read. */
async function check(folder, light) { await session(folder, 'beat.onnx'); if (!light) await session(folder, 'vocals.onnx'); return true; }
async function profile(folder, input) {
  const slow = await decode(input, ['-ac', '1', '-ar', String(BEAT_RATE)]);
  const length = slow.length / BEAT_RATE, { start, end } = audible(slow, BEAT_RATE), key = findKey(slow, BEAT_RATE);
  const { beats, downbeats } = await detectBeats(folder, slow), grid = fitGrid(beats, downbeats);
  const none = { first: 0, full: [], low: [] };
  if (!grid?.steady || end - start < 90) return { length, start, end, beat: 0, ...key, head: none, tail: none };
  const low = lowBand(slow, BEAT_RATE), bar = grid.period * 4, reference = rms(slow, start * BEAT_RATE, end * BEAT_RATE) || 1;
  const edge = (from, to) => barLevels({ mono: slow, low, rate: BEAT_RATE, bar, offset: localOffset(grid, beats, from, to), from, to, reference });
  return { length, start, end, beat: grid.period, ...key, reference, head: edge(start, Math.min(end, start + HEAD)), tail: edge(Math.max(start, end - TAIL), end) };
}
/** Level of the voice in the given bars; -1 where it was not looked for. */
async function vocals(folder, input, { bars, bar, reference, from, to }) {
  const model = await session(folder, 'vocals.onnx'), seconds = to - from;
  const stereo = await decode(input, ['-ac', '2', '-ar', String(RATE), '-ss', from.toFixed(3), '-t', seconds.toFixed(3)]), total = stereo.length / 2, voice = new Float32Array(total);
  for (let at = 0; at < total; at += SEGMENT) {
    const start = Math.max(0, Math.min(at, total - SEGMENT)), segment = new Float32Array(SEGMENT * 2), count = Math.min(SEGMENT, total - start);
    for (let i = 0; i < count; i++) { segment[i] = stereo[(start + i) * 2]; segment[SEGMENT + i] = stereo[(start + i) * 2 + 1]; }
    const { vocals: result } = await model.run({ audio: new runtime.Tensor('float32', segment, [2, SEGMENT]) });
    voice.set(result.data.subarray(at - start, count), at);
  }
  return bars.full.map((_, index) => { const a = bars.first + index * bar - from, b = a + bar; return a < -.2 || b > seconds + .2 ? -1 : +(rms(voice, a * RATE, b * RATE) / reference).toFixed(4); });
}
let chunks = [];
process.parentPort.on('message', async ({ data }) => {
  if (data.chunk) { chunks.push(data.chunk); return; }
  const input = Buffer.concat(chunks); chunks = [];
  try { process.parentPort.postMessage({ id: data.id, value: await (data.task === 'check' ? check(data.folder, data.light) : data.task === 'vocals' ? vocals(data.folder, input, data) : profile(data.folder, input)) }); }
  catch (error) { process.parentPort.postMessage({ id: data.id, error: String(error?.message ?? error) }); }
});
