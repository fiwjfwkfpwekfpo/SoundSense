package app.soundsense.playback;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.robolectric.Shadows.shadowOf;

import android.content.Intent;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.json.JSONArray;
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
import org.robolectric.util.ReflectionHelpers;
import org.robolectric.util.ReflectionHelpers.ClassParameter;

/** The page is frozen and answers nothing: the service goes on through its copy of the queue. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public final class FrozenPageTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private ServiceController<AudioPlaybackService> controller;
    private AudioPlaybackService service;
    private final List<String> advanced = new ArrayList<>();
    private File first, next;

    @Before public void play() throws Exception {
        ShadowMediaPlayer.setMediaInfoProvider(source -> new ShadowMediaPlayer.MediaInfo(3_600_000, 0));
        controller = Robolectric.buildService(AudioPlaybackService.class, new Intent()).create().startCommand(0, 1); service = controller.get();
        service.setListener((event, data) -> { if ("advanced".equals(data.optString("type"))) synchronized (advanced) { advanced.add(data.optString("trackId")); } });
        first = folder.newFile("first.mp3"); next = folder.newFile("next.mp3");
        PluginCall call = new PluginCall(null, "", "", "prepare", new JSObject()) {
            @Override public void resolve() {}
            @Override public void reject(String message) { throw new AssertionError(message); }
            @Override public void reject(String message, Exception error) { throw new AssertionError(message, error); }
        };
        service.prepare("a", "file://" + first, "first", "Title", "Artist", new JSONObject(), call); settle(200);
        JSObject start = new JSObject(); start.put("slot", "a"); start.put("action", "start"); service.command(start); settle(200);
    }
    @After public void stop() { controller.destroy(); }

    private static JSONObject item(String id, File file) throws Exception {
        JSONArray sources = new JSONArray(); if (file != null) sources.put(new JSONObject().put("kind", "local").put("id", "file://" + file));
        return new JSONObject().put("trackId", id).put("title", id).put("duration", 3600).put("sources", sources);
    }
    private void queue(JSONObject... items) throws Exception {
        JSObject options = new JSObject(); options.put("action", "queue"); options.put("auto", true); options.put("cursor", 0); options.put("items", new JSONArray(List.of(items)));
        service.command(options); settle(200);
    }
    /** On the thread of the service, like everything that it does itself. */
    private void end() {
        Handler audio = ReflectionHelpers.getField(service, "audio");
        audio.post(() -> {
            Object current = ReflectionHelpers.getField(service, "current"); ReflectionHelpers.setField(current, "playing", false); ReflectionHelpers.setField(current, "ended", true);
            ReflectionHelpers.callInstanceMethod(service, "takeOver", ClassParameter.from(String.class, "ended"));
        });
        settle(1);
    }
    private void settle(long ms) {
        for (Looper looper : ShadowLooper.getAllLoopers()) {
            try { shadowOf(looper).idleFor(java.time.Duration.ofMillis(ms)); } catch (IllegalStateException quitting) { /* Nothing left to run. */ }
        }
    }
    /** Links are looked up on a thread of their own. */
    private boolean waitFor(BooleanSupplier done, long step) throws Exception { for (int i = 0; i < 60 && !done.getAsBoolean(); i++) { Thread.sleep(20); settle(step); } return done.getAsBoolean(); }

    @Test public void passesOverTracksItCannotFind() throws Exception {
        queue(item("first", first), item("x1", null), item("x2", null), item("x3", null), item("x4", null), item("next", next));
        end(); waitFor(() -> !advanced.isEmpty(), 100); assertEquals(List.of("next"), advanced);
    }
    @Test public void triesAgainWhenNothingCouldBeLoaded() throws Exception {
        next.delete(); ShadowMediaPlayer.addException(org.robolectric.shadows.util.DataSource.toDataSource(service, android.net.Uri.parse("file://" + next)), new java.io.IOException("offline"));
        queue(item("first", first), item("next", next)); end();
        assertFalse(waitFor(() -> !advanced.isEmpty(), 100));
        ShadowMediaPlayer.resetStaticState(); ShadowMediaPlayer.setMediaInfoProvider(source -> new ShadowMediaPlayer.MediaInfo(3_600_000, 0));
        waitFor(() -> !advanced.isEmpty(), 5_000); assertEquals(List.of("next"), advanced);
    }
    @Test public void aPauseCallsTheNextTryOff() throws Exception {
        ShadowMediaPlayer.addException(org.robolectric.shadows.util.DataSource.toDataSource(service, android.net.Uri.parse("file://" + next)), new java.io.IOException("offline"));
        queue(item("first", first), item("next", next)); end(); waitFor(() -> false, 100);
        service.audioFocusChanged(AudioManager.AUDIOFOCUS_LOSS); settle(200);
        ShadowMediaPlayer.resetStaticState(); ShadowMediaPlayer.setMediaInfoProvider(source -> new ShadowMediaPlayer.MediaInfo(3_600_000, 0));
        assertFalse(waitFor(() -> !advanced.isEmpty(), 5_000));
    }
}
