package app.soundsense.playback;

import app.soundsense.cache.MusicCache;
import androidx.media3.common.C;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;

/**
 * A flaky network (tunnel, lift, Wi-Fi to mobile hand-over) is retried for about a minute
 * while the buffer keeps playing, instead of three quick attempts. HTTP errors such as 403/404
 * are final at once: those links need a fresh resolve in the app, and retrying them only stalls.
 */
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
final class StreamRetryPolicy extends DefaultLoadErrorHandlingPolicy {
    StreamRetryPolicy() { super(12); }
    @Override public long getRetryDelayMsFor(LoadErrorInfo info) {
        if (finalStatus(info.exception) || missing(info.exception)) return C.TIME_UNSET;
        long base = super.getRetryDelayMsFor(info);
        return base == C.TIME_UNSET ? base : Math.min(8000, 1000L * info.errorCount);
    }
    /** The offline copy has a gap: waiting does not fill it. */
    static boolean missing(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) if (cause instanceof MusicCache.MissingBytes) return true;
        return false;
    }
    /** A client error other than a timeout or rate limit: the same request will not succeed. */
    static boolean finalStatus(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause())
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) { int code = ((HttpDataSource.InvalidResponseCodeException)cause).responseCode; return code >= 400 && code < 500 && code != 408 && code != 429; }
        return false;
    }
}
