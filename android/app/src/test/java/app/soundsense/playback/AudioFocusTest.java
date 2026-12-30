package app.soundsense.playback;

import static org.junit.Assert.assertEquals;
import static org.robolectric.Shadows.shadowOf;

import android.content.Intent;
import android.media.AudioManager;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ServiceController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowLooper;
import org.robolectric.shadows.ShadowMediaPlayer;

/** Calls and voice messages take the audio away for a while. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public final class AudioFocusTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private ServiceController<AudioPlaybackService> controller;
    private AudioPlaybackService service;
    private final List<String> actions = new ArrayList<>();

    @Before public void play() throws Exception {
        ShadowMediaPlayer.setMediaInfoProvider(source -> new ShadowMediaPlayer.MediaInfo(60_000, 0));
        controller = Robolectric.buildService(AudioPlaybackService.class, new Intent()).create().startCommand(0, 1);
        service = controller.get();
        service.setListener((event, data) -> { if ("action".equals(event)) synchronized (actions) { actions.add(data.optString("type")); } });
        PluginCall call = new PluginCall(null, "", "", "prepare", new JSObject()) {
            @Override public void resolve() {}
            @Override public void reject(String message) { throw new AssertionError(message); }
            @Override public void reject(String message, Exception error) { throw new AssertionError(message, error); }
        };
        File file = folder.newFile("track.mp3");
        service.prepare("a", "file://" + file, "local-1", "Title", "Artist", new JSONObject(), call);
        settle();
        command("start");
    }
    @After public void stop() { controller.destroy(); }

    private void settle() {
        for (Looper looper : ShadowLooper.getAllLoopers()) {
            // The looper of the service from the previous test may still be on its way out.
            try { shadowOf(looper).idleFor(java.time.Duration.ofMillis(200)); } catch (IllegalStateException quitting) { /* Nothing left to run. */ }
        }
    }
    private void command(String action) throws Exception { JSObject options = new JSObject(); options.put("slot", "a"); options.put("action", action); service.command(options); settle(); }
    private void focus(int change) { service.audioFocusChanged(change); settle(); }

    @Test public void continuesAfterAnInterruption() {
        focus(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT); focus(AudioManager.AUDIOFOCUS_GAIN);
        assertEquals(List.of("pause", "play"), actions);
    }
    @Test public void staysPausedWhenThePauseWasMadeByHand() throws Exception {
        focus(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT);
        command("start"); command("pause"); actions.clear();
        focus(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK); focus(AudioManager.AUDIOFOCUS_GAIN);
        assertEquals(List.of(), actions);
    }
}
