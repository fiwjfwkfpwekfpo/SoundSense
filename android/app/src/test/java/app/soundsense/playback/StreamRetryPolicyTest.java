package app.soundsense.playback;

import static org.junit.Assert.assertEquals;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.source.LoadEventInfo;
import androidx.media3.exoplayer.source.MediaLoadData;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo;
import java.io.IOException;
import java.util.Collections;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
public final class StreamRetryPolicyTest {
    private static final DataSpec SPEC = new DataSpec(Uri.parse("https://cdn.example/a/data001.m4s"));
    private static LoadErrorInfo error(IOException exception, int count) { return new LoadErrorInfo(new LoadEventInfo(1, SPEC, 0), new MediaLoadData(C.DATA_TYPE_MEDIA), exception, count); }
    private static IOException status(int code) { return new HttpDataSource.InvalidResponseCodeException(code, "", null, Collections.emptyMap(), SPEC, new byte[0]); }
    private final StreamRetryPolicy policy = new StreamRetryPolicy();

    @Test public void expiredOrMissingLinksFailAtOnce() {
        for (int code : new int[] {400, 401, 403, 404, 410, 416}) assertEquals("HTTP " + code, C.TIME_UNSET, policy.getRetryDelayMsFor(error(status(code), 1)));
        assertEquals(C.TIME_UNSET, policy.getRetryDelayMsFor(error(new IOException("wrapped", status(403)), 1)));
    }
    @Test public void networkTroubleIsRetriedWithGrowingPauses() {
        assertEquals(1000, policy.getRetryDelayMsFor(error(new IOException("reset"), 1)));
        assertEquals(3000, policy.getRetryDelayMsFor(error(status(503), 3)));
        assertEquals(2000, policy.getRetryDelayMsFor(error(status(408), 2)));
        assertEquals(1000, policy.getRetryDelayMsFor(error(status(429), 1)));
        assertEquals(8000, policy.getRetryDelayMsFor(error(new IOException("timeout"), 11)));
    }
    @Test public void retriesForAboutAMinute() { assertEquals(12, policy.getMinimumLoadableRetryCount(C.DATA_TYPE_MEDIA)); }
}
