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
}
