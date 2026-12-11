package app.soundsense.cache;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.HttpUrl;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.RecordedRequest;
import okhttp3.mockwebserver.SocketPolicy;
import okio.Buffer;

/**
 * Behaves like the SoundCloud media CDN: every link carries `expires` and a signature, a playlist lists
 * segment links signed like the playlist itself, ranges are served with 206, and a range that starts at
 * or past the end gets 416 without a Content-Range header.
 */
final class FakeCdn extends Dispatcher {
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d+)-(\\d*)");
    final Map<String, byte[]> files = new ConcurrentHashMap<>();
    private final Map<String, Integer> tracks = new ConcurrentHashMap<>();
    final Set<String> chunked = ConcurrentHashMap.newKeySet();
    final Set<String> truncated = ConcurrentHashMap.newKeySet();
    final Map<String, AtomicInteger> failures = new ConcurrentHashMap<>();
    final Map<String, Long> throttled = new ConcurrentHashMap<>();
    final List<String> requests = Collections.synchronizedList(new ArrayList<>());
    /** Links that expire before this moment are refused. */
    volatile long now;

    /** An HLS rendition at `directory` with an init segment and `count` media segments. */
    void hls(String directory, int count, int size, long seed) {
        Random random = new Random(seed);
        files.put(directory + "/init.mp4", bytes(random, 790));
        for (int index = 0; index < count; index++) files.put(segment(directory, index), bytes(random, size));
        tracks.put(directory, count);
    }
    void file(String path, int size, long seed) { files.put(path, bytes(new Random(seed), size)); }
    static String segment(String directory, int index) { return String.format(java.util.Locale.ROOT, "%s/data%03d.m4s", directory, index); }
    private static byte[] bytes(Random random, int size) { byte[] value = new byte[size]; random.nextBytes(value); return value; }

    int count(String path) { int total = 0; synchronized (requests) { for (String request : requests) if (request.startsWith(path + " ")) total++; } return total; }
    int count(String path, long expires) { int total = 0; synchronized (requests) { for (String request : requests) if (request.startsWith(path + " " + expires + " ")) total++; } return total; }

    private String playlist(String directory, String expires) {
        String query = expires == null ? "" : "?expires=" + expires + "&Signature=s" + expires + "&Key-Pair-Id=K";
        StringBuilder body = new StringBuilder("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n");
        body.append("#EXT-X-MAP:URI=\"init.mp4").append(query).append("\"\n");
        for (int index = 0; index < tracks.get(directory); index++) body.append("#EXTINF:10.0,\n").append(segment(directory, index).substring(directory.length() + 1)).append(query).append('\n');
        return body.append("#EXT-X-ENDLIST\n").toString();
    }

    @Override public MockResponse dispatch(RecordedRequest request) {
        HttpUrl url = request.getRequestUrl(); String path = url.encodedPath(), expires = url.queryParameter("expires");
        requests.add(path + " " + expires + " " + request.getHeader("Range"));
        if (expires != null && Long.parseLong(expires) < now) return new MockResponse().setResponseCode(403).setBody("Forbidden");
        AtomicInteger failing = failures.get(path);
        if (failing != null && failing.getAndDecrement() > 0) return new MockResponse().setResponseCode(503).setBody("Unavailable");
        byte[] body;
        if (path.endsWith(".m3u8")) { String directory = path.substring(0, path.lastIndexOf('/')); if (!tracks.containsKey(directory)) return new MockResponse().setResponseCode(404); body = playlist(directory, expires).getBytes(StandardCharsets.UTF_8); }
        else { body = files.get(path); if (body == null) return new MockResponse().setResponseCode(404); }
        int start = 0, end = body.length - 1, code = 200;
        String range = request.getHeader("Range");
        if (range != null) {
            Matcher match = RANGE.matcher(range);
            if (match.matches()) {
                start = Integer.parseInt(match.group(1));
                if (start >= body.length) return new MockResponse().setResponseCode(416).setBody("Range Not Satisfiable");
                if (!match.group(2).isEmpty()) end = Math.min(end, Integer.parseInt(match.group(2)));
                code = 206;
            }
        }
        Buffer content = new Buffer().write(body, start, end - start + 1);
        MockResponse response = new MockResponse().setResponseCode(code).addHeader("Accept-Ranges", "bytes");
        if (code == 206) response.addHeader("Content-Range", "bytes " + start + "-" + end + "/" + body.length);
        if (chunked.contains(path)) response.setChunkedBody(content, 4096); else response.setBody(content);
        if (truncated.remove(path)) response.setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY);
        Long rate = throttled.get(path.substring(0, path.lastIndexOf('/')));
        if (rate != null) response.throttleBody(rate / 10, 100, TimeUnit.MILLISECONDS);
        return response;
    }
}
