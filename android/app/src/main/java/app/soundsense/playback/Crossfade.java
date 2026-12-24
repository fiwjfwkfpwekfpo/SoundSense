package app.soundsense.playback;

import java.util.Arrays;

/** The overlap planned by the service itself; the same rules as src/core/audio/crossfade.ts. */
final class Crossfade {
    private static final double SILENCE = .035, LONGEST = 12, QUIET = 5;
    final double at, position, duration, fadeOut, fadeIn;
    private Crossfade(double at, double position, double duration, double fadeOut, double fadeIn) { this.at = at; this.position = position; this.duration = duration; this.fadeOut = fadeOut; this.fadeIn = fadeIn; }

    static double out(double passed, double duration, double fade) { return Math.cos(part(passed - duration + fade, fade) * Math.PI / 2); }
    static double in(double passed, double fade) { return Math.sin(part(passed, fade) * Math.PI / 2); }
    private static double part(double passed, double fade) { return fade <= 0 ? passed >= 0 ? 1 : 0 : clamp(passed / fade, 0, 1); }
    private static double clamp(double value, double low, double high) { return Math.max(low, Math.min(high, value)); }

    /** Waves may be empty: the whole track counts as loud then. Null means no overlap. */
    static Crossfade plan(double[] fromWave, double fromLength, double[] toWave, double toLength, double chosen) {
        if (chosen <= 0 || fromLength <= 0) return null;
        if (toLength <= 0) { toWave = new double[0]; toLength = LONGEST; }
        double[] a = played(fromWave, fromLength), b = played(toWave, toLength);
        double room = Math.min(LONGEST, Math.min(a[1] - a[0], b[1] - b[0])), seconds = Math.min(chosen, room), longest = Math.min(seconds + QUIET, room);
        if (!(seconds > 0)) return null;
        double loudEnd = loud(fromWave, fromLength)[1], intro = Math.max(0, loud(toWave, toLength)[0] - b[0]);
        double at = clamp(loudEnd - (intro <= longest ? intro : 0), a[1] - longest, a[1] - seconds);
        double duration = Math.min(longest, audible(fromWave, fromLength, SILENCE)[1] - at), low = Math.max(1, seconds / 2), high = Math.max(1, seconds);
        return new Crossfade(at, b[0], duration, Math.min(duration, clamp(duration - intro, low, high)), Math.min(duration, clamp(loudEnd - at, low, high)));
    }
    private static double[] audible(double[] wave, double length, double threshold) {
        int first = 0, last = wave.length - 1;
        while (first < wave.length && !(wave[first] > threshold)) first++;
        if (first >= wave.length) return new double[] { 0, length };
        while (last > first && !(wave[last] > threshold)) last--;
        return new double[] { (double)first / wave.length * length, (double)(last + 1) / wave.length * length };
    }
    private static double body(double[] wave) {
        double[] values = Arrays.stream(wave).filter(value -> value > SILENCE).sorted().toArray();
        return values.length == 0 ? 0 : values[values.length / 2];
    }
    private static double[] played(double[] wave, double length) {
        double[] whole = audible(wave, length, SILENCE), near = audible(wave, length, Math.max(SILENCE, body(wave) * .15));
        return new double[] { Math.min(near[0], whole[0] + 2), Math.max(near[1], whole[1] - 8) };
    }
    private static double[] loud(double[] wave, double length) {
        int count = wave.length, width = (int)Math.max(1, Math.round(count / length)), left = width >> 1;
        double[] sums = new double[count + 1], smooth = new double[count];
        for (int index = 0; index < count; index++) sums[index + 1] = sums[index] + wave[index] * wave[index];
        for (int index = 0; index < count; index++) smooth[index] = Math.sqrt((sums[Math.min(count, index - left + width)] - sums[Math.max(0, index - left)]) / width);
        return audible(smooth, length, body(wave) * .5);
    }
}
