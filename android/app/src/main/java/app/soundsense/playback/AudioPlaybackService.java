package app.soundsense.playback;

import app.soundsense.MainActivity;
import app.soundsense.R;
import app.soundsense.cache.MusicCache;
import app.soundsense.cache.WaveformCache;
import app.soundsense.debug.DebugSettings;
import app.soundsense.debug.PlaybackDiagnostics;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.MediaPlayer;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.graphics.Bitmap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.PlaybackException;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.common.util.UnstableApi;

/** Media I/O and envelopes have their own looper, independent of WebView animation work. */
@androidx.annotation.OptIn(markerClass = UnstableApi.class)
public class AudioPlaybackService extends Service {
    public interface EventListener { void accept(String event, JSObject data); }
    /** Who waits for a slot to become ready: the WebView (a plugin call) or the service itself (autonomous queue). */
    interface Ready { void resolve(); void reject(String message); void reject(String message, String code); void reject(String message, Exception error); }
    static Ready of(PluginCall call) {
        return new Ready() {
            @Override public void resolve() { call.resolve(); }
            @Override public void reject(String message) { call.reject(message); }
            @Override public void reject(String message, String code) { call.reject(message, code); }
            @Override public void reject(String message, Exception error) { call.reject(message, error); }
        };
    }
    public class LocalBinder extends Binder { public AudioPlaybackService service() { return AudioPlaybackService.this; } }
    private final LocalBinder binder = new LocalBinder();
    private static final String CHANNEL = "soundsense_playback";
    private static final int NOTIFICATION = 40;
    private HandlerThread thread;
    private Handler audio;
    private AudioManager manager;
    private AudioFocusRequest focus;
    private MediaSession session;
    private final ExecutorService artworkIo = Executors.newSingleThreadExecutor();
    private Bitmap logo, lastCover;
    private final SessionControls controls = new SessionControls();
    private android.content.SharedPreferences likes;
    private String extraAction = "shuffle";
    private int loadingQueueIndex = -1;
    private org.json.JSONObject labels = new org.json.JSONObject();
    private volatile EventListener listener;
    private final Slot a = new Slot("a"), b = new Slot("b");
    private Slot current = a, fadingFrom, fadingTo;
    private long envelopeStart, envelopeDuration;
    private double envelopeOut, envelopeIn;
    private float envelopeStartGain = 1, duck = 1;
    private boolean foreground = false, resumeAfterFocus = false;
    private long lastNotification = 0;
    private long lastReport = 0;
    /** Position reports to the WebView: 250 ms while it is visible, rarer in the background (fewer wake-ups). */
    private long reportEvery = 250;
    /*
     * Native hand-off to the next track. The WebView prepares the next slot and "arms" it; the
     * switch itself (crossfade, gapless start at the end, notification "next") then happens here,
     * on the audio looper. With the screen off Android throttles WebView timers (after ~5 min
     * to about one wake-up per minute), so a switch driven by JavaScript could be missed.
     */
    private Slot armedFrom, armedTo; private String armedTrack = "";
    private double armAt = -1, armUntil = Double.MAX_VALUE, armDuration = 0, armFadeOut = 0, armFadeIn = 0, armPosition = 0;
    private class Slot {
        boolean loop, closed; int closing;
        final String id; MediaPlayer player; ExoPlayer stream; boolean ready, playing, ended, buffering; float gain = 1, fade = 1;
        String title = "", artist = "", trackId = "", artworkUri = ""; Ready pending;
        Bitmap artwork; int artworkGeneration; boolean liked, hasPrevious, hasNext;
        String failureReason, failureMessage, sourceUri = ""; boolean offline;
        Integer failureStatus; int requests;
        org.json.JSONObject sourceHeaders = new org.json.JSONObject();
        long bufferingAt, catalogDurationMs;
        String backendTrack = "", processingTrack = "", provider = "";
        float nextRate = 1, nextPitch = 1, nextBoost = 1;
        int boostSession; float appliedBoost = 1;
        float rate = 1, pitch = 1, boost = 1; android.media.audiofx.LoudnessEnhancer loudness;
        final PlaybackEffects effects = new PlaybackEffects();
        org.json.JSONObject tone, nextTone;
        Slot(String id) { this.id = id; }
    }
    /** Parts left out of playback, by track; the service jumps over them itself, also while the WebView is frozen. */
    private final java.util.HashMap<String, Cuts> cuts = new java.util.HashMap<>();
    private Cuts cuts(Slot target) { Cuts value = cuts.get(target.trackId); return value == null ? Cuts.NONE : value; }
    private void setCuts(String trackId, org.json.JSONArray value) { Cuts next = Cuts.of(value); if (next.isEmpty()) cuts.remove(trackId); else cuts.put(trackId, next); }
    private Slot slot(String id) { return "b".equals(id) ? b : a; }
    private void emit(String event, JSObject value) { EventListener callback = listener; if (callback != null) { try { callback.accept(event, value); } catch (RuntimeException ignored) { /* A detached WebView cannot stop foreground audio. */ } } }
    public void setListener(EventListener callback) { listener = callback; }
    public void diagnostics(PluginCall call) { audio.post(() -> {
        JSObject value = new JSObject(); value.put("entries", PlaybackDiagnostics.snapshot());
        PowerManager power = (PowerManager)getSystemService(POWER_SERVICE);
        value.put("screenOn", power.isInteractive()); value.put("powerSave", power.isPowerSaveMode()); value.put("unrestricted", power.isIgnoringBatteryOptimizations(getPackageName()));
        JSObject slots = new JSObject(); for (Slot target : new Slot[] {a, b}) { JSObject item = new JSObject(); item.put("trackId", target.trackId); item.put("ready", target.ready); item.put("playing", target.playing); item.put("buffering", target.buffering); item.put("offline", target.offline); item.put("position", position(target)); item.put("rate", target.rate); item.put("pitch", target.pitch); item.put("volume", target.boost); gainDetails(target, item); item.put("artwork", target.artwork != null); item.put("backend", target.stream != null ? "Media3" : "MediaPlayer"); if (target.stream != null) { item.put("appliedRate", target.stream.getPlaybackParameters().speed); item.put("appliedPitch", target.stream.getPlaybackParameters().pitch); } slots.put(target.id, item); }
        value.put("slots", slots); value.put("current", current.id); call.resolve(value);
    }); }
    private void action(String type, Slot slot) {
        JSObject value = new JSObject(); value.put("type", type);
        if (slot != null) { value.put("slot", slot.id); if ("like".equals(type)) value.put("liked", slot.liked); if ("error".equals(type)) { value.put("reason", slot.failureReason == null ? "decoder" : slot.failureReason); value.put("code", slot.failureMessage == null ? "native" : slot.failureMessage); if (slot.failureStatus != null) value.put("status", slot.failureStatus); } }
        PlaybackDiagnostics.record("control." + type, slot == null ? "" : slot.trackId, slot == null ? null : slot.failureMessage, slot == null ? null : slot.failureReason, null);
        emit("action", value);
    }
    private final AudioManager.OnAudioFocusChangeListener focusListener = this::audioFocusChanged;
    void audioFocusChanged(int change) { audio.post(() -> {
        if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) { duck = .2f; volume(a); volume(b); }
        else if (change == AudioManager.AUDIOFOCUS_GAIN) { duck = 1; volume(a); volume(b); if (resumeAfterFocus) { resumeAfterFocus = false; if (!audible(current)) { action("play", current); start(current, position(current)); } } }
        else if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) { resumeAfterFocus = change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT && (current.playing || audible(current)); pauseAll(); duck = 1; action("pause", current); }
    }); }
    private final BroadcastReceiver noisy = new BroadcastReceiver() { @Override public void onReceive(Context context, Intent intent) { audio.post(() -> { resumeAfterFocus = false; pauseAll(); action("pause", current); }); } };

    @Override public void onCreate() {
        super.onCreate(); thread = new HandlerThread("SoundSenseAudio"); thread.start(); audio = new Handler(thread.getLooper()); manager = (AudioManager) getSystemService(AUDIO_SERVICE);
        likes = getSharedPreferences("pending-media-likes", MODE_PRIVATE);
        DebugSettings.init(this);
        PlaybackDiagnostics.init(this);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "SoundSense", NotificationManager.IMPORTANCE_LOW); channel.setSound(null, null); getSystemService(NotificationManager.class).createNotificationChannel(channel);
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attributes()).setOnAudioFocusChangeListener(focusListener, audio).build();
        }
        session = new MediaSession(this, "SoundSense");
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setPlaybackToLocal(attributes());
        session.setSessionActivity(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        android.os.Bundle slots = new android.os.Bundle(); slots.putBoolean("android.media.playback.ALWAYS_RESERVE_SPACE_FOR.ACTION_SKIP_TO_PREVIOUS", true); slots.putBoolean("android.media.playback.ALWAYS_RESERVE_SPACE_FOR.ACTION_SKIP_TO_NEXT", true); session.setExtras(slots);
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { audio.post(() -> { action("play", current); start(current, position(current)); }); }
            @Override public void onPause() { audio.post(() -> { resumeAfterFocus = false; pauseAll(); action("pause", current); }); }
            @Override public void onSkipToNext() { navigate("next"); }
            @Override public void onSkipToPrevious() { navigate("previous"); }
            @Override public void onSeekTo(long milliseconds) { systemSeek(milliseconds / 1000.0); }
            @Override public void onCustomAction(String command, android.os.Bundle extras) {
                if ("soundsense.like".equals(command)) toggleLike();
                else if (command.equals("soundsense." + extraAction)) {
                    if ("forward".equals(extraAction) || "rewind".equals(extraAction)) systemSeek(cuts(current).shown(position(current)) + ("forward".equals(extraAction) ? 10 : -10));
                    else action(extraAction, current);
                }
            }
            @Override public void onStop() { audio.post(() -> { pauseAll(); action("pause", current); stopForeground(true); foreground = false; stopSelf(); }); }
        }, audio);
        session.setActive(true);
        artworkIo.execute(() -> { try { Bitmap bitmap = MediaArtwork.load(this, ""); audio.post(() -> { logo = bitmap; if (current.ready) { updateMetadata(); updateNotification(); } }); } catch (Exception ignored) {} });
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED); else registerReceiver(noisy, filter);
        audio.post(pulse);
    }
    private AudioAttributes attributes() { return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build(); }
    @Override public IBinder onBind(Intent intent) { return binder; }
    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (!foreground) { startForeground(NOTIFICATION, notification()); foreground = true; }
        String action = intent == null ? null : intent.getAction();
        if (action != null) audio.post(() -> {
            if ("toggle".equals(action)) { if (current.playing) { pauseAll(); action("pause", current); } else { action("play", current); start(current, position(current)); } }
            else if ("next".equals(action) || "previous".equals(action)) navigate(action);
            else if ("like".equals(action)) toggleLike();
            else if ("stop".equals(action)) { pauseAll(); action("pause", current); stopForeground(true); foreground = false; stopSelf(); }
        });
        return START_NOT_STICKY;
    }
    public void prepare(String id, String uri, String trackId, String title, String artist, org.json.JSONObject headers, PluginCall call) {
        double catalogSeconds = call.getDouble("duration", 0d);
        audio.post(() -> { heard(); Slot target = slot(id); int request = ++target.requests; prepareNow(target, request, uri, trackId, title, artist, catalogSeconds, call.getString("provider", ""), headers, of(call)); });
    }
    private void prepareNow(Slot target, int request, String uri, String trackId, String title, String artist, double catalogSeconds, String provider, org.json.JSONObject headers, Ready call) {
        if (target.requests != request) { call.reject("Audio preparation superseded"); return; }
        // The slot is still fading out after a native hand-off: let the fade finish first.
        long fading = target == fadingFrom ? envelopeStart + envelopeDuration - SystemClock.elapsedRealtime() : 0;
        if (fading > 0) { audio.postDelayed(() -> prepareNow(target, request, uri, trackId, title, artist, catalogSeconds, provider, headers, call), fading + 30); return; }
        {
            String oldCoverUri = target.trackId.equals(trackId) ? target.artworkUri : "";
            Bitmap oldCover = target.trackId.equals(trackId) ? target.artwork : null;
            release(target);
            if (oldCover != null) { target.artwork = oldCover; target.artworkUri = oldCoverUri; }
            target.backendTrack = trackId; target.provider = provider;
            target.catalogDurationMs = Math.max(0L, Math.round(catalogSeconds * 1000));
            boolean requested = target.processingTrack.equals(trackId);
            target.rate = requested ? target.nextRate : 1;
            target.pitch = requested ? target.nextPitch : 1;
            target.boost = requested ? target.nextBoost : 1;
            target.tone = requested ? target.nextTone : null;
            target.title = title; target.artist = artist; target.trackId = trackId; target.pending = call; target.buffering = true; target.bufferingAt = SystemClock.elapsedRealtime(); target.sourceHeaders = headers;
            PlaybackDiagnostics.record("prepare.start", trackId, null, null, null);
            try {
                Uri source = Uri.parse(uri); String scheme = source.getScheme();
                if ("soundsense-cache".equals(scheme)) { String cached = MusicCache.get(this).offlineUri(trackId); if (cached == null) throw new IllegalArgumentException("Offline audio is unavailable"); source = Uri.parse(cached); scheme = source.getScheme(); target.offline = true; }
                target.sourceUri = source.toString(); MusicCache.get(this).protect(trackId, true);
                if (!("content".equals(scheme) || "file".equals(scheme) || "https".equals(scheme))) throw new IllegalArgumentException("Unsupported media scheme");
                if ("https".equals(scheme)) { prepareStream(target, source); return; }
                MediaPlayer player = new MediaPlayer(); target.player = player; player.setAudioAttributes(attributes()); player.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
                player.setOnPreparedListener(ready -> {
                    if (target.player != ready) return; target.ready = true; target.buffering = false; applyProcessing(target); applyLoop(target); volume(target); if (cuts(target).start() > 0) seek(target, 0);
                    if (target.pending != null) { target.pending.resolve(); target.pending = null; } report(target);
                });
                player.setOnSeekCompleteListener(ready -> { if (target.player == ready) { target.buffering = false; open(target); report(target); if (target == current) updatePlaybackState(); } });
                player.setOnErrorListener((failed, what, extra) -> {
                    if (target.player != failed) return true; target.playing = false; target.buffering = false;
                    if (target.pending != null) { target.pending.reject("Audio decoder error " + what + "/" + extra); target.pending = null; }
                    target.failureReason = "decoder"; target.failureMessage = "MediaPlayer:" + what + "/" + extra; target.ready = false; if (inEnvelope(target)) interruptEnvelope(null); if (target == armedTo) disarm("failed"); action("error", target); report(target); return true;
                });
                player.setOnInfoListener((p, what, extra) -> { if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) target.buffering = true; else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) target.buffering = false; return false; });
                player.setOnCompletionListener(complete -> { if (target.player == complete) { if (startOver(target)) return; target.playing = false; target.ended = true; report(target); endedHandOff(target); } });
                player.setDataSource(this, source); player.prepareAsync();
                audio.postDelayed(() -> { if (target.player == player && target.pending != null) { target.pending.reject("Audio preparation timed out"); target.pending = null; release(target); } }, 25000);
            } catch (Exception error) { if (target.pending != null) { target.pending.reject("Unable to open audio", error); target.pending = null; } release(target); }
        }
    }
    /**
     * A larger AudioTrack buffer (~1 s instead of ~250 ms): with the screen off the CPU
     * sleeps longer between wakeups, and time-stretching (speed/pitch presets such as
     * Nightcore) needs more headroom, otherwise playback stutters.
     */
    private androidx.media3.exoplayer.RenderersFactory renderers() {
        return new androidx.media3.exoplayer.DefaultRenderersFactory(this) {
            @Override protected androidx.media3.exoplayer.audio.AudioSink buildAudioSink(android.content.Context context, boolean enableFloatOutput, boolean enableAudioTrackPlaybackParams) {
                return new androidx.media3.exoplayer.audio.DefaultAudioSink.Builder(context).setEnableFloatOutput(enableFloatOutput)
                    // Speed/pitch (Nightcore, Slowed) is applied by the platform AudioTrack inside audioserver, like the
                    // WebView <audio> element Muriel uses, instead of the in-app Sonic processor that starves when the screen is off.
                    .setEnableAudioTrackPlaybackParams(true)
                    .setAudioTrackBufferSizeProvider(new androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider.Builder().setMinPcmBufferDurationUs(750_000).setMaxPcmBufferDurationUs(1_500_000).setPcmBufferMultiplicationFactor(8).build())
                    .build();
            }
        };
    }
    /**
     * Audio is small, so buffer far ahead: with the screen off (and in power saving) Android
     * throttles network access in bursts, and a 50 s buffer ran dry repeatedly. Up to five
     * minutes (capped at 48 MB) are fetched while the radio is awake, so a whole track usually
     * sits in memory after the first minute.
     */
    private androidx.media3.exoplayer.LoadControl loadControl(boolean offline) {
        // A complete copy is on disk already: holding the whole track in memory as well gains nothing.
        if (offline) return new androidx.media3.exoplayer.DefaultLoadControl.Builder().setBufferDurationsMs(30_000, 60_000, 400, 1_000).setBackBuffer(10_000, true).setPrioritizeTimeOverSizeThresholds(true).build();
        return new androidx.media3.exoplayer.DefaultLoadControl.Builder()
            // Start after 0.4 s of audio: a seek into unloaded audio should be heard at once.
            .setBufferDurationsMs(120_000, 300_000, 400, 4_000)
            .setBackBuffer(30_000, true)
            .setTargetBufferBytes(48 * 1024 * 1024)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build();
    }
    private void prepareStream(Slot target, Uri uri) {
        MusicCache.get(this).touch(target.trackId, uri.toString(), target.sourceHeaders, target.provider);
        ExoPlayer stream = new ExoPlayer.Builder(this, renderers()).setLooper(audio.getLooper()).setLoadControl(loadControl(target.offline)).setMediaSourceFactory(new DefaultMediaSourceFactory(MusicCache.get(this).source(target.trackId, target.offline)).setLoadErrorHandlingPolicy(new StreamRetryPolicy())).build();
        target.stream = stream;
        applyProcessing(target); applyLoop(target);
        stream.setAudioAttributes(new androidx.media3.common.AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), false);
        stream.setWakeMode(C.WAKE_MODE_NETWORK);
        stream.addListener(new Player.Listener() {
            @Override public void onAudioSessionIdChanged(int sessionId) { if (target.stream == stream) applyBoost(target, sessionId); }
            @Override public void onPlaybackStateChanged(int state) {
                if (target.stream != stream) return;
                boolean buffering = state == Player.STATE_BUFFERING;
                if (buffering && !target.buffering) { target.bufferingAt = SystemClock.elapsedRealtime(); PlaybackDiagnostics.record("stream.buffering", target.trackId, ((PowerManager)getSystemService(POWER_SERVICE)).isInteractive() ? "screen-on" : "screen-off", null, null); }
                if (!buffering && target.bufferingAt > 0) { PlaybackDiagnostics.record("stream.buffer.ready", target.trackId, Long.toString(SystemClock.elapsedRealtime() - target.bufferingAt) + "ms", null, null); target.bufferingAt = 0; }
                target.buffering = buffering;
                if (state == Player.STATE_READY) { target.ready = true; volume(target); if (target.pending != null) { target.pending.resolve(); target.pending = null; } }
                if (state == Player.STATE_ENDED && startOver(target)) return;
                if (state == Player.STATE_ENDED) { target.ended = true; target.playing = false; if (!target.offline) MusicCache.get(AudioPlaybackService.this).listened(target.trackId, target.sourceUri); }
                report(target);
                if (state == Player.STATE_ENDED) endedHandOff(target);
            }
            @Override public void onIsPlayingChanged(boolean playing) { if (target.stream == stream) { target.playing = playing; report(target); wakePulse(); } }
            @Override public void onPositionDiscontinuity(Player.PositionInfo oldPosition, Player.PositionInfo newPosition, int reason) { if (target.stream == stream) { target.buffering = stream.getPlaybackState() == Player.STATE_BUFFERING; report(target); } }
            @Override public void onPlayerError(PlaybackException error) {
                if (target.stream != stream) return; target.playing = false; target.buffering = false;
                target.failureMessage = error.getErrorCodeName(); target.failureReason = error.errorCode >= 6000 && error.errorCode < 7000 ? "protected" : error.errorCode >= 2000 && error.errorCode < 3000 ? "network" : "decoder";
                Throwable cause = error.getCause(); Integer status = null;
                for (Throwable nested = cause; nested != null; nested = nested.getCause()) if (nested instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) { status = ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)nested).responseCode; break; }
                target.failureStatus = status;
                if (Integer.valueOf(401).equals(status) || Integer.valueOf(403).equals(status)) target.failureReason = "auth";
                else if (Integer.valueOf(451).equals(status)) target.failureReason = "region";
                else if (Integer.valueOf(404).equals(status)) target.failureReason = "unavailable";
                String complete = MusicCache.get(AudioPlaybackService.this).offlineUri(target.trackId);
                if (Integer.valueOf(416).equals(status) && !target.offline && complete != null) {
                    // A CDN range may expire while a completed download is already
                    // available. Resume verified cache bytes without another HTTP request.
                    long resumeAt = stream.getCurrentPosition(); boolean resumePlaying = stream.getPlayWhenReady();
                    target.offline = true; target.buffering = true; target.failureReason = null; target.failureMessage = null; target.failureStatus = null;
                    PlaybackDiagnostics.record("stream.range.retry.cached", target.trackId, null, null, status);
                    stream.setMediaSource(new DefaultMediaSourceFactory(MusicCache.get(AudioPlaybackService.this).source(target.trackId, true)).createMediaSource(MediaItem.fromUri(complete)));
                    stream.seekTo(resumeAt); stream.prepare(); stream.setPlayWhenReady(resumePlaying); report(target); return;
                }
                if (target.offline && StreamRetryPolicy.missing(error)) MusicCache.get(AudioPlaybackService.this).damaged(target.trackId);
                PlaybackDiagnostics.record("stream.failed", target.trackId, error.getErrorCodeName(), target.failureReason, status);
                // A failed player cannot be started: a hand-off must not switch to it.
                target.ready = false; if (inEnvelope(target)) interruptEnvelope(null); if (target == armedTo) disarm("failed");
                if (target.pending != null) { target.pending.reject("Stream error " + error.getErrorCodeName(), status == null ? error.getErrorCodeName() : "HTTP_" + status); target.pending = null; }
                action("error", target); report(target);
            }
        });
        stream.addAnalyticsListener(new AnalyticsListener() {
            @Override public void onAudioUnderrun(AnalyticsListener.EventTime eventTime, int bufferSize, long bufferSizeMs, long elapsedSinceLastFeedMs) {
                if (target.stream == stream) PlaybackDiagnostics.record("stream.audio.underrun", target.trackId, Long.toString(elapsedSinceLastFeedMs) + "ms", ((PowerManager)getSystemService(POWER_SERVICE)).isInteractive() ? "screen-on" : "screen-off", null);
            }
        });
        stream.setMediaItem(MediaItem.fromUri(uri)); if (cuts(target).start() > 0) stream.seekTo((long)(cuts(target).start() * 1000)); stream.prepare();
        audio.postDelayed(() -> { if (target.stream == stream && target.pending != null) { target.pending.reject("Stream preparation timed out"); target.pending = null; release(target); } }, 30000);
    }
    public void command(JSObject options) {
        audio.post(() -> {
            Slot target = slot(options.optString("slot", "a")); String command = options.optString("action");
            heard();
            try {
                if ("ack".equals(command)) ackedDecision = Math.max(ackedDecision, options.optInt("id", 0));
                else if ("queue".equals(command)) setQueue(options);
                else if ("cuts".equals(command)) { String track = options.optString("trackId"); setCuts(track, options.optJSONArray("cuts")); for (Slot slot : new Slot[] { a, b }) if (slot.trackId.equals(track)) applyLoop(slot); if (current.trackId.equals(track)) { updateMetadata(); updateNotification(); } wakePulse(); }
                else if ("start".equals(command)) { if (target == armedTo) disarm("start"); if (inEnvelope(target)) interruptEnvelope(target); start(target, options.optDouble("position", 0)); }
                else if ("arm".equals(command)) arm(target, options);
                else if ("disarm".equals(command)) disarm("js");
                else if ("reporting".equals(command)) { reportEvery = Math.max(100, Math.min(5000, options.optLong("ms", 250))); lastReport = 0; wakePulse(); }
                else if ("select".equals(command)) {
                    org.json.JSONObject metadata = options.optJSONObject("metadata");
                    if (metadata != null) { boolean prepared = target.ready && target.trackId.equals(metadata.optString("trackId")); target.trackId = metadata.optString("trackId"); target.title = metadata.optString("title"); target.artist = metadata.optString("artist"); target.buffering = !prepared; target.failureReason = null; target.failureStatus = null; current = target; applyMetadata(metadata); updateMetadata(); updateNotification(); }
                }
                else if ("failure".equals(command)) { if (inEnvelope(target)) interruptEnvelope(null); target.failureReason = options.optString("reason", "unavailable"); target.failureMessage = options.optString("message", "Playback unavailable"); target.buffering = false; target.playing = false; current = target; updateNotification(); }
                else if ("pause".equals(command)) { if (inEnvelope(target)) interruptEnvelope(null); pause(target); updateNotification(); }
                else if ("stop".equals(command)) { target.requests++; release(target); }
                else if ("seek".equals(command)) { if (inEnvelope(target) || target == current) interruptEnvelope(target); seek(target, options.optDouble("position", 0)); }
                // Repeat-one loops natively: with the screen off the WebView may be frozen when the track ends.
                else if ("loop".equals(command)) { target.loop = options.optBoolean("loop", false); applyLoop(target); }
                else if ("gain".equals(command)) { target.gain = (float)Math.max(0, Math.min(1, options.optDouble("gain", 1))); volume(target); }
                else if ("processing".equals(command)) {
                    org.json.JSONObject value = options.optJSONObject("processing");
                    if (value != null) {
                        target.processingTrack = options.optString("trackId", target.trackId);
                        target.nextRate = (float)Math.max(.25, Math.min(4, value.optDouble("rate", 1)));
                        target.nextPitch = (float)Math.max(.25, Math.min(4, value.optDouble("pitch", 1)));
                        target.nextBoost = (float)Math.max(0, Math.min(2, value.optDouble("volume", 1)));
                        target.nextTone = value.optJSONObject("effects");
                        // Preloading reuses the outgoing slot after the envelope has finished.
                        if (target.backendTrack.equals(target.processingTrack)) {
                            target.rate = target.nextRate; target.pitch = target.nextPitch; target.boost = target.nextBoost; target.tone = target.nextTone;
                            applyProcessing(target); volume(target); wakePulse();
                        }
                    }
                }
                else if ("metadata".equals(command)) applyMetadata(options.optJSONObject("metadata"));
                else if ("fadeOut".equals(command)) { disarm("fadeOut"); envelope(target, null, options.optDouble("seconds", .18)); }
                else if ("crossfade".equals(command)) {
                    disarm("crossfade"); Slot to = slot(options.optString("to"));
                    double seconds = options.optDouble("seconds", 3);
                    envelope(target, to, seconds, options.optDouble("fadeOut", seconds), options.optDouble("fadeIn", seconds));
                    if (!start(to, options.optDouble("position", 0))) interruptEnvelope(target);
                }
                else if ("dispose".equals(command)) { release(a); release(b); stopForeground(true); foreground = false; stopSelf(); }
            } catch (Exception error) { action("error", target); }
        });
    }
    private void applyMetadata(org.json.JSONObject metadata) {
        if (metadata == null) return;
        String id = metadata.optString("trackId"); Slot target = current.trackId.equals(id) ? current : a.trackId.equals(id) ? a : b.trackId.equals(id) ? b : null;
        if (target == null) {
            // Nothing has been loaded since the app was opened: the restored track is offered to the headset and the system player.
            if (id.isEmpty() || !current.trackId.isEmpty() || current.ready || current.stream != null || current.player != null) return;
            target = current; target.title = metadata.optString("title"); target.artist = metadata.optString("artist");
        }
        applyMetadata(target, id, metadata);
    }
    private void applyMetadata(Slot target, String id, org.json.JSONObject metadata) {
        target.liked = SessionControls.liked(likes.getString(id, null), metadata.optBoolean("liked"));
        target.hasPrevious = metadata.optBoolean("previous", target.hasPrevious); target.hasNext = metadata.optBoolean("next", target.hasNext);
        if (metadata.has("duration")) target.catalogDurationMs = Math.round(metadata.optDouble("duration") * 1000);
        if (metadata.has("extraAction")) extraAction = metadata.optString("extraAction", "shuffle");
        org.json.JSONObject translated = metadata.optJSONObject("labels"); if (translated != null) labels = translated;
        String uri = metadata.optString("artwork", "");
        if (!uri.equals(target.artworkUri) || target.artwork == null && uri.isEmpty()) {
            target.artworkUri = uri; int generation = ++target.artworkGeneration;
            artworkIo.execute(() -> {
                try { Bitmap bitmap = MediaArtwork.load(this, uri); audio.post(() -> { if (target.artworkGeneration != generation) return; target.artwork = bitmap; if (current == target) { updateMetadata(); updateNotification(); } }); }
                catch (Exception ignored) { /* The app logo remains visible if a provider has no cover. */ }
            });
        }
        if (current == target) { updateMetadata(); updateNotification(); }
    }
    private double position(Slot target) { try { return target.stream != null ? target.stream.getCurrentPosition() / 1000.0 : target.ready && target.player != null ? target.player.getCurrentPosition() / 1000.0 : 0; } catch (Exception error) { return 0; } }
    private long duration(Slot target) { try { return target.stream != null ? Math.max(0, target.stream.getDuration()) : target.ready && target.player != null ? target.player.getDuration() : 0; } catch (Exception error) { return 0; } }
    private boolean start(Slot target, double position) {
        if (!target.ready || target.player == null && target.stream == null) {
            // The WebView believes this slot is prepared (it failed meanwhile): tell it, so it resolves the track again.
            if (!target.trackId.isEmpty()) { target.failureReason = "network"; target.failureMessage = "slot-not-ready"; target.failureStatus = null; action("error", target); }
            return false;
        }
        int granted = Build.VERSION.SDK_INT >= 26 ? manager.requestAudioFocus(focus) : manager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        if (granted != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { action("pause", target); return false; }
        // Started by hand after an interruption: its end must not start playback once more.
        resumeAfterFocus = false;
        current = target; seek(target, position); volume(target); if (target.stream != null) target.stream.play(); else target.player.start(); target.playing = true; target.ended = false;
        ContextCompat.startForegroundService(this, new Intent(this, AudioPlaybackService.class)); updateMetadata(); report(target); updateNotification();
        recordGain("gain.start", target); wakePulse();
        String id = target.trackId, uri = target.sourceUri;
        if (!target.offline && uri.startsWith("https://")) MusicCache.get(this).stream(id, uri);
        return true;
    }
    /** Seconds the jump over a cut is made ahead of it: the players need a moment to react. */
    private static final double EARLY = .015;
    /** MediaPlayer goes on playing from the old place until a seek is done: it is silent meanwhile. */
    private void close(Slot target) {
        if (target.player == null) return;
        int closing = ++target.closing; target.closed = true; volume(target);
        audio.postDelayed(() -> { if (target.closing == closing) open(target); }, 3000);
    }
    private void open(Slot target) { if (!target.closed) return; target.closing++; target.closed = false; volume(target); }
    /** The players repeat a track from the first second of the file, also when that is cut out: such a track is started over here. */
    private boolean loopsHere(Slot target) { return target.loop && cuts(target).start() > 0; }
    private boolean startOver(Slot target) {
        if (!target.loop) return false;
        seek(target, cuts(target).start());
        if (target.stream != null) target.stream.play(); else if (target.player != null && target.ready) target.player.start();
        target.playing = true; return true;
    }
    /** Leaves a cut the playing track has run into; a cut up to the end finishes the track. */
    private void checkCuts(Slot target) {
        Cuts value = cuts(target);
        if (value.isEmpty() || !target.ready || !target.playing || target.ended || target.buffering) return;
        double position = position(target) + EARLY * target.rate, next = value.land(position);
        // What is left of a cut after an inexact seek is not worth another one.
        if (next - position < .05) return;
        if (next < Cuts.FOREVER) { seek(target, next); return; }
        if (startOver(target)) return;
        pause(target); target.ended = true; report(target); updateNotification(); endedHandOff(target);
    }
    private double cutAhead(Slot target) { return target.playing && !target.buffering ? cuts(target).ahead(position(target)) / Math.max(.25, target.rate) : Double.NaN; }
    private void seek(Slot target, double position) { position = cuts(target).land(position); if (target == current && !target.offline && target.sourceUri.startsWith("https://")) MusicCache.get(this).stream(target.trackId, target.sourceUri); if (target.ready) { long length = duration(target), milliseconds = Math.max(0, length > 0 ? Math.min(length, (long)(position * 1000)) : (long)(position * 1000)); target.buffering = true; if (target.stream != null) { PlaybackDiagnostics.record("seek", target.trackId, (milliseconds / 1000) + "s", null, null); target.stream.seekTo(milliseconds); target.buffering = target.stream.getPlaybackState() == Player.STATE_BUFFERING; } else if (target.player != null) { if (!cuts(target).isEmpty()) close(target); if (Build.VERSION.SDK_INT >= 26) target.player.seekTo(milliseconds, MediaPlayer.SEEK_CLOSEST); else target.player.seekTo((int)milliseconds); } target.ended = false; report(target); lastNotification = 0; wakePulse(); } }
    private void pause(Slot target) {
        // The player is asked directly: a stale flag must not leave audio running after a pause.
        try { if (target.stream != null) target.stream.pause(); else if (target.player != null && target.ready && target.player.isPlaying()) target.player.pause(); } catch (Exception ignored) { /* Released or failed player. */ }
        target.playing = false; report(target);
    }
    private boolean audible(Slot target) {
        try {
            if (target.stream != null) { int state = target.stream.getPlaybackState(); return target.stream.getPlayWhenReady() && state != Player.STATE_IDLE && state != Player.STATE_ENDED; }
            return target.player != null && target.ready && target.player.isPlaying();
        } catch (Exception error) { return false; }
    }
    /** The system controls show what is actually heard, even if an event was missed. */
    private void reconcile() {
        if (fadingFrom != null) return;
        boolean changed = false;
        for (Slot target : new Slot[] { a, b }) {
            if (target.stream != null) continue;
            boolean heard = audible(target);
            if (target.playing != heard) { target.playing = heard; report(target); changed = true; }
        }
        Slot other = current == a ? b : a;
        if (!audible(current) && audible(other)) { PlaybackDiagnostics.record("session.follow", other.trackId, current.trackId, null, null); current = other; updateMetadata(); changed = true; }
        if (changed) updateNotification();
    }
    private void pauseAll() { if (autoStarting) { autoStarting = false; autoRequest++; releaseLock(); } interruptEnvelope(null); pause(a); pause(b); updateNotification(); }
    private boolean inEnvelope(Slot target) { return target == fadingFrom || target == fadingTo; }
    private void envelope(Slot from, Slot to, double seconds) { envelope(from, to, seconds, seconds, seconds); }
    private void envelope(Slot from, Slot to, double seconds, double fadeOut, double fadeIn) {
        float start = from.fade;
        interruptEnvelope(from);
        fadingFrom = from; fadingTo = to; envelopeStartGain = start;
        from.fade = start; volume(from);
        if (to != null) { to.gain = 1; to.fade = 0; volume(to); }
        envelopeStart = SystemClock.elapsedRealtime();
        envelopeDuration = Math.max(1, (long)(seconds * 1000)); envelopeOut = fadeOut; envelopeIn = fadeIn;
        audio.removeCallbacks(pulse); audio.post(pulse);
    }
    private void interruptEnvelope(Slot keepPlaying) {
        Slot from = fadingFrom, to = fadingTo;
        if (from == null) return;
        fadingFrom = null; fadingTo = null;
        if (from != keepPlaying) pause(from);
        from.fade = 1; volume(from);
        if (to != null) { to.fade = 1; volume(to); recordGain("gain.settled", to); }
    }
    private float playerGain(Slot target) { return target.closed ? 0 : target.gain * target.fade * duck * Math.min(1, target.boost); }
    private void volume(Slot target) {
        float gain = playerGain(target);
        if (target.stream != null) target.stream.setVolume(gain);
        else if (target.player != null && target.ready) target.player.setVolume(gain, gain);
    }
    private void gainDetails(Slot target, JSObject data) {
        data.put("slot", target.id); data.put("gain", target.gain); data.put("envelope", target.fade); data.put("duck", duck);
        data.put("boost", target.boost); data.put("playerGain", playerGain(target)); data.put("enhancerGain", target.appliedBoost);
        data.put("effectiveGain", playerGain(target) * target.appliedBoost);
    }
    private void recordGain(String event, Slot target) {
        if (!DebugSettings.tools) return;
        JSObject data = new JSObject(); gainDetails(target, data);
        PlaybackDiagnostics.record(event, target.backendTrack, data);
    }
    private void applyLoop(Slot target) {
        try {
            if (target.stream != null) target.stream.setRepeatMode(target.loop && !loopsHere(target) ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF);
            else if (target.player != null && target.ready) target.player.setLooping(target.loop && !loopsHere(target));
        } catch (RuntimeException ignored) { /* A released player cannot loop. */ }
    }
    private void applyProcessing(Slot target) {
        try {
            if (target.stream != null) { target.stream.setPlaybackParameters(new androidx.media3.common.PlaybackParameters(target.rate, target.pitch)); applyBoost(target, target.stream.getAudioSessionId()); }
            else if (target.player != null && target.ready) { boolean playing = target.playing; target.player.setPlaybackParams(new android.media.PlaybackParams().allowDefaults().setSpeed(target.rate).setPitch(target.pitch)); if (!playing) target.player.pause(); applyBoost(target, target.player.getAudioSessionId()); }
            PlaybackDiagnostics.record("processing.applied", target.trackId, "rate=" + target.rate + ",pitch=" + target.pitch + ",gain=" + target.boost, null, null);
        } catch (RuntimeException error) { PlaybackDiagnostics.record("processing.failed", target.trackId, error.getClass().getSimpleName(), "unsupported", null); }
    }
    private void applyBoost(Slot target, int sessionId) {
        target.effects.apply(sessionId, target.tone, target.player, target.stream, target.trackId);
        try {
            if (target.boostSession != sessionId) {
                if (target.loudness != null) { target.loudness.release(); target.loudness = null; }
                target.boostSession = sessionId; target.appliedBoost = 1;
            }
            if (sessionId <= 0 || target.boost <= 1) {
                if (target.loudness != null) target.loudness.setEnabled(false);
                target.appliedBoost = 1; return;
            }
            if (target.loudness == null) target.loudness = new android.media.audiofx.LoudnessEnhancer(sessionId);
            int millibels = Math.round((float)(2000 * Math.log10(target.boost)));
            target.loudness.setTargetGain(millibels); target.loudness.setEnabled(true);
            target.appliedBoost = target.loudness.getEnabled() ? (float)Math.pow(10, millibels / 2000.0) : 1;
        } catch (RuntimeException error) { PlaybackDiagnostics.record("processing.gain.unsupported", target.trackId, error.getClass().getSimpleName(), "unsupported", null); }
    }
    private void release(Slot target) {
        Slot another = target == a ? b : a;
        if (!another.ready || !another.trackId.equals(target.trackId)) MusicCache.get(this).protect(target.trackId, false);
        if (inEnvelope(target)) interruptEnvelope(null);
        if (target == armedFrom || target == armedTo) disarm("release");
        if (target.pending != null) { target.pending.reject("Audio preparation superseded"); target.pending = null; }
        target.effects.release(); target.tone = null; target.closed = false; target.closing++;
        if (target.player != null) { target.player.release(); target.player = null; }
        if (target.stream != null) { target.stream.release(); target.stream = null; }
        if (target.loudness != null) { target.loudness.release(); target.loudness = null; }
        target.ready = false; target.playing = false; target.ended = false; target.buffering = false; target.gain = 1; target.fade = 1;
        target.backendTrack = ""; target.catalogDurationMs = 0; target.boostSession = 0; target.appliedBoost = 1;
        target.failureReason = null; target.failureMessage = null; target.failureStatus = null; target.bufferingAt = 0;
        target.offline = false; target.sourceUri = ""; target.trackId = "";
        target.artworkGeneration++; target.artwork = null; target.artworkUri = "";
    }
    private void report(Slot target) {
        JSObject value = new JSObject(); value.put("slot", target.id); value.put("position", position(target)); value.put("playing", target.playing); value.put("ended", target.ended); value.put("buffering", target.buffering || !target.ready); value.put("rate", target.rate); value.put("at", System.currentTimeMillis());
        // Context for the beta clock trace: which backend produced the position and the media's own length.
        value.put("duration", duration(target) / 1000.0); value.put("backend", target.stream != null ? "media3" : target.player != null ? "mediaplayer" : ""); value.put("offline", target.offline);
        emit("state", value);
    }
    private final Runnable pulse = new Runnable() {
        @Override public void run() {
            try {
                checkCuts(a); checkCuts(b); checkHandOff();
                if (fadingFrom != null) {
                    double passed = (SystemClock.elapsedRealtime() - envelopeStart) / 1000.0, length = envelopeDuration / 1000.0, fraction = Math.max(0, Math.min(1, (SystemClock.elapsedRealtime() - envelopeStart) / (double)envelopeDuration));
                    fadingFrom.fade = (float)(envelopeStartGain * (fadingTo == null ? 1 - fraction : Crossfade.out(passed, length, envelopeOut))); volume(fadingFrom);
                    if (fadingTo != null) { fadingTo.fade = (float)Crossfade.in(passed, envelopeIn); volume(fadingTo); }
                    if (fraction >= 1) interruptEnvelope(null);
                }
                // Paused/idle slots report on their own transitions; the WebView extrapolates the clock between reports.
                // A frozen WebView would only queue thousands of reports and replay them on wake-up.
                if (!silent && SystemClock.elapsedRealtime() - lastReport >= reportEvery) { if (a.playing || a.buffering) report(a); if (b.playing || b.buffering) report(b); lastReport = SystemClock.elapsedRealtime(); }
                if (SystemClock.elapsedRealtime() - lastNotification >= 1000 && foreground) { reconcile(); updatePlaybackState(); lastNotification = SystemClock.elapsedRealtime(); }
            } catch (Exception ignored) { /* A released slot cannot kill the audio looper. */ }
            double remaining = armedFrom != null && armedFrom.playing && armAt >= 0 ? (armAt - position(armedFrom)) / Math.max(.25, armedFrom.rate) : Double.NaN;
            long delay = PulseSchedule.delay(fadingFrom != null, a.playing || b.playing, reportEvery, remaining);
            for (Slot target : new Slot[] { a, b }) delay = Math.min(delay, PulseSchedule.delay(fadingFrom != null, a.playing || b.playing, reportEvery, cutAhead(target)));
            audio.removeCallbacks(this); audio.postDelayed(this, delay);
        }
    };
    /** Something the pulse waits for has changed: it may be asleep for a second or more. */
    private void wakePulse() { audio.removeCallbacks(pulse); audio.post(pulse); }
    private void arm(Slot from, JSObject options) {
        Slot to = slot(options.optString("to"));
        if (to == from) return;
        armedFrom = from; armedTo = to; armedTrack = options.optString("trackId", to.trackId);
        armAt = options.optDouble("at", -1); armUntil = options.has("until") ? options.optDouble("until") : Double.MAX_VALUE;
        armDuration = Math.max(0, options.optDouble("duration", 0)); armPosition = Math.max(0, options.optDouble("position", 0));
        armFadeOut = options.optDouble("fadeOut", armDuration); armFadeIn = options.optDouble("fadeIn", armDuration);
        applyMetadata(options.optJSONObject("metadata"));
        PlaybackDiagnostics.record("handoff.arm", armedTrack, "at=" + Math.round(armAt * 1000) + "ms,dur=" + Math.round(armDuration * 1000) + "ms", to.ready ? "ready" : "preparing", null);
        wakePulse();
    }
    private void disarm(String reason) {
        if (armedFrom == null) return;
        PlaybackDiagnostics.record("handoff.disarm", armedTrack, reason, null, null);
        armedFrom = null; armedTo = null; armedTrack = ""; armAt = -1; armUntil = Double.MAX_VALUE; armDuration = 0; armPosition = 0;
    }
    private boolean handOffReady() { return armedFrom != null && armedTo != null && current == armedFrom && armedTo.ready && !armedTo.playing && armedTo.trackId.equals(armedTrack) && fadingFrom == null; }
    private void checkHandOff() {
        if (armAt < 0 || !handOffReady() || !armedFrom.playing || armedFrom.buffering) return;
        double position = position(armedFrom);
        if (position >= armAt && position < armUntil) handOff(Math.max(.05, Math.min(armDuration, armUntil - position)) / Math.max(.25, armedFrom.rate), false);
    }
    private void endedHandOff(Slot target) {
        if (target == armedFrom && handOffReady()) { handOff(0, false); return; }
        // Nothing to switch to: the WebView decides now, by event (its timers are throttled in the background).
        // If it does not answer (frozen), the service goes on through its own copy of the queue.
        if (target == current && !target.loop && fadingTo != target) decide("ended", target);
    }
    /** Notification, lock screen and headset "next": switch natively when the next track is ready. */
    private void navigate(String direction) {
        if (!controls.accepts(direction, SystemClock.elapsedRealtime())) return;
        if (silent && loadingQueueIndex >= 0) {
            int destination = loadingQueueIndex + ("next".equals(direction) ? 1 : -1);
            if (destination >= 0 && destination < queueItems.length()) {
                if (destination == queueCursor) { autoRequest++; loadingQueueIndex = -1; releaseLock(); }
                else follow(destination, true, true, 0);
            }
            return;
        }
        if ("next".equals(direction)) skipNext();
        else if (SessionControls.restart(cuts(current).shown(position(current)), current.hasPrevious)) systemSeek(0);
        else decide("previous", current);
    }
    /** Seconds on the system clock, which does not count the cut parts. */
    private void systemSeek(double seconds) {
        if (!current.ready) return;
        double target = cuts(current).land(cuts(current).original(Math.max(0, seconds)));
        long length = duration(current);
        if (length > 0) target = Math.min(target, length / 1000.0);
        interruptEnvelope(current); seek(current, target); updateNotification();
        JSObject event = new JSObject(); event.put("type","seek"); event.put("slot",current.id);
        event.put("position",target); event.put("trackId",current.trackId); event.put("at",System.currentTimeMillis());
        emit("action", event);
    }
    private void toggleLike() {
        if (current.trackId.isEmpty()) return;
        boolean next = !current.liked;
        if (!likes.edit().putString(current.trackId, SessionControls.pending(next)).commit()) return;
        current.liked = next;
        updateNotification();
        emit("likesChanged", new JSObject());
    }
    public void pendingLikes(PluginCall call) { audio.post(() -> {
        JSObject values = new JSObject();
        for (java.util.Map.Entry<String,?> entry : likes.getAll().entrySet()) values.put(entry.getKey(), entry.getValue());
        call.resolve(values);
    }); }
    public void acknowledgeLikes(PluginCall call) { audio.post(() -> {
        android.content.SharedPreferences.Editor edit = likes.edit();
        JSObject values = call.getData();
        values.keys().forEachRemaining(id -> {
            if (SessionControls.acknowledged(likes.getString(id, null), values.optString(id))) edit.remove(id);
        });
        if (edit.commit()) call.resolve(); else call.reject("Cannot acknowledge pending likes");
    }); }
    private void skipNext() { if (handOffReady()) handOff(.3, true); else decide("next", current); }
    private void handOff(double seconds, boolean manual) {
        Slot from = armedFrom, to = armedTo; double position = manual ? 0 : armPosition; String track = armedTrack;
        armedFrom = null; armedTo = null; armedTrack = ""; armAt = -1; armUntil = Double.MAX_VALUE;
        to.gain = 1; to.fade = 1;
        if (seconds <= .01) {
            if (!start(to, position)) return;
            pause(from);
        } else {
            double rate = Math.max(.25, from.rate);
            if (manual) envelope(from, null, seconds);
            else envelope(from, to, seconds, Math.min(seconds, armFadeOut / rate), Math.min(seconds, armFadeIn / rate));
            if (!start(to, position)) { interruptEnvelope(from); return; }
        }
        boolean screen = ((PowerManager)getSystemService(POWER_SERVICE)).isInteractive();
        PlaybackDiagnostics.record("handoff.done", track, manual ? "manual" : seconds > 0 ? "crossfade" : "end", screen ? "screen-on" : "screen-off", null);
        moveCursor(track); advanced(from, to, track, position, seconds, manual);
    }
    /** The service switched tracks by itself. The WebView must prepare the next one, or the service does. */
    private void advanced(Slot from, Slot to, String track, double position, double seconds, boolean manual) {
        JSObject value = new JSObject(); value.put("type", "advanced"); value.put("slot", from.id); value.put("to", to.id); value.put("trackId", track);
        value.put("position", position); value.put("seconds", seconds); value.put("manual", manual); value.put("at", System.currentTimeMillis());
        int id = ++decisionSeq; value.put("id", id);
        emit("action", value); awaitDecision(id, "advanced");
    }
    /*
     * Autonomous queue. Android freezes the WebView of a backgrounded app for minutes or hours
     * (observed with the screen on as well, more often in battery saver). Every native switch is
     * a "decision" event: a live WebView acknowledges it at once and keeps control. Without an
     * acknowledgement the service continues through the queue copy the WebView keeps sending:
     * complete cached file first, then a still valid resolved link, then its own SoundCloud
     * lookup or a local file. When the WebView wakes up it re-reads the state (snapshot()).
     */
    private static final long DECISION_MS = 2500;
    private org.json.JSONArray queueItems = new org.json.JSONArray();
    private int queueCursor = -1, decisionSeq = 0, ackedDecision = 0, autoRequest = 0;
    private double queueCrossfade = 0; private boolean queueAuto = false, silent = false; private String scClient = "";
    private final ExecutorService resolver = Executors.newSingleThreadExecutor();
    private PowerManager.WakeLock autoLock;
    /** Another start is on its way (a pause calls it off), and how many times in a row nothing could be loaded. */
    private boolean autoStarting = false; private int autoRetries = 0;
    private void heard() { loadingQueueIndex = -1; if (silent) { autoRequest++; releaseLock(); silent = false; lastReport = 0; PlaybackDiagnostics.record("auto.webview", current.trackId, "awake", null, null); } }
    private void setQueue(JSObject options) {
        org.json.JSONArray items = options.optJSONArray("items"); queueItems = items == null ? new org.json.JSONArray() : items;
        for (int index = 0; index < queueItems.length(); index++) { org.json.JSONObject item = queueItems.optJSONObject(index); if (item != null) setCuts(item.optString("trackId"), item.optJSONArray("cuts")); }
        queueCrossfade = Math.max(0, Math.min(12, options.optDouble("crossfade", 0))); queueAuto = options.optBoolean("auto", false);
        String client = options.optString("client", ""); if (client.matches("[A-Za-z0-9]{32}")) scClient = client;
        int cursor = options.optInt("cursor", 0);
        queueCursor = current.trackId.equals(itemId(cursor)) ? cursor : -1; if (queueCursor < 0) for (int index = 0; index < queueItems.length(); index++) if (current.trackId.equals(itemId(index))) { queueCursor = index; break; }
        autoRequest++;
    }
    private String itemId(int index) { org.json.JSONObject item = queueItems.optJSONObject(index); return item == null ? "" : item.optString("trackId", ""); }
    private void moveCursor(String trackId) {
        for (int index = Math.max(0, queueCursor + 1); index < queueItems.length(); index++) if (trackId.equals(itemId(index))) { queueCursor = index; return; }
        for (int index = 0; index < queueItems.length(); index++) if (trackId.equals(itemId(index))) { queueCursor = index; return; }
        queueCursor = -1;
    }
    /** Like action(), but the WebView has to acknowledge it, otherwise the service acts by itself. */
    private void decide(String type, Slot slot) {
        JSObject value = new JSObject(); value.put("type", type); value.put("slot", slot.id); value.put("trackId", slot.trackId); value.put("at", System.currentTimeMillis());
        int id = ++decisionSeq; value.put("id", id);
        PlaybackDiagnostics.record("control." + type, slot.trackId, null, null, null);
        emit("action", value); awaitDecision(id, type);
    }
    private void awaitDecision(int id, String type) {
        audio.postDelayed(() -> { if (ackedDecision >= id || id != decisionSeq) return; takeOver(type); }, DECISION_MS);
    }
    private void takeOver(String type) {
        silent = true; autoRetries = 0;
        PlaybackDiagnostics.record("auto.takeover", current.trackId, type, queueAuto ? "queue=" + queueItems.length() + ",at=" + queueCursor : "off", null);
        if ("previous".equals(type)) {
            if (queueCursor > 0) follow(queueCursor - 1, true, true, 0);
            else systemSeek(0);
            return;
        }
        if (queueCursor < 0 || !queueAuto && !"next".equals(type)) return;
        if ("advanced".equals(type)) { if (current.playing && armedFrom == null) follow(queueCursor + 1, false, false, 0); }
        else if ("ended".equals(type)) { if (!current.playing) follow(queueCursor + 1, true, false, 0); }
        else if ("next".equals(type)) { if (handOffReady()) handOff(.3, true); else follow(queueCursor + 1, true, true, 0); }
    }
    /** Prepare queue item `index` into the free slot; start it now or arm it as the next track. */
    private void follow(int index, boolean startNow, boolean manual, int failures) {
        autoStarting = false;
        if (index >= 0 && failures >= 3 || index >= queueItems.length() && failures > 0) { retryLater(startNow, manual); return; }
        if (index < 0 || index >= queueItems.length()) { loadingQueueIndex = -1; PlaybackDiagnostics.record("auto.end", current.trackId, null, null, null); releaseLock(); return; }
        autoStarting = startNow;
        if (manual) loadingQueueIndex = index;
        org.json.JSONObject item = queueItems.optJSONObject(index); if (item == null) { follow(index + 1, startNow, manual, failures + 1); return; }
        Slot target = current == a ? b : a; int request = ++autoRequest; String trackId = item.optString("trackId", "");
        if (autoLock == null) { autoLock = ((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SoundSense:queue"); autoLock.setReferenceCounted(false); }
        // With the current track finished nothing holds the CPU awake while the next link is looked up.
        autoLock.acquire(60_000);
        PlaybackDiagnostics.record("auto.prepare", trackId, startNow ? "start" : "arm", null, null);
        String client = scClient;
        resolver.execute(() -> {
            String[] stream; Exception failure = null;
            try { stream = source(item, client); } catch (Exception error) { stream = null; failure = error; }
            String[] found = stream; Exception problem = failure;
            audio.post(() -> {
                // The WebView came back (or changed the queue) meanwhile: it owns the next step again.
                if (request != autoRequest) return;
                if (!silent) { releaseLock(); return; }
                if (found == null) { PlaybackDiagnostics.record("auto.unavailable", trackId, problem == null ? "no-source" : problem.getClass().getSimpleName(), null, null); follow(index + 1, startNow, manual, problem == null ? failures : failures + 1); return; }
                target.processingTrack = trackId; target.nextTone = item.optJSONObject("effects");
                target.nextRate = (float)Math.max(.25, Math.min(4, item.optDouble("rate", 1))); target.nextPitch = (float)Math.max(.25, Math.min(4, item.optDouble("pitch", 1))); target.nextBoost = (float)Math.max(0, Math.min(2, item.optDouble("volume", 1)));
                org.json.JSONObject headers; try { headers = found[1] == null ? new org.json.JSONObject() : new org.json.JSONObject(found[1]); } catch (Exception error) { headers = new org.json.JSONObject(); }
                int slotRequest = ++target.requests;
                prepareNow(target, slotRequest, found[0], trackId, item.optString("title", ""), item.optString("artist", ""), item.optDouble("duration", 0), found[2], headers, new Ready() {
                    @Override public void resolve() {
                        if (request == autoRequest && silent) ready(target, index, item, startNow, manual);
                    }
                    @Override public void reject(String message) { failed(); }
                    @Override public void reject(String message, String code) { failed(); }
                    @Override public void reject(String message, Exception error) { failed(); }
                    private void failed() {
                        if (request != autoRequest || !silent) return;
                        PlaybackDiagnostics.record("auto.unavailable", trackId, "prepare", null, null);
                        follow(index + 1, startNow, manual, failures + 1);
                    }
                });
            });
        });
    }
    /** The network was away for all of them: the same tracks are tried again, less and less often. */
    private void retryLater(boolean startNow, boolean manual) {
        loadingQueueIndex = -1;
        if (autoRetries >= 10) { PlaybackDiagnostics.record("auto.failed", current.trackId, null, null, null); releaseLock(); return; }
        long delay = Math.min(120_000, 10_000L << Math.min(4, autoRetries++)); int request = autoRequest; autoStarting = startNow;
        PlaybackDiagnostics.record("auto.retry", current.trackId, delay + "ms", null, null);
        if (autoLock != null) autoLock.acquire(delay + 5_000);
        audio.postDelayed(() -> { if (request == autoRequest && silent) follow(queueCursor + 1, startNow, manual, 0); }, delay);
    }
    private void ready(Slot target, int index, org.json.JSONObject item, boolean startNow, boolean manual) {
        org.json.JSONObject metadata = new org.json.JSONObject();
        try { metadata.put("trackId", item.optString("trackId")).put("title", item.optString("title")).put("artist", item.optString("artist")).put("artwork", item.optString("artwork")).put("liked", item.optBoolean("liked")).put("previous", index > 0).put("next", index + 1 < queueItems.length()); } catch (Exception ignored) {}
        loadingQueueIndex = -1; autoStarting = false; autoRetries = 0;
        Slot from = current;
        if (startNow) {
            double seconds = manual && from.playing ? .3 : 0;
            if (seconds > 0) envelope(from, null, seconds);
            if (manual && !from.playing) { current = target; target.playing = false; report(target); }
            else if (!start(target, 0)) { interruptEnvelope(from); releaseLock(); return; }
            if (seconds <= 0 && from != target) pause(from);
            queueCursor = index; applyMetadata(metadata); releaseLock();
            PlaybackDiagnostics.record("handoff.done", target.trackId, manual ? "manual" : "end", "auto", null);
            advanced(from, target, target.trackId, 0, seconds, manual);
            return;
        }
        // Armed like a WebView plan (the waves measured on this device, if any), or gapless at the end.
        double whole = duration(from) / 1000.0, length = cuts(from).end(whole), start = cuts(target).start(), nextLength = item.optDouble("duration", 0), fade = queueCrossfade * Math.max(.25, from.rate);
        JSObject plan = new JSObject(); plan.put("to", target.id); plan.put("trackId", target.trackId);
        Crossfade overlap = length > fade ? Crossfade.plan(Cuts.part(wave(queueItems.optJSONObject(queueCursor), from.trackId), 0, length, whole), length, Cuts.part(wave(item, target.trackId), start, nextLength, nextLength), Math.max(0, nextLength - start), fade) : null;
        plan.put("at", overlap == null ? -1 : overlap.at); plan.put("until", overlap != null ? overlap.at + overlap.duration : length > 0 ? length : Double.MAX_VALUE);
        if (overlap != null) { plan.put("duration", overlap.duration); plan.put("position", start + overlap.position); plan.put("fadeOut", overlap.fadeOut); plan.put("fadeIn", overlap.fadeIn); }
        plan.put("metadata", metadata);
        arm(from, plan); releaseLock();
    }
    private double[] wave(org.json.JSONObject item, String trackId) {
        String key = "stream:" + trackId; org.json.JSONArray sources = item == null ? null : item.optJSONArray("sources");
        for (int index = 0; sources != null && index < sources.length(); index++) { org.json.JSONObject source = sources.optJSONObject(index); if (source != null && "local".equals(source.optString("kind"))) { key = source.optString("id"); break; } }
        return new WaveformCache(this).levels(key);
    }
    private void releaseLock() { if (autoLock != null && autoLock.isHeld()) autoLock.release(); }
    /** {uri, headers JSON, provider} for a queue item, or null when the service cannot play it by itself. Runs off the audio thread. */
    private String[] source(org.json.JSONObject item, String client) throws Exception {
        String trackId = item.optString("trackId", "");
        if (MusicCache.get(this).offlineUri(trackId) != null) return new String[] { "soundsense-cache://" + trackId, null, "" };
        org.json.JSONObject stream = item.optJSONObject("stream");
        if (stream != null && stream.optString("uri").startsWith("https://") && stream.optLong("until", 0) > System.currentTimeMillis() + 30_000) { org.json.JSONObject headers = stream.optJSONObject("headers"); return new String[] { stream.optString("uri"), headers == null ? null : headers.toString(), stream.optString("provider") }; }
        org.json.JSONArray sources = item.optJSONArray("sources");
        Exception last = null;
        for (int index = 0; sources != null && index < sources.length(); index++) {
            org.json.JSONObject source = sources.optJSONObject(index); if (source == null) continue;
            String kind = source.optString("kind"), id = source.optString("id");
            if ("local".equals(kind) && (id.startsWith("content://") || id.startsWith("file://"))) return new String[] { id, null, "local" };
            if ("sc".equals(kind) && !client.isEmpty()) { try { return new String[] { SoundCloudStreams.resolve(id, client), null, "sc" }; } catch (Exception error) { last = error; } }
        }
        if (last != null) throw last;
        return null;
    }
    /** What the service is playing now, for a WebView that was frozen and missed events. */
    public void snapshot(PluginCall call) { audio.post(() -> {
        heard();
        JSObject value = new JSObject(); value.put("current", current.id); value.put("armed", armedTrack);
        JSObject slots = new JSObject();
        for (Slot target : new Slot[] {a, b}) { JSObject item = new JSObject(); item.put("trackId", target.trackId); item.put("ready", target.ready); item.put("playing", target.playing); item.put("ended", target.ended); item.put("buffering", target.buffering || !target.ready); item.put("position", position(target)); item.put("rate", target.rate); slots.put(target.id, item); }
        value.put("slots", slots); call.resolve(value);
    }); }
    private void updateMetadata() {
        MediaMetadata.Builder metadata = new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, current.title).putString(MediaMetadata.METADATA_KEY_ARTIST, current.artist);
        if (current.artwork != null) lastCover = current.artwork;
        Bitmap artwork = lastCover == null ? logo : lastCover;
        if (artwork != null) metadata.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork).putBitmap(MediaMetadata.METADATA_KEY_ART, artwork);
        // Some streams do not expose a timeline. Android only offers seeking when media metadata has a duration.
        if (!current.trackId.isEmpty()) {
            long length = current.ready && current.trackId.equals(current.backendTrack) ? duration(current) : 0;
            if (length <= 0) length = current.catalogDurationMs;
            length = Math.round(cuts(current).shown(length / 1000.0) * 1000);
            if (length > 0) metadata.putLong(MediaMetadata.METADATA_KEY_DURATION, length);
        }
        session.setMetadata(metadata.build());
    }
    private void updatePlaybackState() {
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_STOP;
        if (current.hasNext) actions |= PlaybackState.ACTION_SKIP_TO_NEXT;
        if (!current.trackId.isEmpty()) actions |= PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        int state = current.failureReason != null ? PlaybackState.STATE_ERROR : current.buffering ? PlaybackState.STATE_BUFFERING : current.playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        long position = (long)(cuts(current).shown(position(current)) * 1000), now = SystemClock.elapsedRealtime(); float speed = current.playing && !current.buffering ? current.rate : 0;
        if (!controls.stateChanged(state + "|" + actions + "|" + current.trackId + "|" + current.liked + "|" + extraAction + "|" + current.failureMessage + "|" + System.identityHashCode(labels), position, speed, now)) return;
        PlaybackState.Builder status = new PlaybackState.Builder().setActions(actions).setState(state, position, speed, now);
        if (current.failureReason != null) status.setErrorMessage(current.failureMessage);
        status.addCustomAction(new PlaybackState.CustomAction.Builder("soundsense.like", labels.optString(current.liked ? "unlike" : "like", current.liked ? "Unlike" : "Like"), current.liked ? R.drawable.ic_media_liked : R.drawable.ic_media_like).build());
        int icon = "repeat".equals(extraAction) ? R.drawable.ic_media_repeat : "forward".equals(extraAction) ? android.R.drawable.ic_media_ff : "rewind".equals(extraAction) ? android.R.drawable.ic_media_rew : R.drawable.ic_media_shuffle;
        status.addCustomAction(new PlaybackState.CustomAction.Builder("soundsense." + extraAction, labels.optString("extra", extraAction), icon).build());
        session.setPlaybackState(status.build());
    }
    private PendingIntent control(String action, int request) { return PendingIntent.getService(this, request, new Intent(this, AudioPlaybackService.class).setAction(action), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }
    private Notification notification() {
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        Intent launch = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return builder.setContentTitle(current.title.isEmpty() ? "SoundSense" : current.title).setContentText(current.artist).setSmallIcon(R.drawable.ic_playback)
            .setLargeIcon(current.artwork == null ? (lastCover == null ? logo : lastCover) : current.artwork)
            .setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setOngoing(current.playing)
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, labels.optString("previous", "Previous"), control("previous", 1)).build())
            .addAction(new Notification.Action.Builder(current.playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, labels.optString(current.playing ? "pause" : "play", current.playing ? "Pause" : "Play"), control("toggle", 2)).build())
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, labels.optString("next", "Next"), control("next", 3)).build())
            .addAction(new Notification.Action.Builder(current.liked ? R.drawable.ic_media_liked : R.drawable.ic_media_like, labels.optString(current.liked ? "unlike" : "like", "Like"), control("like", 4)).build())
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2)).build();
    }
    // MediaSession notifications are exempt from the Android 13 runtime permission.
    @SuppressLint({"NotificationPermission", "MissingPermission"})
    private void updateNotification() { updatePlaybackState(); if (foreground) getSystemService(NotificationManager.class).notify(NOTIFICATION, notification()); }
    @Override public void onDestroy() {
        listener = null; unregisterReceiver(noisy); session.release(); artworkIo.shutdownNow(); resolver.shutdownNow(); releaseLock();
        audio.post(() -> { audio.removeCallbacksAndMessages(null); release(a); release(b); if (Build.VERSION.SDK_INT >= 26) manager.abandonAudioFocusRequest(focus); else manager.abandonAudioFocus(focusListener); thread.quitSafely(); }); super.onDestroy();
    }
}
