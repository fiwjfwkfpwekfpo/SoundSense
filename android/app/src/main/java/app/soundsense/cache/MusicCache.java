package app.soundsense.cache;

import app.soundsense.debug.PlaybackDiagnostics;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.util.AtomicFile;
import androidx.media3.common.MediaItem;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.common.C;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.TransferListener;
import androidx.media3.datasource.cache.ContentMetadata;
import androidx.media3.datasource.cache.ContentMetadataMutations;
import androidx.media3.datasource.PlaceholderDataSource;
import androidx.media3.datasource.cache.CacheDataSink;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.NoOpCacheEvictor;
import androidx.media3.datasource.cache.SimpleCache;
import androidx.media3.exoplayer.offline.Downloader;
import androidx.media3.exoplayer.hls.offline.HlsDownloader;
import androidx.media3.exoplayer.offline.ProgressiveDownloader;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.Map;
import java.util.HashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One cache for streamed bytes and complete offline files. Only complete records are playable offline. */
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
public final class MusicCache {
    private static MusicCache instance;
    public static synchronized MusicCache get(Context context) { if (instance == null) instance = new MusicCache(context.getApplicationContext(), context.getFilesDir()); return instance; }
    private final Context context;
    private final SimpleCache cache;
    private final AtomicFile index;
    private final JSONObject entries = new JSONObject();
    private final ExecutorService downloads = Executors.newSingleThreadExecutor(r -> new Thread(() -> { android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND); r.run(); }, "SoundSenseDownloads"));
    private final Map<String, Long> queued = new HashMap<>();
    private final Set<String> protectedIds = new HashSet<>();
    /** Liked tracks: evicted only after every unliked one. */
    private Set<String> preferred = new HashSet<>();
    private long generation;
    private final Set<String> removals = new HashSet<>();
    private Downloader running;
    private String runningId = "";
    /** The playing track is fetched in full on its own thread, ahead of the offline queue. */
    private final ExecutorService streams = Executors.newCachedThreadPool(r -> new Thread(r, "SoundSenseStream"));
    /** First pause before a failed stream download is tried again; doubles up to 30 s. */
    long retryBaseMs = 2_000;
    private final Object streamLock = new Object();
    private Downloader streaming;
    private String streamId = "", streamUri = "";
    private long streamGeneration;
    private long limit = 4L * 1024 * 1024 * 1024;
    private boolean automatic = true, wifiOnly = true;
    private volatile Runnable listener;
    /** Media bytes read from the network since start, by playback and downloads together. */
    final java.util.concurrent.atomic.AtomicLong received = new java.util.concurrent.atomic.AtomicLong();
    /** When bytes of a track last came from the network. */
    private final Map<String, Long> arrivals = new java.util.concurrent.ConcurrentHashMap<>();
    /** Without new bytes for this long, a reader that follows the download fetches by itself. */
    long stalledMs = 3_000;
    MusicCache(Context context, File root) {
        this.context = context;
        cache = new SimpleCache(new File(root, "music-cache"), new NoOpCacheEvictor(), new StandaloneDatabaseProvider(context));
        index = new AtomicFile(new File(root, "music-cache-index.json"));
        try { JSONObject saved = new JSONObject(new String(index.readFully(), StandardCharsets.UTF_8)); for (java.util.Iterator<String> it = saved.keys(); it.hasNext();) { String id = it.next(); JSONObject value = saved.getJSONObject(id); if (!"complete".equals(value.optString("state"))) value.put("state", "partial"); entries.put(id, value); } } catch (Exception ignored) { /* First launch or an interrupted atomic write. */ }
        // A killed process may have cached segments before the first index commit.
        for (String key : cache.getKeys()) { String id = key.split("\\|", 2)[0]; if (!entries.has(id)) try { entries.put(id, new JSONObject().put("state", "partial").put("lastUsed", 0)); } catch (Exception ignored) {} }
    }
    public void setListener(Runnable value) { listener = value; }
    private void changed() { Runnable callback = listener; if (callback != null) callback.run(); }
    private synchronized void save() {
        FileOutputStream output = null;
        try { output = index.startWrite(); output.write(entries.toString().getBytes(StandardCharsets.UTF_8)); index.finishWrite(output); }
        catch (Exception error) { if (output != null) index.failWrite(output); }
    }
    public synchronized void configure(boolean auto, boolean wifi, long bytes) { automatic = auto; wifiOnly = wifi; limit = Math.max(128L * 1024 * 1024, bytes); downloads.execute(() -> { trim(); changed(); }); }
    public synchronized void setPreferred(Set<String> ids) { preferred = new HashSet<>(ids); }
    public synchronized void protect(String id, boolean protect) { if (protect) protectedIds.add(id); else { protectedIds.remove(id); if (removals.remove(id)) downloads.execute(() -> { removeNow(id); save(); changed(); }); } }
    /**
     * A complete copy keeps the address it was downloaded from: a later resolve may point to another rendition
     * whose bytes are not here. The newest address is kept beside it for streaming and the waveform.
     */
    public synchronized void touch(String id, String uri) {
        try {
            JSONObject record = entries.optJSONObject(id); if (record == null) record = new JSONObject().put("state", "partial");
            if (!"complete".equals(record.optString("state")) || record.optString("uri", "").isEmpty()) record.put("uri", uri);
            record.put("stream", uri).put("lastUsed", System.currentTimeMillis()); entries.put(id, record);
        }
        catch (Exception ignored) {}
    }
    public synchronized void touch(String id, String uri, JSONObject headers, String provider) {
        touch(id, uri);
        if (provider != null && !provider.isEmpty()) try { entries.getJSONObject(id).put("provider", provider); } catch (org.json.JSONException ignored) {}
        // Only public transport headers are persisted beside cached bytes.
        // OAuth credentials and cookies never enter this cache index.
        JSONObject allowed = new JSONObject();
        for (String key : new String[] {"User-Agent", "Referer", "Origin"}) {
            String value = headers.optString(key, "");
            if (!value.isEmpty() && value.length() <= 1024 && value.indexOf('\r') < 0 && value.indexOf('\n') < 0) try { allowed.put(key, value); } catch (Exception ignored) {}
        }
        try { entries.getJSONObject(id).put("headers", allowed); } catch (Exception ignored) {}
    }
    private static String canonical(Uri uri) {
        Uri.Builder clean = uri.buildUpon().clearQuery().fragment(null);
        for (String name : uri.getQueryParameterNames()) if (!name.matches("(?i)policy|signature|key-pair-id|expires|token|authorization|client_id|track_authorization")) for (String value : uri.getQueryParameters(name)) clean.appendQueryParameter(name, value);
        return clean.build().toString();
    }
    /** Other readers see cached bytes only once their fragment is closed; the 5 MB default is a whole track. */
    private static final long FRAGMENT = 1024 * 1024;
    private static boolean playlist(Uri uri) { String path = uri.getPath(); return path != null && path.toLowerCase(java.util.Locale.ROOT).endsWith(".m3u8"); }
    private boolean cached(String key) { return !cache.getCachedSpans(key).isEmpty(); }
    /*
     * Segment addresses keep their path between resolves, so their bytes are keyed without the signature and
     * reused. A playlist keeps its address too, but lists segment links that expire: it is keyed by its exact
     * address, so a fresh resolve always reads a fresh playlist. Offline, an older copy of the playlist is used.
     */
    private String key(String id, Uri uri, boolean offline) {
        String plain = id + "|" + canonical(uri);
        if (!playlist(uri)) return plain;
        String exact = id + "|" + uri;
        if (!offline || cached(exact)) return exact;
        if (cached(plain)) return plain;
        for (String key : cache.getKeys()) if (key.startsWith(id + "|") && cached(key)) try { if (plain.equals(id + "|" + canonical(Uri.parse(key.substring(id.length() + 1))))) return key; } catch (Exception ignored) {}
        return exact;
    }
    private static long now() { return System.nanoTime() / 1_000_000; }
    /** Offline sources read a complete copy; use {@link #verify} for one that may still have gaps. */
    public CacheDataSource.Factory source(String id, boolean offline) { return source(id, offline, offline ? end(id) : null); }
    private CacheDataSource.Factory verify(String id) { return source(id, true, PlaceholderDataSource.FACTORY); }
    private CacheDataSource.Factory source(String id, boolean offline, DataSource.Factory local) {
        Map<String, String> headers = new HashMap<>();
        synchronized (this) { JSONObject record = entries.optJSONObject(id), saved = record == null ? null : record.optJSONObject("headers"); if (saved != null) for (String key : new String[] {"User-Agent", "Referer", "Origin"}) { String value = saved.optString(key, ""); if (!value.isEmpty()) headers.put(key, value); } }
        return new CacheDataSource.Factory().setCache(cache).setCacheWriteDataSinkFactory(new CacheDataSink.Factory().setCache(cache).setFragmentSize(FRAGMENT)).setCacheKeyFactory(spec -> key(id, spec.uri, offline))
            .setUpstreamDataSourceFactory(offline ? local : strict(id, new DefaultHttpDataSource.Factory().setUserAgent(headers.containsKey("User-Agent") ? headers.get("User-Agent") : "SoundSense").setDefaultRequestProperties(headers).setConnectTimeoutMs(12000).setReadTimeoutMs(20000)))
            // Playback must not wait for the low-priority downloader holding a
            // cache span. Downloaders use createDataSourceForDownloading(),
            // which applies blocking independently of this playback flag.
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
    }
    /**
     * The same bytes for a reader that is in no hurry (the waveform). While the track is being fetched, a
     * plain reader finds the cache span locked and downloads a second copy; this one waits for the bytes to
     * land and goes to the network only when nothing arrives.
     */
    public DataSource.Factory follow(String id, java.util.concurrent.atomic.AtomicBoolean cancelled) {
        CacheDataSource.Factory plain = source(id, false);
        return () -> new DataSource() {
            private final List<TransferListener> listeners = new ArrayList<>();
            private DataSpec spec;
            private volatile DataSource part;
            private volatile boolean closed;
            private long position, end;
            /** The open part runs to the end of the file, not just to the end of the cached bytes. */
            private boolean last;
            @Override public void addTransferListener(TransferListener listener) { listeners.add(listener); }
            private long total(String key) { return ContentMetadata.getContentLength(cache.getContentMetadata(key)); }
            /** False at the end of the file. */
            private boolean next() throws java.io.IOException {
                String key = key(id, spec.uri, false); long from = now(), length;
                while (true) {
                    if (closed || cancelled.get()) throw new java.io.InterruptedIOException("Reader cancelled");
                    long total = total(key);
                    if (total != C.LENGTH_UNSET && position >= total) return false;
                    length = cache.getCachedLength(key, position, C.LENGTH_UNSET);
                    if (length > 0) break;
                    Long arrived = arrivals.get(id);
                    if (now() - (arrived == null ? from : Math.max(from, arrived)) >= stalledMs) { length = C.LENGTH_UNSET; break; }
                    try { Thread.sleep(40); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); throw new java.io.InterruptedIOException("Reader cancelled"); }
                }
                last = length == C.LENGTH_UNSET;
                if (last) PlaybackDiagnostics.record("waveform.fetch", id, Long.toString(position / 1024) + "KB", "stalled", null);
                if (end != C.LENGTH_UNSET) length = length == C.LENGTH_UNSET ? end - position : Math.min(length, end - position);
                DataSource opened = plain.createDataSource(); for (TransferListener listener : listeners) opened.addTransferListener(listener);
                part = opened; opened.open(spec.buildUpon().setPosition(position).setLength(length).build());
                return true;
            }
            @Override public long open(DataSpec value) throws java.io.IOException {
                spec = value; position = value.position; end = value.length == C.LENGTH_UNSET ? C.LENGTH_UNSET : value.position + value.length; closed = false;
                if (!next()) return 0;
                if (end != C.LENGTH_UNSET) return value.length;
                long total = total(key(id, value.uri, false)); return total == C.LENGTH_UNSET ? C.LENGTH_UNSET : total - position;
            }
            @Override public int read(byte[] buffer, int offset, int size) throws java.io.IOException {
                if (size == 0) return 0;
                while (true) {
                    if (closed) throw new java.io.InterruptedIOException("Reader cancelled");
                    if (end != C.LENGTH_UNSET && position >= end) return C.RESULT_END_OF_INPUT;
                    DataSource current = part;
                    if (current == null) { if (!next()) return C.RESULT_END_OF_INPUT; continue; }
                    int count = current.read(buffer, offset, size);
                    if (count != C.RESULT_END_OF_INPUT) { position += count; return count; }
                    part = null; current.close();
                    if (last) return C.RESULT_END_OF_INPUT;
                }
            }
            @Override public Uri getUri() { DataSource current = part; return current == null ? spec == null ? null : spec.uri : current.getUri(); }
            @Override public void close() throws java.io.IOException { closed = true; DataSource current = part; part = null; if (current != null) current.close(); }
        };
    }
    /*
     * A server that closes the connection before the announced length makes the HTTP source report a normal
     * end of input. The cache then stores the cut position as the track's length for good, and playback and
     * the waveform both stop there. Here a short body is an error instead: the player retries from that point.
     * The reverse case: a file cached in full without its length (a chunked reply) makes the next reader ask
     * for the bytes after its end. The CDN answers 416 without a Content-Range, which is the end of the file.
     */
    private DataSource.Factory strict(String id, DataSource.Factory upstream) {
        return () -> new DataSource() {
            private final DataSource source = upstream.createDataSource();
            private long remaining = C.LENGTH_UNSET;
            private Uri ended;
            @Override public void addTransferListener(TransferListener listener) { source.addTransferListener(listener); }
            @Override public long open(DataSpec spec) throws java.io.IOException {
                ended = null;
                try { long length = source.open(spec); remaining = length; return length; }
                catch (androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException error) {
                    if (error.responseCode != 416 || spec.position <= 0 || spec.length != C.LENGTH_UNSET) throw error;
                    ended = spec.uri; remaining = 0; return 0;
                }
            }
            @Override public int read(byte[] buffer, int offset, int size) throws java.io.IOException {
                if (ended != null) return C.RESULT_END_OF_INPUT;
                int count = source.read(buffer, offset, size);
                if (count == C.RESULT_END_OF_INPUT) { if (remaining > 0) throw new java.io.IOException("Stream closed " + remaining + " bytes early"); return count; }
                received.addAndGet(count); arrivals.put(id, now());
                if (remaining != C.LENGTH_UNSET) remaining = Math.max(0, remaining - count);
                return count;
            }
            @Override public Uri getUri() { return ended != null ? ended : source.getUri(); }
            @Override public Map<String, java.util.List<String>> getResponseHeaders() { return source.getResponseHeaders(); }
            @Override public void close() throws java.io.IOException { remaining = C.LENGTH_UNSET; ended = null; source.close(); }
        };
    }
    /** A complete copy lacks bytes the player asked for: it has to be streamed again. */
    public static final class MissingBytes extends java.io.IOException { MissingBytes() { super("Offline copy is incomplete"); } }
    /**
     * Stands in for the network behind a complete copy. A file stored without its length sends the reader here
     * after its last byte: that is the end of the file, and the cache then remembers the length.
     */
    private DataSource.Factory end(String id) {
        return () -> new DataSource() {
            private Uri uri;
            @Override public void addTransferListener(TransferListener listener) {}
            @Override public long open(DataSpec spec) throws java.io.IOException {
                if (spec.length != C.LENGTH_UNSET || spec.position <= 0 || cache.getCachedBytes(key(id, spec.uri, true), 0, spec.position) != spec.position) throw new MissingBytes();
                uri = spec.uri; return 0;
            }
            @Override public int read(byte[] buffer, int offset, int size) { return size == 0 ? 0 : C.RESULT_END_OF_INPUT; }
            @Override public Uri getUri() { return uri; }
            @Override public void close() { uri = null; }
        };
    }
    /** Stops offering an unreadable copy, so the next resolve streams the track. Called from the audio thread: the index is written elsewhere. */
    public void damaged(String id) {
        synchronized (this) {
            JSONObject record = entries.optJSONObject(id); if (record == null || !"complete".equals(record.optString("state"))) return;
            try { record.put("state", "partial").put("progress", 0); } catch (org.json.JSONException ignored) {}
        }
        PlaybackDiagnostics.record("offline.damaged", id, null, null, null);
        try { streams.execute(() -> { save(); changed(); }); } catch (java.util.concurrent.RejectedExecutionException closed) { /* Released. */ }
    }
    /**
     * The waveform found this track's cached copy shorter than the track (an older cut connection). Forget the
     * stored length so the missing part is fetched again, and stop treating the copy as complete.
     */
    public void repairTruncated(String id) {
        String refetch = null; boolean manual = false;
        synchronized (this) {
            for (String key : new HashSet<>(cache.getKeys())) if (key.startsWith(id + "|")) try { cache.applyContentMetadataMutations(key, new ContentMetadataMutations().remove(ContentMetadata.KEY_CONTENT_LENGTH)); } catch (Exception ignored) {}
            JSONObject record = entries.optJSONObject(id);
            if (record != null && "complete".equals(record.optString("state"))) try { record.put("state", "partial").put("progress", 0); refetch = record.optString("uri", null); manual = record.optBoolean("manual"); } catch (Exception ignored) {}
        }
        PlaybackDiagnostics.record("offline.truncated", id, null, null, null);
        // A download under way has already passed some of these files: it starts over to learn their lengths again.
        String current;
        synchronized (streamLock) { current = streaming != null && id.equals(streamId) ? streamUri : ""; if (!current.isEmpty()) streamUri = ""; }
        if (!current.isEmpty()) stream(id, current);
        save(); changed();
        // A download that only looked complete is fetched again (the bytes already cached are kept).
        if (refetch != null && !refetch.isEmpty()) enqueue(id, refetch, manual);
    }
    /** The last stream address the player used for this track (cached bytes are keyed by it). */
    public synchronized String streamUri(String id) { JSONObject value = entries.optJSONObject(id); if (value == null) return null; String uri = value.optString("stream", ""); if (uri.isEmpty()) uri = value.optString("uri", ""); return uri.isEmpty() ? null : uri; }
    public synchronized String offlineUri(String id) { JSONObject value = entries.optJSONObject(id); if (value == null || !"complete".equals(value.optString("state"))) return null; return value.optString("uri", null); }
    public synchronized JSObject snapshot() {
        JSObject result = new JSObject(); JSONArray list = new JSONArray();
        for (java.util.Iterator<String> it = entries.keys(); it.hasNext();) { String id = it.next(); JSONObject value = entries.optJSONObject(id); if (value == null) continue; JSONObject item = new JSONObject(); try { item.put("id", id).put("manual", value.optBoolean("manual")).put("state", value.optString("state")).put("progress", value.optDouble("progress", 0)).put("bytes", value.optLong("bytes", 0)).put("error", value.optString("error", "")); if (value.has("provider")) item.put("provider", value.getString("provider")); list.put(item); } catch (Exception ignored) {} }
        result.put("entries", list); result.put("bytes", cache.getCacheSpace()); result.put("limit", limit); return result;
    }
    private long bytes(String id) { long count = 0; for (String key : cache.getKeys()) if (key.startsWith(id + "|")) for (androidx.media3.datasource.cache.CacheSpan span : cache.getCachedSpans(key)) count += span.length; return count; }
    private boolean unmetered() { ConnectivityManager manager = (ConnectivityManager)context.getSystemService(Context.CONNECTIVITY_SERVICE); return manager != null && manager.getActiveNetwork() != null && !manager.isActiveNetworkMetered(); }
    /** A client error other than a timeout or rate limit: this address will not work again (an expired link). */
    static boolean expired(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause())
            if (cause instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) { int code = ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)cause).responseCode; return code >= 400 && code < 500 && code != 408 && code != 429; }
        return false;
    }
    /**
     * Fetches the whole playing track at once, whatever the Wi-Fi setting (it is being streamed anyway). Playback
     * reads the same cache, so a seek finds the part already here or fetches it first. A dropped connection is
     * retried; an expired link waits for the next resolve, which calls this again with a fresh address.
     * Called from the audio thread: it takes only the stream lock, never the cache lock held while trimming.
     */
    public void stream(String id, String uri) {
        if (!id.matches("[A-Za-z0-9_-]{1,160}") || !uri.startsWith("https://")) return;
        final long token;
        synchronized (streamLock) {
            if (id.equals(streamId) && uri.equals(streamUri)) return;
            if (streaming != null) streaming.cancel();
            if (arrivals.size() > 64) arrivals.clear();
            token = ++streamGeneration; streamId = id; streamUri = uri;
            streamLock.notifyAll();
        }
        try { streams.execute(() -> fetch(id, uri, token)); } catch (java.util.concurrent.RejectedExecutionException closed) { /* Released. */ }
    }
    private boolean currentStream(long token) { synchronized (streamLock) { return token == streamGeneration; } }
    private void fetch(String id, String uri, long token) {
        long before = received.get();
        for (int attempt = 0; ; attempt++) {
            if (!currentStream(token)) return;
            Downloader downloader = uri.contains(".m3u8") ? new HlsDownloader(MediaItem.fromUri(uri), source(id, false)) : new ProgressiveDownloader(MediaItem.fromUri(uri), source(id, false));
            synchronized (streamLock) { if (token != streamGeneration) return; streaming = downloader; }
            try {
                downloader.download(null);
                synchronized (this) {
                    if (!currentStream(token)) return;
                    JSONObject record = entries.optJSONObject(id);
                    if (record != null && automatic) record.put("state", "complete").put("uri", uri).put("progress", 1).put("bytes", bytes(id)).put("error", "").put("lastUsed", System.currentTimeMillis());
                }
                PlaybackDiagnostics.record("stream.download.complete", id, Integer.toString(attempt), "received=" + (received.get() - before) / 1024 + "KB", null);
                trim(); save(); changed(); return;
            } catch (Exception error) {
                if (!currentStream(token)) return;
                boolean expired = expired(error);
                if (expired || attempt >= 7) {
                    PlaybackDiagnostics.record("stream.download.failed", id, error.getClass().getSimpleName(), expired ? "expired" : "network", null);
                    // The same address may be tried again later (a seek or a resume after the network is back).
                    synchronized (streamLock) { if (token == streamGeneration) streamUri = ""; }
                    return;
                }
                PlaybackDiagnostics.record("stream.download.retry", id, Integer.toString(attempt + 1), error.getClass().getSimpleName(), null);
                long until = System.currentTimeMillis() + Math.min(30_000L, retryBaseMs << attempt);
                synchronized (streamLock) {
                    try { for (long left = until - System.currentTimeMillis(); token == streamGeneration && left > 0; left = until - System.currentTimeMillis()) streamLock.wait(left); }
                    catch (InterruptedException interrupted) { return; }
                }
            } finally {
                synchronized (streamLock) { if (streaming == downloader) streaming = null; }
            }
        }
    }
    public void listened(String id, String uri) { synchronized (this) { if (!automatic) return; } enqueue(id, uri, false); }
    /** Promote a verified cache entry without fetching it again, including while offline. */
    public synchronized boolean keep(String id) {
        if (offlineUri(id) == null) return false;
        markManual(id);
        return true;
    }
    private void markManual(String id) {
        JSONObject entry = entries.optJSONObject(id);
        if (entry == null || entry.optBoolean("manual")) return;
        try { entry.put("manual", true); save(); changed(); } catch (org.json.JSONException ignored) {}
    }
    public void enqueue(String id, String uri, boolean manual) {
        final long token;
        synchronized (this) {
            if (!id.matches("[A-Za-z0-9_-]{1,160}") || !uri.startsWith("https://")) return;
            if (offlineUri(id) != null || queued.containsKey(id)) { if (manual) markManual(id); return; }
            token = ++generation; queued.put(id, token); removals.remove(id);
            try { JSONObject record = entries.optJSONObject(id); if (record == null) record = new JSONObject(); record.put("uri", uri).put("state", "queued").put("lastUsed", System.currentTimeMillis()).put("progress", 0).put("error", ""); if (manual) record.put("manual", true); entries.put(id, record); } catch (Exception ignored) {}
        }
        changed();
        downloads.execute(() -> download(id, uri, token));
    }
    private boolean current(String id, long token) { return Long.valueOf(token).equals(queued.get(id)); }
    private void download(String id, String uri, long token) {
        Downloader downloader = null;
        try {
            boolean fill; synchronized (this) { if (!current(id, token)) return; fill = !wifiOnly || unmetered(); runningId = id; }
            // A full listen may already be complete on a metered connection. Verify cached bytes without requesting more.
            CacheDataSource.Factory bytes = fill ? source(id, false) : verify(id);
            downloader = uri.contains(".m3u8") ? new HlsDownloader(MediaItem.fromUri(uri), bytes) : new ProgressiveDownloader(MediaItem.fromUri(uri), bytes);
            synchronized (this) { if (!current(id, token)) return; running = downloader; entries.getJSONObject(id).put("state", "downloading"); }
            changed(); final long[] report = { 0 };
            downloader.download((length, downloaded, percent) -> {
                if (System.currentTimeMillis() - report[0] < 350) return; report[0] = System.currentTimeMillis();
                synchronized (MusicCache.this) { JSONObject record = entries.optJSONObject(id); if (record != null && current(id, token)) try { record.put("progress", Math.max(0, percent / 100.0)).put("bytes", downloaded); } catch (Exception ignored) {} }
                changed();
            });
            synchronized (this) { JSONObject record = entries.optJSONObject(id); if (record != null && current(id, token)) record.put("state", "complete").put("uri", uri).put("progress", 1).put("bytes", bytes(id)).put("lastUsed", System.currentTimeMillis()); }
            PlaybackDiagnostics.record("offline.complete", id, null, null, null);
        } catch (Exception error) {
            synchronized (this) { JSONObject record = entries.optJSONObject(id); if (record != null && current(id, token)) try { record.put("state", "partial").put("error", wifiOnly && !unmetered() ? "wifi" : "network"); } catch (Exception ignored) {} }
            PlaybackDiagnostics.record("offline.partial", id, "incomplete", null, null);
        } finally {
            synchronized (this) { if (current(id, token)) queued.remove(id); if (running == downloader) { running = null; runningId = ""; } }
            trim(); save(); changed();
        }
    }
    private synchronized void trim() {
        if (cache.getCacheSpace() <= limit) return;
        ArrayList<String> ids = new ArrayList<>(); for (java.util.Iterator<String> it = entries.keys(); it.hasNext();) { String id = it.next(); if (!entries.optJSONObject(id).optBoolean("manual")) ids.add(id); }
        // Explicit downloads survive automatic eviction. Within the listening cache, evict unliked tracks first.
        java.util.function.ToIntFunction<String> rank = id -> preferred.contains(id) ? 1 : 0;
        Collections.sort(ids, (left, right) -> { int order = Integer.compare(rank.applyAsInt(left), rank.applyAsInt(right)); return order != 0 ? order : Long.compare(entries.optJSONObject(left).optLong("lastUsed"), entries.optJSONObject(right).optLong("lastUsed")); });
        for (String id : ids) { if (cache.getCacheSpace() <= limit) break; if (!protectedIds.contains(id) && !queued.containsKey(id)) removeNow(id); }
        save();
    }
    private synchronized void removeNow(String id) {
        synchronized (streamLock) { if (id.equals(streamId)) { if (streaming != null) streaming.cancel(); streamGeneration++; streamId = ""; streamUri = ""; streamLock.notifyAll(); } }
        for (String key : new HashSet<>(cache.getKeys())) if (key.startsWith(id + "|")) cache.removeResource(key); entries.remove(id); }
    public void remove(String id) { synchronized (this) { queued.remove(id); if (runningId.equals(id) && running != null) running.cancel(); entries.remove(id); if (protectedIds.contains(id)) removals.add(id); } changed(); downloads.execute(() -> { synchronized (this) { if (!protectedIds.contains(id) && !queued.containsKey(id)) removeNow(id); } save(); changed(); }); }
    androidx.media3.datasource.cache.Cache store() { return cache; }
    /** Stops background work and closes the cache folder (tests open a fresh cache per case). */
    void release() { synchronized (this) { if (running != null) running.cancel(); queued.clear(); } synchronized (streamLock) { if (streaming != null) streaming.cancel(); streamGeneration++; streamLock.notifyAll(); } streams.shutdownNow(); downloads.shutdownNow(); try { streams.awaitTermination(5, java.util.concurrent.TimeUnit.SECONDS); downloads.awaitTermination(5, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException ignored) {} cache.release(); }
    public void clear() { synchronized (this) { queued.clear(); if (running != null) running.cancel(); removals.addAll(protectedIds); for (java.util.Iterator<String> it = entries.keys(); it.hasNext();) { it.next(); it.remove(); } } changed(); downloads.execute(() -> { synchronized (this) { for (String key : new HashSet<>(cache.getKeys())) { String id = key.split("\\|", 2)[0]; if (!protectedIds.contains(id) && !queued.containsKey(id)) cache.removeResource(key); } } save(); changed(); }); }
}
