package app.soundsense.debug;

import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;

/**
 * Finds what freezes the interface: input and WebView frames are delivered by the Android
 * main thread, so a stall there shows up as a long frame without any JavaScript long task.
 * While the app is visible a background thread pings the main thread every 250 ms; when a
 * ping is late by more than 300 ms the main thread's stack is sampled and, once it recovers,
 * recorded in native diagnostics ("main.blocked": duration and the frames it was stuck in).
 */
public final class MainThreadWatchdog {
    private static MainThreadWatchdog active;
    private final HandlerThread thread = new HandlerThread("SoundSenseWatchdog");
    private final Handler watcher;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile long answeredAt;
    private final Runnable answer = () -> answeredAt = SystemClock.uptimeMillis();
    private long sentAt;
    private String sample;
    private volatile boolean running = true;

    public static synchronized void start() {
        if (active == null && DebugSettings.tools) active = new MainThreadWatchdog();
    }

    public static synchronized void stop() {
        if (active == null) return;
        active.running = false;
        active.watcher.removeCallbacksAndMessages(null);
        active.main.removeCallbacks(active.answer);
        active.thread.quitSafely();
        active = null;
    }

    private MainThreadWatchdog() {
        thread.start();
        watcher = new Handler(thread.getLooper());
        watcher.post(this::ping);
    }

    private void ping() {
        if (!running) return;
        sentAt = SystemClock.uptimeMillis(); answeredAt = 0; sample = null;
        main.post(answer);
        watcher.postDelayed(this::check, 50);
    }
    private void check() {
        if (!running) return;
        long now = SystemClock.uptimeMillis(), answered = answeredAt, waited = now - sentAt;
        if (answered == 0) {
            if (waited >= 300 && sample == null) sample = stack();
            watcher.postDelayed(this::check, waited > 2000 ? 250 : 50);
            return;
        }
        long blocked = answered - sentAt;
        if (blocked >= 300) PlaybackDiagnostics.record("main.blocked", "", blocked + "ms", sample == null ? "" : sample, null);
        watcher.postDelayed(this::ping, 250);
    }
    private static String stack() {
        StringBuilder text = new StringBuilder();
        int count = 0;
        for (StackTraceElement frame : Looper.getMainLooper().getThread().getStackTrace()) {
            String name = frame.getClassName();
            if (name.startsWith("android.os.Looper") || name.startsWith("android.os.MessageQueue") || name.startsWith("android.app.ActivityThread") || name.startsWith("java.lang.reflect") || name.startsWith("com.android.internal.os")) continue;
            if (text.length() > 0) text.append(" < ");
            text.append(name.substring(name.lastIndexOf('.') + 1)).append('.').append(frame.getMethodName());
            if (frame.getLineNumber() > 0) text.append(':').append(frame.getLineNumber());
            if (++count >= 12) break;
        }
        return text.toString();
    }
}
