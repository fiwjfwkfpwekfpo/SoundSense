package app.soundsense.playback;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.Arrays;
import org.junit.Test;

/** The cases of tests/unit/core/audio/crossfade.test.ts. */
public final class CrossfadeTest {
    /** 200 s in 1000 points; pairs of seconds and level. */
    private static double[] wave(double... parts) {
        double[] values = new double[1000]; int at = 0;
        for (int index = 0; index < parts.length; index += 2) { int end = at + (int)(parts[index] * 5); Arrays.fill(values, at, end, parts[index + 1]); at = end; }
        return values;
    }
    private static final double[] LOUD = wave(200, .8), FADED = wave(190, .8, 3, .5, 3, .3, 4, .1), INTRO = wave(4, .2, 196, .8), LONG_INTRO = wave(30, .2, 170, .8);
    private static void check(double[] from, double[] to, double seconds, double at, double duration, double fadeOut, double fadeIn) {
        Crossfade plan = Crossfade.plan(from, 200, to, 200, seconds);
        assertEquals(at, plan.at, .01); assertEquals(0, plan.position, .01); assertEquals(duration, plan.duration, .01);
        assertEquals(fadeOut, plan.fadeOut, .01); assertEquals(fadeIn, plan.fadeIn, .01);
    }

    @Test public void loudTracksOverlapForTheChosenTime() {
        for (double seconds : new double[] { 1, 3, 6, 12 }) check(LOUD, LOUD, seconds, 200 - seconds, seconds, seconds, seconds);
        check(new double[0], new double[0], 3, 197, 3, 3, 3);
        assertNull(Crossfade.plan(LOUD, 200, LOUD, 200, 0));
        assertEquals(197, Crossfade.plan(LOUD, 200, INTRO, 0, 3).at, .01);
    }
    @Test public void fadeOutRingsUnderTheNextTrack() { check(FADED, LOUD, 3, 193, 7, 3, 1.5); }
    @Test public void quietIntroIsHiddenUnderTheEnding() { check(LOUD, INTRO, 3, 196.4, 3.6, 1.5, 3); }
    @Test public void longIntroStaysAfterTheEnding() { check(LOUD, LONG_INTRO, 3, 197, 3, 1.5, 3); }
    @Test public void gainsKeepThePower() {
        for (double at = 0; at <= 3; at += .1) assertEquals(1, Math.pow(Crossfade.out(at, 3, 3), 2) + Math.pow(Crossfade.in(at, 3), 2), 1e-9);
        assertEquals(1, Crossfade.out(5, 8, 2), 1e-9); assertEquals(0, Crossfade.out(8, 8, 2), 1e-9); assertEquals(1, Crossfade.in(1, 1), 1e-9);
    }
}
