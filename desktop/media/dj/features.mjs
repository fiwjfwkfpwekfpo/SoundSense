/*
 * What a transition needs to know about a track, computed from decoded audio: a constant beat
 * grid fitted to the detected beats, the key, and the level of every bar near both ends.
 */
const mod = (value, by) => ((value % by) + by) % by;
const median = values => { const sorted = Float64Array.from(values).sort(), half = sorted.length >> 1; return sorted.length ? sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2 : 0; };

/** Peaks of the beat model (50 frames a second), downbeats snapped to the nearest beat. */
export function peaks(beat, downbeat, fps = 50) {
  const find = logits => {
    const found = [];
    for (let index = 0; index < logits.length; index++) {
      if (!(logits[index] > 0)) continue;
      let top = true; for (let near = Math.max(0, index - 3); near <= Math.min(logits.length - 1, index + 3); near++) if (logits[near] > logits[index]) { top = false; break; }
      if (!top) continue;
      const last = found.at(-1); if (last && index - last.end <= 1) { last.sum += index; last.count++; last.end = index; } else found.push({ sum: index, count: 1, end: index });
    }
    return found.map(item => item.sum / item.count / fps);
  };
  const beats = find(beat);
  const downbeats = [...new Set(find(downbeat).map(time => beats.reduce((best, value) => Math.abs(value - time) < Math.abs(best - time) ? value : best, beats[0] ?? time)))];
  return { beats, downbeats };
}

