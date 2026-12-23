package app.soundsense.playback;
import org.junit.Test;
import static org.junit.Assert.*;

public class SessionControlsTest {
    @Test public void previousUsesFiveSecondBoundary() {
        assertFalse(SessionControls.restart(5, true));
        assertTrue(SessionControls.restart(5.01, true));
        assertTrue(SessionControls.restart(1, false));
    }
    @Test public void duplicateHeadsetEventsDoNotSkipTwice() {
        SessionControls controls = new SessionControls();
        assertTrue(controls.accepts("next", 100));
        assertFalse(controls.accepts("next", 140));
        assertTrue(controls.accepts("previous", 150));
        assertTrue(controls.accepts("next", 400));
    }
    @Test public void oldAcknowledgementCannotRemoveANewerLike() {
        String old = SessionControls.pending(true), next = SessionControls.pending(false);
        assertFalse(SessionControls.acknowledged(next, old));
        assertTrue(SessionControls.acknowledged(next, next));
        assertFalse(SessionControls.liked(next,true));
        assertTrue(SessionControls.liked(null,true));
    }
    @Test public void steadyPlaybackSendsItsStateOnce() {
        SessionControls controls = new SessionControls(); int sent = 0;
        for (int second = 0; second < 600; second++) if (controls.stateChanged("playing", 5_000 + second * 1000L, 1, 90_000 + second * 1000L)) sent++;
        assertEquals(1, sent);
    }

    @Test public void seekPauseAndSpeedReachTheSystem() {
        SessionControls controls = new SessionControls();
        assertTrue(controls.stateChanged("playing", 0, 1, 1000));
        assertTrue("seek", controls.stateChanged("playing", 60_000, 1, 2000));
        assertTrue("speed", controls.stateChanged("playing", 61_000, 1.25f, 3000));
        assertTrue("pause", controls.stateChanged("paused", 62_250, 0, 4000));
        assertFalse("paused stays paused", controls.stateChanged("paused", 62_250, 0, 900_000));
        assertTrue("like", controls.stateChanged("paused+liked", 62_250, 0, 901_000));
    }
}
