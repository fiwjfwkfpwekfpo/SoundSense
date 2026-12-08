package app.soundsense.debug;

import android.content.Context;
import android.content.SharedPreferences;

/** Device-local debugging preferences, read before the WebView starts. */
public final class DebugSettings {
    private static final String PREFERENCES = "soundsense_debug";
    private static final String TOOLS = "tools", WEB_VIEW = "webView";
    private static final String LEGACY_PREFERENCES = "soundsense_channel", LEGACY_CHANNEL = "channel";
    public static volatile boolean tools;
    public static volatile boolean webView;

    public static synchronized void init(Context context) {
        SharedPreferences prefs = preferences(context, PREFERENCES);
        tools = prefs.getBoolean(TOOLS, false);
        webView = prefs.getBoolean(WEB_VIEW, false);
    }

    public static synchronized void set(Context context, boolean enableTools, boolean enableWebView, boolean discardLegacy) {
        if (tools != enableTools || webView != enableWebView) {
            preferences(context, PREFERENCES).edit().putBoolean(TOOLS, enableTools).putBoolean(WEB_VIEW, enableWebView).apply();
            tools = enableTools;
            webView = enableWebView;
        }
        if (discardLegacy) {
            SharedPreferences legacy = preferences(context, LEGACY_PREFERENCES);
            if (legacy.contains(LEGACY_CHANNEL)) legacy.edit().remove(LEGACY_CHANNEL).apply();
        }
    }

    public static String legacyChannel(Context context) {
        return preferences(context, LEGACY_PREFERENCES).getString(LEGACY_CHANNEL, null);
    }

    private static SharedPreferences preferences(Context context, String name) {
        return context.getApplicationContext().getSharedPreferences(name, Context.MODE_PRIVATE);
    }
}
