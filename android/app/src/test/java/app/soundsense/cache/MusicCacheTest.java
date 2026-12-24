package app.soundsense.cache;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.ContentMetadata;
import androidx.media3.datasource.cache.ContentMetadataMutations;
import androidx.test.core.app.ApplicationProvider;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import javax.net.ssl.HttpsURLConnection;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.tls.HandshakeCertificates;
import okhttp3.tls.HeldCertificate;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/** The playback cache against a CDN that signs and expires its links, like SoundCloud's. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
public final class MusicCacheTest {
    private static final String ID = "sc-1";
    private static final int SEGMENTS = 6, SIZE = 64 * 1024;
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private final FakeCdn cdn = new FakeCdn();
    private MockWebServer server;
    private MusicCache cache;

    @Before public void start() throws Exception {
        HeldCertificate certificate = new HeldCertificate.Builder().addSubjectAlternativeName("localhost").build();
        server = new MockWebServer();
        server.useHttps(new HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory(), false);
        server.setDispatcher(cdn);
        server.start(InetAddress.getByName("localhost"), 0);
        HttpsURLConnection.setDefaultSSLSocketFactory(new HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate()).build().sslSocketFactory());
        HttpsURLConnection.setDefaultHostnameVerifier((host, session) -> "localhost".equals(host));
        cache = new MusicCache(ApplicationProvider.getApplicationContext(), folder.newFolder());
        cache.retryBaseMs = 50;
        cdn.hls("/a/t1", SEGMENTS, SIZE, 1);
    }
    @After public void stop() throws Exception { cache.release(); server.shutdown(); }

    private String url(String path, long expires) { return server.url(path).newBuilder().addQueryParameter("expires", Long.toString(expires)).addQueryParameter("Signature", "s" + expires).addQueryParameter("Key-Pair-Id", "K").build().toString(); }
    private String playlist(long expires) { return url("/a/t1/playlist.m3u8", expires); }
    private String plain(String path) { return ID + "|" + server.url(path); }

    private static byte[] read(DataSource.Factory factory, String uri) throws IOException {
        DataSource source = factory.createDataSource();
        try {
            source.open(new DataSpec(Uri.parse(uri)));
            ByteArrayOutputStream output = new ByteArrayOutputStream(); byte[] buffer = new byte[8192]; int count;
            while ((count = source.read(buffer, 0, buffer.length)) != C.RESULT_END_OF_INPUT) output.write(buffer, 0, count);
            return output.toByteArray();
        } finally { source.close(); }
    }
    /** Reads `count` bytes and stops before the end of input, as a parser that has what it needs does. */
    private static void readPart(DataSource.Factory factory, String uri, int count) throws IOException {
        DataSource source = factory.createDataSource();
        try {
            source.open(new DataSpec(Uri.parse(uri))); byte[] buffer = new byte[8192];
            for (int done = 0; done < count;) { int read = source.read(buffer, 0, Math.min(buffer.length, count - done)); if (read == C.RESULT_END_OF_INPUT) throw new IOException("Ended early"); done += read; }
        } finally { source.close(); }
    }
    /** The addresses a player takes from a playlist: the init segment, then the media segments. */
    private static List<String> parts(DataSource.Factory factory, String playlist) throws IOException {
        List<String> parts = new ArrayList<>();
        for (String raw : new String(read(factory, playlist), StandardCharsets.UTF_8).split("\n")) {
            String line = raw.trim();
            if (line.startsWith("#EXT-X-MAP:URI=\"")) parts.add(URI.create(playlist).resolve(line.substring(16, line.length() - 1)).toString());
            else if (!line.isEmpty() && !line.startsWith("#")) parts.add(URI.create(playlist).resolve(line).toString());
        }
        return parts;
    }
    private void assertWholeTrack(DataSource.Factory factory, String playlist) throws IOException {
        List<String> parts = parts(factory, playlist);
        assertEquals(SEGMENTS + 1, parts.size());
        assertArrayEquals(cdn.files.get("/a/t1/init.mp4"), read(factory, parts.get(0)));
        for (int index = 0; index < SEGMENTS; index++) assertArrayEquals(cdn.files.get(FakeCdn.segment("/a/t1", index)), read(factory, parts.get(index + 1)));
    }
    private static void await(String what, BooleanSupplier condition, long millis) throws InterruptedException {
        long end = System.currentTimeMillis() + millis;
        while (!condition.getAsBoolean()) { if (System.currentTimeMillis() > end) fail("Timed out waiting for " + what); Thread.sleep(20); }
    }

    @Test public void playingTrackIsDownloadedInFullAndPlaysOffline() throws Exception {
        String uri = playlist(1000);
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        assertEquals(uri, cache.offlineUri(ID));
        int requests = cdn.requests.size();
        assertWholeTrack(cache.source(ID, true), uri);
        assertEquals("offline playback must not touch the network", requests, cdn.requests.size());
    }

    /** The reported bug: a new resolve after the links expired read the old playlist back from the cache. */
    @Test public void freshResolveNeverReusesPlaylistWithExpiredLinks() throws Exception {
        String first = playlist(1000);
        cache.touch(ID, first);
        DataSource.Factory online = cache.source(ID, false);
        List<String> parts = parts(online, first);
        read(online, parts.get(0)); read(online, parts.get(1));
        cdn.now = 2000;
        String second = playlist(5000);
        cache.touch(ID, second);
        // A seek into the part that was never cached.
        List<String> fresh = parts(cache.source(ID, false), second);
        assertArrayEquals(cdn.files.get(FakeCdn.segment("/a/t1", 4)), read(cache.source(ID, false), fresh.get(5)));
        cache.stream(ID, second);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        assertEquals(0, cdn.count(FakeCdn.segment("/a/t1", 4), 1000));
        assertEquals("cached segments are reused across resolves", 1, cdn.count(FakeCdn.segment("/a/t1", 0)));
        assertWholeTrack(cache.source(ID, true), cache.offlineUri(ID));
    }

    @Test public void offlinePlaybackFindsPlaylistCachedUnderOlderKey() throws Exception {
        // A download made before playlists were keyed by their exact address.
        String old = playlist(1000);
        DataSource.Factory legacy = new CacheDataSource.Factory().setCache(cache.store())
            .setCacheKeyFactory(spec -> ID + "|" + spec.uri.buildUpon().clearQuery().build())
            .setUpstreamDataSourceFactory(new DefaultHttpDataSource.Factory());
        for (String part : parts(legacy, old)) read(legacy, part);
        int requests = cdn.requests.size();
        assertWholeTrack(cache.source(ID, true), playlist(7000));
        assertEquals(requests, cdn.requests.size());
    }

    /** A file cached in full without its length: the next reader asks for the bytes after its end and gets 416. */
    @Test public void endOfFileWithoutKnownLengthIsNotAnError() throws Exception {
        String uri = playlist(1000), segment = url(FakeCdn.segment("/a/t1", 2), 1000);
        cdn.chunked.add(FakeCdn.segment("/a/t1", 2));
        cache.touch(ID, uri);
        readPart(cache.source(ID, false), segment, SIZE);
        String key = plain(FakeCdn.segment("/a/t1", 2));
        assertEquals(C.LENGTH_UNSET, ContentMetadata.getContentLength(cache.store().getContentMetadata(key)));
        assertArrayEquals(cdn.files.get(FakeCdn.segment("/a/t1", 2)), read(cache.source(ID, false), segment));
        assertEquals(SIZE, ContentMetadata.getContentLength(cache.store().getContentMetadata(key)));
        // The whole-track download goes through the same file.
        cache.stream(ID, uri);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        assertWholeTrack(cache.source(ID, true), uri);
    }

    @Test public void cutConnectionIsAnErrorNotAShorterFile() throws Exception {
        String uri = playlist(1000), path = FakeCdn.segment("/a/t1", 3), segment = url(path, 1000);
        cache.touch(ID, uri);
        cdn.truncated.add(path);
        try { read(cache.source(ID, false), segment); fail("A cut body must fail"); } catch (IOException expected) {}
        long length = ContentMetadata.getContentLength(cache.store().getContentMetadata(plain(path)));
        assertTrue("stored length " + length, length == C.LENGTH_UNSET || length == SIZE);
        assertArrayEquals(cdn.files.get(path), read(cache.source(ID, false), segment));
    }

    @Test public void droppedConnectionIsRetriedUntilTheTrackIsComplete() throws Exception {
        String uri = playlist(1000), path = FakeCdn.segment("/a/t1", 2);
        cdn.failures.put(path, new AtomicInteger(2));
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        assertTrue(cdn.count(path) >= 3);
        assertWholeTrack(cache.source(ID, true), uri);
    }

    @Test public void expiredLinkStopsTheDownloadUntilAFreshResolve() throws Exception {
        cdn.now = 2000;
        String expired = playlist(1000);
        cache.touch(ID, expired); cache.stream(ID, expired);
        await("first request", () -> cdn.count("/a/t1/playlist.m3u8") == 1, 5_000);
        Thread.sleep(400);
        assertEquals("an expired link is not retried", 1, cdn.count("/a/t1/playlist.m3u8"));
        assertNull(cache.offlineUri(ID));
        String fresh = playlist(5000);
        cache.touch(ID, fresh); cache.stream(ID, fresh);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        assertEquals(fresh, cache.offlineUri(ID));
    }

    @Test public void sameLinkIsRetriedAfterTheDownloadGaveUp() throws Exception {
        String uri = playlist(1000);
        cdn.now = 2000;
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("first request", () -> cdn.count("/a/t1/playlist.m3u8") == 1, 5_000);
        Thread.sleep(200);
        cdn.now = 0;
        cache.stream(ID, uri);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
    }

    @Test public void nextTrackDoesNotWaitForThePreviousDownload() throws Exception {
        cdn.hls("/a/t2", SEGMENTS, SIZE, 2);
        cdn.throttled.put("/a/t1", 32L * 1024);
        String slow = playlist(1000), next = url("/a/t2/playlist.m3u8", 1000);
        cache.touch(ID, slow); cache.stream(ID, slow);
        await("slow download started", () -> cdn.count(FakeCdn.segment("/a/t1", 0)) > 0, 5_000);
        cache.touch("sc-2", next); cache.stream("sc-2", next);
        await("next track complete", () -> cache.offlineUri("sc-2") != null, 5_000);
        Thread.sleep(500);
        assertNull("the previous download was cancelled", cache.offlineUri(ID));
    }

    @Test public void rapidSkipsEndWithOnlyTheLastTrackDownloaded() throws Exception {
        for (int index = 0; index < 12; index++) cdn.hls("/s/t" + index, 3, 32 * 1024, 10 + index);
        for (int index = 0; index < 12; index++) { String uri = url("/s/t" + index + "/playlist.m3u8", 1000); cache.touch("sc-s" + index, uri); cache.stream("sc-s" + index, uri); }
        await("last track complete", () -> cache.offlineUri("sc-s11") != null, 10_000);
        Thread.sleep(300);
        int complete = 0; for (int index = 0; index < 11; index++) if (cache.offlineUri("sc-s" + index) != null) complete++;
        assertTrue("skipped tracks completed: " + complete, complete <= 2);
    }

    /** A seek ahead of the download is served at once, and the download does not fetch that part again. */
    @Test public void seekAheadOfTheDownloadIsServedFirst() throws Exception {
        cdn.throttled.put("/a/t1", 64L * 1024);
        String uri = playlist(1000), path = FakeCdn.segment("/a/t1", 5);
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("download started", () -> cdn.count(FakeCdn.segment("/a/t1", 0)) > 0, 5_000);
        long started = System.currentTimeMillis();
        List<String> parts = parts(cache.source(ID, false), uri);
        assertArrayEquals(cdn.files.get(path), read(cache.source(ID, false), parts.get(6)));
        long waited = System.currentTimeMillis() - started;
        assertTrue("seek waited " + waited + " ms", waited < 3_000);
        await("complete download", () -> cache.offlineUri(ID) != null, 20_000);
        assertEquals(1, cdn.count(path));
    }

    @Test public void completeCopyKeepsItsAddressWhenAnotherRenditionIsResolved() throws Exception {
        String uri = playlist(1000);
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        cdn.hls("/b/t1", SEGMENTS, SIZE, 3);
        String other = url("/b/t1/playlist.m3u8", 2000);
        cache.touch(ID, other);
        assertEquals(uri, cache.offlineUri(ID));
        assertEquals(other, cache.streamUri(ID));
        assertWholeTrack(cache.source(ID, true), cache.offlineUri(ID));
    }

    private void dropLengths() { for (String key : cache.store().getKeys()) try { cache.store().applyContentMetadataMutations(key, new ContentMetadataMutations().remove(ContentMetadata.KEY_CONTENT_LENGTH)); } catch (Exception error) { throw new AssertionError(error); } }
    private long unknownLengths() { return cache.store().getKeys().stream().filter(key -> ContentMetadata.getContentLength(cache.store().getContentMetadata(key)) == C.LENGTH_UNSET).count(); }

    @Test public void completeCopyWithoutLengthsPlaysOffline() throws Exception {
        String uri = playlist(1000);
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        dropLengths();
        int requests = cdn.requests.size();
        assertWholeTrack(cache.source(ID, true), uri);
        assertEquals(requests, cdn.requests.size());
        assertEquals("reading restores the lengths", 0, unknownLengths());
    }

    @Test public void copyWithMissingPartIsGivenUpAndStreamedAgain() throws Exception {
        String uri = playlist(1000);
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        cache.store().removeResource(plain(FakeCdn.segment("/a/t1", 3)));
        try { assertWholeTrack(cache.source(ID, true), uri); fail("A missing part must fail"); } catch (MusicCache.MissingBytes expected) {}
        cache.damaged(ID);
        assertNull(cache.offlineUri(ID));
        String fresh = playlist(2000);
        cache.touch(ID, fresh); cache.stream(ID, fresh);
        await("complete download", () -> cache.offlineUri(ID) != null, 10_000);
        assertWholeTrack(cache.source(ID, true), cache.offlineUri(ID));
    }

    @Test public void repairDuringDownloadLeavesNoUnknownLengths() throws Exception {
        cdn.throttled.put("/a/t1", 256L * 1024);
        String uri = playlist(1000);
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("three segments", () -> cdn.count(FakeCdn.segment("/a/t1", 3)) > 0, 10_000);
        cache.repairTruncated(ID);
        await("complete download", () -> cache.offlineUri(ID) != null, 20_000);
        assertEquals(0, unknownLengths());
        assertWholeTrack(cache.source(ID, true), uri);
    }

    @Test public void progressiveFileIsDownloadedInFull() throws Exception {
        cdn.file("/p/t3.m4a", 300 * 1024, 4);
        String uri = url("/p/t3.m4a", 1000);
        cache.touch("ya-3", uri); cache.stream("ya-3", uri);
        await("complete download", () -> cache.offlineUri("ya-3") != null, 10_000);
        int requests = cdn.requests.size();
        assertArrayEquals(cdn.files.get("/p/t3.m4a"), read(cache.source("ya-3", true), uri));
        assertEquals(requests, cdn.requests.size());
    }

    @Test public void automaticCacheOffStillDownloadsButKeepsNoOfflineCopy() throws Exception {
        cache.configure(false, true, 1L << 30);
        String uri = playlist(1000);
        cache.touch(ID, uri); cache.stream(ID, uri);
        await("whole track fetched", () -> cdn.count(FakeCdn.segment("/a/t1", SEGMENTS - 1)) > 0, 10_000);
        Thread.sleep(300);
        assertNull(cache.offlineUri(ID));
        int requests = cdn.requests.size();
        List<String> parts = parts(cache.source(ID, false), uri);
        for (String part : parts.subList(1, parts.size())) read(cache.source(ID, false), part);
        assertEquals("the playlist and segments came from the cache", requests, cdn.requests.size());
    }

    /** Network bytes for one track while `reader` runs beside the full download. */
    private long traffic(String id, String uri, java.util.concurrent.Callable<?> reader) throws Exception {
        cache.touch(id, uri);
        long before = cache.received.get();
        cache.stream(id, uri);
        await("download started", () -> cache.received.get() > before + 32 * 1024, 5_000);
        reader.call();
        await("complete download", () -> cache.offlineUri(id) != null, 30_000);
        return cache.received.get() - before;
    }
    private byte[] wave(String id, String uri, java.util.concurrent.atomic.AtomicBoolean cancelled) throws IOException {
        app.soundsense.playback.CachedMediaSource source = app.soundsense.playback.CachedMediaSource.create(cache.follow(id, cancelled), Uri.parse(uri), cancelled);
        ByteArrayOutputStream output = new ByteArrayOutputStream(); byte[] buffer = new byte[16384]; int count;
        while ((count = source.readAt(output.size(), buffer, 0, buffer.length)) > 0) output.write(buffer, 0, count);
        source.close(); return output.toByteArray();
    }
    private byte[] joined(String directory, int count) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream(); output.write(cdn.files.get(directory + "/init.mp4"));
        for (int index = 0; index < count; index++) output.write(cdn.files.get(FakeCdn.segment(directory, index)));
        return output.toByteArray();
    }

    @Test public void waveformOfSegmentedTrackReusesTheDownload() throws Exception {
        int size = 12 * 256 * 1024;
        cdn.hls("/n/t1", 12, 256 * 1024, 20); cdn.throttled.put("/n/t1", 2L * 1024 * 1024);
        String uri = url("/n/t1/playlist.m3u8", 1000);
        long bytes = traffic("sc-n1", uri, () -> { assertArrayEquals(joined("/n/t1", 12), wave("sc-n1", uri, new java.util.concurrent.atomic.AtomicBoolean())); return null; });
        assertTrue("received " + bytes + " of " + size, bytes < size * 1.05);
    }

    @Test public void waveformOfSingleFileReusesTheDownload() throws Exception {
        int size = 6 * 1024 * 1024;
        cdn.file("/n/t2.mp3", size, 21); cdn.throttled.put("/n", 3L * 1024 * 1024);
        String uri = url("/n/t2.mp3", 1000);
        long bytes = traffic("ya-n2", uri, () -> { assertArrayEquals(cdn.files.get("/n/t2.mp3"), wave("ya-n2", uri, new java.util.concurrent.atomic.AtomicBoolean())); return null; });
        assertTrue("received " + bytes + " of " + size, bytes < size * 1.05);
    }

    @Test public void waveformFetchesByItselfWhenNothingIsDownloading() throws Exception {
        cache.stalledMs = 100;
        cdn.file("/n/t3.mp3", 300 * 1024, 22); cdn.chunked.add("/n/t3.mp3");
        String uri = url("/n/t3.mp3", 1000);
        cache.touch("ya-n3", uri);
        assertArrayEquals(cdn.files.get("/n/t3.mp3"), wave("ya-n3", uri, new java.util.concurrent.atomic.AtomicBoolean()));
    }

    @Test public void cancelledWaveformStopsWaiting() throws Exception {
        cache.stalledMs = 60_000;
        java.util.concurrent.atomic.AtomicBoolean cancelled = new java.util.concurrent.atomic.AtomicBoolean();
        String uri = playlist(1000); cache.touch(ID, uri);
        Thread waiting = new Thread(() -> { try { wave(ID, uri, cancelled); } catch (IOException expected) {} });
        waiting.start(); Thread.sleep(150); assertTrue(waiting.isAlive());
        cancelled.set(true); waiting.join(2_000);
        assertTrue("still waiting", !waiting.isAlive());
        assertEquals(0, cdn.requests.size());
    }

    /** The usual order: the player is already reading when the full download joins. */
    @Test public void downloadThatJoinsPlaybackAddsNoTraffic() throws Exception {
        int size = 3 * 1024 * 1024;
        cdn.file("/n/t4.mp3", size, 23); cdn.throttled.put("/n", 3L * 1024 * 1024);
        String uri = url("/n/t4.mp3", 1000);
        cache.touch("ya-n4", uri);
        Thread player = new Thread(() -> { try { read(cache.source("ya-n4", false), uri); } catch (IOException ignored) {} });
        player.start();
        await("playback started", () -> cache.received.get() > 32 * 1024, 5_000);
        cache.stream("ya-n4", uri);
        await("complete download", () -> cache.offlineUri("ya-n4") != null, 30_000);
        player.join(5_000);
        assertTrue("received " + cache.received.get() + " of " + size, cache.received.get() < size * 1.05);
    }
}
