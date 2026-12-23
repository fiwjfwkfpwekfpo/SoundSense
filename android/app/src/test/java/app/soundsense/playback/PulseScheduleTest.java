package app.soundsense.playback;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public final class PulseScheduleTest {
    private static final double NONE = Double.NaN;

    @Test public void hiddenPlaybackWakesOncePerSecond() {
        assertEquals(200, PulseSchedule.delay(false, true, 250, NONE));
        assertEquals(1000, PulseSchedule.delay(false, true, 1000, NONE));
        assertEquals(5000, PulseSchedule.delay(false, false, 1000, NONE));
        assertEquals(1000, PulseSchedule.delay(false, false, 250, NONE));
    }

    @Test public void crossfadePointIsNotSleptThrough() {
        assertEquals(1000, PulseSchedule.delay(false, true, 1000, 42));
        assertEquals(620, PulseSchedule.delay(false, true, 1000, .62));
        assertEquals(8, PulseSchedule.delay(false, true, 1000, .001));
        assertEquals(16, PulseSchedule.delay(true, true, 1000, .001));
    }

    @Test public void lateNextTrackDoesNotSpinTheLooper() {
        assertEquals(100, PulseSchedule.delay(false, true, 1000, 0));
        assertEquals(100, PulseSchedule.delay(false, true, 250, -2.5));
    }
}
