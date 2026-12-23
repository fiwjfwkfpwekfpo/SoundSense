/** Bass energy in 50 ms frames, computed only for the beat visuals. */
export function createWaveformRhythm(duration, fps, maxFrames) {
  const frames = Math.max(1, Math.min(maxFrames, Math.ceil(duration * fps)));
  const bass = new Float64Array(frames), counts = new Float64Array(frames);
  let alpha = 0, low1 = 0, low2 = 0, framesPerSample = 0;
  return {
    begin(rate) { alpha = 1 - Math.exp(-2 * Math.PI * 140 / rate); framesPerSample = fps / rate; },
    add(value, sample) {
      low1 += alpha * (value - low1); low2 += alpha * (low1 - low2);
      const frame = Math.max(0, Math.min(frames - 1, Math.floor(sample * framesPerSample)));
      bass[frame] += low2 * low2; counts[frame]++;
    },
    finish() {
      const level = Array.from(bass, (value, index) => Math.sqrt(value / Math.max(1, counts[index])));
      const sorted = [...level].sort((a, b) => a - b);
      const top = Math.max(1e-4, sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * .98))]);
      return Buffer.from(level.map(value => Math.max(0, Math.min(255, Math.round(value / top * 255)))));
    },
  };
}
