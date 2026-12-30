package app.soundsense.playback;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.robolectric.Shadows.shadowOf;

import android.content.Intent;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Looper;
import com.getcapacitor.JSObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ServiceController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowLooper;
import org.robolectric.util.ReflectionHelpers;

/** The app was opened again and nothing has been played yet. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public final class RestoredTrackTest {
    @Test public void isOfferedToTheHeadset() throws Exception {
        ServiceController<AudioPlaybackService> controller = Robolectric.buildService(AudioPlaybackService.class, new Intent()).create();
        JSObject metadata = new JSObject(); metadata.put("trackId", "sc-1"); metadata.put("title", "Title"); metadata.put("artist", "Artist"); metadata.put("next", true);
        JSObject options = new JSObject(); options.put("action", "metadata"); options.put("metadata", metadata);
        controller.get().command(options); settle();
        MediaSession session = ReflectionHelpers.getField(controller.get(), "session"); PlaybackState state = ReflectionHelpers.getField(session, "mPlaybackState");
        // Android drops the "play" key of a session that does not announce the action.
        assertNotNull(state); assertEquals(PlaybackState.STATE_PAUSED, state.getState()); assertNotEquals(0, state.getActions() & PlaybackState.ACTION_PLAY);
        controller.destroy();
    }
    private void settle() {
        for (Looper looper : ShadowLooper.getAllLoopers()) {
            try { shadowOf(looper).idleFor(java.time.Duration.ofMillis(200)); } catch (IllegalStateException quitting) { /* Nothing left to run. */ }
        }
    }
}