/** Circular mean of the beats against a period: where the beat falls, and how surely (0…1). */
function phase(beats, period) {
  let x = 0, y = 0; for (const time of beats) { const angle = 2 * Math.PI * time / period; x += Math.cos(angle); y += Math.sin(angle); }
  return { offset: Math.atan2(y, x) / (2 * Math.PI) * period, strength: beats.length ? Math.hypot(x, y) / beats.length : 0 };
}
/** Constant tempo through the whole track, or null when the beats do not fit one. */
export function fitGrid(beats, downbeats) {
  if (beats.length < 24) return null;
  const typical = median(beats.slice(1).map((time, index) => time - beats[index]));
  // Phase coherence over a fine range of periods: gaps without beats do not break it.
  let period = typical, strongest = -1;
  for (let step = 0; step <= 6000; step++) { const candidate = typical * (.96 + .08 * step / 6000), { strength } = phase(beats, candidate); if (strength > strongest) { strongest = strength; period = candidate; } }
  let { offset } = phase(beats, period);
  const errors = () => beats.map(time => time - offset - period * Math.round((time - offset) / period));
  for (let round = 0; round < 6; round++) {
    const error = errors(), limit = Math.max(.02, 2 * median(error.map(Math.abs)));
    let n = 0, sk = 0, st = 0, skk = 0, skt = 0;
    beats.forEach((time, index) => { if (Math.abs(error[index]) >= limit) return; const k = Math.round((time - offset) / period); n++; sk += k; st += time; skk += k * k; skt += k * time; });
    const divisor = n * skk - sk * sk; if (!divisor) return null;
    period = (n * skt - sk * st) / divisor; offset = (st - period * sk) / n;
  }
  const error = errors(), votes = [0, 0, 0, 0];
  for (const time of downbeats) votes[mod(Math.round((time - offset) / period), 4)]++;
  const bar = votes.indexOf(Math.max(...votes));
  const steady = median(error.map(Math.abs)) < .012 && error.filter(value => Math.abs(value) < .035).length / beats.length > .9
    && votes[bar] / Math.max(1, downbeats.length) > .8 && 60 / period >= 60 && 60 / period <= 190;
  return { period, offset: mod(offset + bar * period, 4 * period), steady };
}
/** The grid shifted to the beats heard near one end: recordings drift by a few hundredths of a second. */
export function localOffset(grid, beats, from, to) {
  const near = beats.filter(time => time >= from && time <= to); if (near.length < 12) return grid.offset;
  const { offset, strength } = phase(near, grid.period); if (strength < .9) return grid.offset;
  const shift = mod(offset - grid.offset + grid.period / 2, grid.period) - grid.period / 2;
  return Math.abs(shift) < .07 ? grid.offset + shift : grid.offset;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = -2 * Math.PI / size;
    for (let k = 0; k < half; k++) { const c = Math.cos(step * k), s = Math.sin(step * k); for (let i = k; i < n; i += size) { const j = i + half, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; } }
  }
}
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
/** Krumhansl key profiles against the spectral peaks between 110 Hz and 2 kHz. */
export function findKey(mono, rate) {
  const size = 4096, chroma = new Float64Array(12), re = new Float64Array(size), im = new Float64Array(size), window = Float64Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (size - 1)));
  const low = Math.ceil(110 * size / rate), high = Math.floor(2000 * size / rate), pitch = Array.from({ length: high + 1 }, (_, bin) => mod(Math.round(12 * Math.log2(bin * rate / size / 440) + 69), 12)), level = new Float64Array(high + 2);
  for (let start = 0; start + size <= mono.length; start += size) {
    for (let i = 0; i < size; i++) { re[i] = mono[start + i] * window[i]; im[i] = 0; }
    fft(re, im);
    for (let bin = low - 1; bin <= high + 1; bin++) level[bin] = Math.sqrt(Math.hypot(re[bin], im[bin]));
    for (let bin = low; bin <= high; bin++) if (level[bin] > level[bin - 1] && level[bin] > level[bin + 1]) chroma[pitch[bin]] += level[bin];
  }
  const normal = values => { const average = values.reduce((sum, value) => sum + value, 0) / 12, spread = Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / 12) || 1; return values.map(value => (value - average) / spread); };
  const heard = normal([...chroma]); let best = { score: -Infinity, tonic: 0, minor: false };
  for (const [profile, minor] of [[normal(MAJOR), false], [normal(MINOR), true]]) for (let tonic = 0; tonic < 12; tonic++) { let score = 0; for (let k = 0; k < 12; k++) score += heard[k] * profile[mod(k - tonic, 12)]; if (score > best.score) best = { score, tonic, minor }; }
  return { tonic: best.tonic, minor: best.minor };
}
/** First and last moment louder than 3% of the track's own loud parts. */
export function audible(mono, rate) {
  const block = Math.round(rate / 20), levels = [];
  for (let start = 0; start + block <= mono.length; start += block) { let sum = 0; for (let i = start; i < start + block; i++) sum += mono[i] * mono[i]; levels.push(Math.sqrt(sum / block)); }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * .9)] ?? 0, limit = Math.max(loud * .03, 1e-4);
  const first = levels.findIndex(value => value > limit), last = levels.findLastIndex(value => value > limit);
  return first < 0 ? { start: 0, end: mono.length / rate } : { start: first * block / rate, end: (last + 1) * block / rate };
}
export const rms = (values, from = 0, to = values.length) => { from = Math.max(0, Math.round(from)); to = Math.min(values.length, Math.round(to)); let sum = 0; for (let i = from; i < to; i++) sum += values[i] * values[i]; return to > from ? Math.sqrt(sum / (to - from)) : 0; };
/** The part below 150 Hz: two passes of a fourth-order filter, so nothing moves in time. */
export function lowBand(mono, rate) {
  const out = Float32Array.from(mono), w = 2 * Math.PI * 150 / rate, cos = Math.cos(w), sin = Math.sin(w);
  const pass = (Q, backwards) => {
    const alpha = sin / (2 * Q), a0 = 1 + alpha, b0 = (1 - cos) / 2 / a0, b1 = (1 - cos) / a0, a1 = -2 * cos / a0, a2 = (1 - alpha) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let n = 0; n < out.length; n++) { const i = backwards ? out.length - 1 - n : n, x = out[i], y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = y; }
  };
  for (const backwards of [false, true]) for (const Q of [.5412, 1.3066]) pass(Q, backwards);
  return out;
}
/** Whole bars between two moments, and their levels. `reference` is the level of the track. */
export function barLevels({ mono, low, rate, bar, offset, from, to, reference }) {
  const first = Math.ceil((from - .15 - offset) / bar), last = Math.floor((to + .15 - offset) / bar), full = [], bass = [];
  for (let k = first; k < last; k++) { const a = (offset + k * bar) * rate, b = a + bar * rate; full.push(+(rms(mono, a, b) / reference).toFixed(4)); bass.push(+(rms(low, a, b) / reference).toFixed(4)); }
  return { first: +(offset + first * bar).toFixed(4), full, low: bass };
}
