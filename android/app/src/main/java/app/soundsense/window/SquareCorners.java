package app.soundsense.window;

import app.soundsense.debug.PlaybackDiagnostics;
import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.PixelCopy;
import android.view.View;
import android.view.WindowManager;

/**
 * Android 17 lets a window draw its own rounded corners while it is animated from and to its
 * icon. The request to square them again can get lost while the activity is stopped, and the
 * whole window stays clipped to a capsule. The radius lives in the window's root, which has no
 * public setter, so the root is replaced; the views and the page inside it stay the same.
 */
public final class SquareCorners {
    private static final int FIRST_CHECK_MS = 700, CONFIRM_MS = 400;
    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean confirming, replacing;

    public SquareCorners(Activity activity) { this.activity = activity; }

    public void start() {
        stop();
        if (Build.VERSION.SDK_INT >= 37) main.postDelayed(this::check, FIRST_CHECK_MS);
    }
    public void stop() { main.removeCallbacksAndMessages(null); confirming = false; }

    /** True while the window is detached only to get a new root: the WebView must survive it. */
    public boolean replacing() { return replacing; }

    private void check() {
        View root = activity.getWindow().getDecorView();
        // Without focus a system gesture may be running, and its corners are intended.
        if (!root.hasWindowFocus() || !root.isAttachedToWindow() || root.getWidth() == 0) return;
        Bitmap corner = Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888);
        try {
            PixelCopy.request(activity.getWindow(), new Rect(0, 0, 4, 4), corner, result -> {
                boolean clipped = result == PixelCopy.SUCCESS && Color.alpha(corner.getPixel(0, 0)) == 0;
                corner.recycle();
                if (!clipped || !root.hasWindowFocus()) return;
                if (confirming) replaceRoot(root);
                else { confirming = true; main.postDelayed(this::check, CONFIRM_MS); }
            }, main);
        } catch (IllegalArgumentException noSurface) { corner.recycle(); }
    }

    private void replaceRoot(View root) {
        View focused = activity.getCurrentFocus();
        WindowManager windows = activity.getWindowManager();
        replacing = true;
        try {
            windows.removeViewImmediate(root);
            windows.addView(root, activity.getWindow().getAttributes());
        } finally { replacing = false; }
        if (focused != null) focused.requestFocus();
        PlaybackDiagnostics.record("window.corners", "", "restored", null, null);
    }
}
