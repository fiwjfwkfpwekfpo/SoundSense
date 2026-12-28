package app.soundsense.playback;

import java.util.Arrays;
import org.json.JSONArray;

/** Parts of a track that are not played, in seconds of the original file; the same rules as src/core/audio/cuts.ts. */
final class Cuts {
    /** A cut up to here or further is the end of the track. */
    static final double FOREVER = 1e6;
    static final Cuts NONE = new Cuts(new double[0], new double[0]);
    private final double[] from, to;
    Cuts(double[] from, double[] to) { this.from = from; this.to = to; }
    static Cuts of(JSONArray value) {
        int count = value == null ? 0 : value.length();
        if (count == 0) return NONE;
        double[] from = new double[count], to = new double[count];
        for (int index = 0; index < count; index++) {
            JSONArray cut = value.optJSONArray(index);
            from[index] = cut == null ? 0 : cut.optDouble(0, 0); to[index] = cut == null ? 0 : cut.optDouble(1, 0);
        }
        return new Cuts(from, to);
    }
    boolean isEmpty() { return from.length == 0; }
    /** A position inside a cut moves to its end. */
    double land(double position) {
        for (int index = 0; index < from.length; index++) if (position >= from[index] && position < to[index]) return to[index];
        return position;
    }
    double start() { return land(0); }
    double end(double length) { int last = from.length - 1; return last >= 0 && to[last] >= FOREVER ? Math.min(length, from[last]) : length; }
    /** Seconds to the next cut; NaN without one. */
    double ahead(double position) {
        for (int index = 0; index < from.length; index++) if (to[index] > position) return from[index] - position;
        return Double.NaN;
    }
    double shown(double position) {
        double time = position;
        for (int index = 0; index < from.length; index++) time -= Math.max(0, Math.min(to[index], position) - from[index]);
        return time;
    }
    double original(double shown) {
        double position = shown;
        for (int index = 0; index < from.length; index++) if (from[index] <= position) position += to[index] - from[index];
        return position;
    }
    /** The samples of a wave between two moments of a track. */
    static double[] part(double[] wave, double from, double to, double length) {
        if (wave.length == 0 || length <= 0) return wave;
        int first = (int)Math.max(0, Math.min(wave.length, Math.round(from / length * wave.length))), last = (int)Math.max(first, Math.min(wave.length, Math.round(to / length * wave.length)));
        return Arrays.copyOfRange(wave, first, last);
    }
}
