package app.soundsense.waveform;

import app.soundsense.cache.WaveformCache;

/** Bass energy in 50 ms frames, computed only for the beat visuals. */
final class WaveformRhythm {
    private final double[] bass;
    private final long[] counts;
    private double low1, low2, alpha, startFrame, framesPerSample;
    private int alphaRate;

    WaveformRhythm(double duration) {
        int frames = Math.max(1, Math.min(WaveformCache.MAX_RHYTHM, (int)Math.ceil(duration * WaveformCache.RHYTHM_FPS)));
        bass = new double[frames]; counts = new long[frames];
    }

    void begin(int rate, int channels, long timestampUs) {
        if (alphaRate != rate) { alphaRate = rate; alpha = 1 - Math.exp(-2 * Math.PI * 140.0 / rate); }
        startFrame = timestampUs / 1_000_000.0 * WaveformCache.RHYTHM_FPS;
        framesPerSample = WaveformCache.RHYTHM_FPS / (double)(channels * rate);
    }

    void add(double value, int sample) {
        low1 += alpha * (value - low1); low2 += alpha * (low1 - low2);
        int frame = Math.max(0, Math.min(bass.length - 1, (int)(startFrame + sample * framesPerSample)));
        bass[frame] += low2 * low2; counts[frame]++;
    }

    byte[] finish() {
        double[] level = new double[bass.length];
        for (int index = 0; index < bass.length; index++) level[index] = Math.sqrt(bass[index] / Math.max(1, counts[index]));
        double[] sorted = level.clone(); java.util.Arrays.sort(sorted);
        double top = Math.max(1e-4, sorted[Math.min(sorted.length - 1, (int)(sorted.length * .98))]);
        byte[] bytes = new byte[level.length];
        for (int index = 0; index < level.length; index++) bytes[index] = (byte)Math.max(0, Math.min(255, Math.round(level[index] / top * 255)));
        return bytes;
    }
}
