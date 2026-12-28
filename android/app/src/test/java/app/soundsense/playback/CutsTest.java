package app.soundsense.playback;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class CutsTest {
    private final Cuts cuts = new Cuts(new double[] { 0, 40, 90 }, new double[] { 10, 65, Cuts.FOREVER });

    @Test public void leavesACutAtItsEnd() {
        assertEquals(10, cuts.start(), 0); assertEquals(39, cuts.land(39), 0); assertEquals(65, cuts.land(40), 0);
        assertTrue(cuts.land(95) >= Cuts.FOREVER);
        assertEquals(90, cuts.end(100), 0); assertEquals(100, Cuts.NONE.end(100), 0);
    }
    @Test public void knowsWhenTheNextCutComes() {
        assertEquals(30, cuts.ahead(10), 0); assertEquals(25, cuts.ahead(65), 0);
        assertTrue(Double.isNaN(Cuts.NONE.ahead(5)));
    }
    @Test public void theSystemClockSkipsTheCuts() {
        for (double[] pair : new double[][] { { 10, 0 }, { 39, 29 }, { 65, 30 }, { 89, 54 } }) {
            assertEquals(pair[1], cuts.shown(pair[0]), 0); assertEquals(pair[0], cuts.original(pair[1]), 0);
        }
        assertEquals(55, cuts.shown(100), 0);
    }
    @Test public void takesAPartOfTheWave() {
        assertArrayEquals(new double[] { 2, 3 }, Cuts.part(new double[] { 0, 1, 2, 3, 4 }, 40, 80, 100), 0);
    }
}
