package app.soundsense.playback;

import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The SoundCloud stream lookup of src/core/providers/services/soundcloud.ts (directStream), for the playback service
 * while the WebView is frozen in the background. Same rules: full transcodings only, no previews,
 * no ABR or encrypted streams, highest bitrate first. Alternatives found by search stay in the app.
 */
final class SoundCloudStreams {
    private static final Pattern BITRATE = Pattern.compile("(?:^|_)(\\d{2,3})k(?:_|$)", Pattern.CASE_INSENSITIVE);
    private SoundCloudStreams() {}
    static String resolve(String id, String client) throws Exception {
        if (!id.matches("\\d{1,20}") || !client.matches("[A-Za-z0-9]{32}")) throw new IllegalArgumentException("Invalid SoundCloud track");
        JSONObject data = get(Uri.parse("https://api-v2.soundcloud.com/tracks/" + id).buildUpon().appendQueryParameter("client_id", client).build().toString());
        String policy = data.optString("policy");
        if ("SNIP".equals(policy) || "BLOCK".equals(policy)) throw new IllegalStateException("SoundCloud playback is restricted");
        double length = (data.optLong("full_duration", 0) > 0 ? data.optLong("full_duration") : data.optLong("duration", 0)) / 1000.0;
        JSONObject media = data.optJSONObject("media"); JSONArray transcodings = media == null ? null : media.optJSONArray("transcodings");
        ArrayList<JSONObject> formats = new ArrayList<>();
        for (int index = 0; transcodings != null && index < transcodings.length(); index++) {
            JSONObject format = transcodings.optJSONObject(index); if (format == null) continue;
            JSONObject info = format.optJSONObject("format"); String protocol = info == null ? "" : info.optString("protocol");
            double duration = format.optLong("duration", 0) / 1000.0;
            if (format.optBoolean("snipped") || format.optString("preset").startsWith("abr") || !("hls".equals(protocol) || "progressive".equals(protocol))) continue;
            if (duration > 0 && length > 0 && Math.abs(duration - length) >= 4) continue;
            if (!format.optString("url").startsWith("https://api-v2.soundcloud.com/")) continue;
            formats.add(format);
        }
        Collections.sort(formats, (left, right) -> Integer.compare(bitrate(right), bitrate(left)));
        String authorization = data.optString("track_authorization", "");
        Exception last = null;
        for (JSONObject format : formats) {
            try {
                Uri.Builder url = Uri.parse(format.optString("url")).buildUpon().appendQueryParameter("client_id", client);
                if (!authorization.isEmpty()) url.appendQueryParameter("track_authorization", authorization);
                String stream = get(url.build().toString()).optString("url", "");
                if (stream.startsWith("https://")) return stream;
            } catch (Exception error) { last = error; }
        }
        if (last != null) throw last;
        throw new IllegalStateException("No full SoundCloud stream is available");
    }
    private static int bitrate(JSONObject format) { Matcher match = BITRATE.matcher(format.optString("preset")); return match.find() ? Integer.parseInt(match.group(1)) : 0; }
    private static JSONObject get(String address) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            connection.setConnectTimeout(12_000); connection.setReadTimeout(20_000); connection.setRequestProperty("Accept", "*/*");
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new java.io.IOException("HTTP " + status);
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream output = new ByteArrayOutputStream(); byte[] buffer = new byte[16 * 1024]; int read;
                while ((read = input.read(buffer)) != -1) { output.write(buffer, 0, read); if (output.size() > 4 * 1024 * 1024) throw new java.io.IOException("Response is too large"); }
                return new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally { connection.disconnect(); }
    }
}
