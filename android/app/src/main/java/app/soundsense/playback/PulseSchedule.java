package app.soundsense.playback;

/** How long the audio looper may sleep before the next pulse. */
final class PulseSchedule {
    static final long ENVELOPE = 16, VISIBLE = 200, IDLE = 1000, IDLE_HIDDEN = 5000, LATE = 100;
    /**
     * `reportEvery` is 250 ms while the WebView is visible and longer when it is hidden; `remaining` is the
     * time in seconds to an armed crossfade, NaN without one.
     */
    static long delay(boolean fading, boolean playing, long reportEvery, double remaining) {
        if (fading) return ENVELOPE;
        boolean hidden = reportEvery >= 1000;
        long delay = playing ? hidden ? 1000 : VISIBLE : hidden ? IDLE_HIDDEN : IDLE;
        if (Double.isNaN(remaining)) return delay;
        // The crossfade point has passed but the next track is still loading.
        if (remaining <= 0) return Math.min(delay, LATE);
        return Math.min(delay, Math.max(8, (long)(remaining * 1000)));
    }
}
