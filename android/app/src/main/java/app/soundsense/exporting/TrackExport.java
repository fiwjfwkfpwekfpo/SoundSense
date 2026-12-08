package app.soundsense.exporting;

import app.soundsense.cache.MusicCache;
import app.soundsense.playback.MediaArtwork;
import android.content.Context;
import android.graphics.Bitmap;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import androidx.media3.datasource.*;
import androidx.media3.exoplayer.hls.playlist.HlsPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsPlaylistParser;
import androidx.media3.exoplayer.hls.playlist.HlsMultivariantPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist;
import com.getcapacitor.JSObject;
import java.io.*;
import java.util.*;
import org.json.JSONObject;

/** Decode only for an explicitly selected format or an unsupported container. */
public final class TrackExport {
    public static File prepare(Context context, File directory, JSObject options) throws Exception {
        File input = new File(directory, "input");
        String id = options.getString("id"), uri = options.getString("uri");
        MusicCache cache = MusicCache.get(context);
        String cached = cache.offlineUri(id);
        DataSource.Factory factory;
        if (cached != null) {
            uri = cached;
            factory = cache.source(id, true);
        } else {
            Map<String,String> headers = new HashMap<>();
            JSONObject values = options.optJSONObject("headers");
            if (values != null) values.keys().forEachRemaining(key -> headers.put(key, values.optString(key)));
            factory = new DefaultDataSource.Factory(context, new DefaultHttpDataSource.Factory().setDefaultRequestProperties(headers));
        }
        try (FileOutputStream stream = new FileOutputStream(input)) {
            if (Uri.parse(uri).getPath() != null && Uri.parse(uri).getPath().endsWith(".m3u8")) {
                Uri playlist = Uri.parse(uri);
                HlsPlaylist parsed = playlist(factory, playlist);
                if (parsed instanceof HlsMultivariantPlaylist) {
                    HlsMultivariantPlaylist master = (HlsMultivariantPlaylist)parsed;
                    Uri next = null;
                    for (HlsMultivariantPlaylist.Rendition rendition : master.audios) if (rendition.url != null) { next = rendition.url; break; }
                    if (next == null && !master.variants.isEmpty()) next = master.variants.get(0).url;
                    if (next == null) throw new IOException("No audio rendition");
                    playlist = next; parsed = playlist(factory, playlist);
                }
                if (!(parsed instanceof HlsMediaPlaylist)) throw new IOException("Media playlist required");
                HlsMediaPlaylist media = (HlsMediaPlaylist)parsed;
                if (!media.hasEndTag) throw new IOException("Live stream");
                Object init = null;
                for (HlsMediaPlaylist.Segment part : media.segments) {
                    if (part.fullSegmentEncryptionKeyUri != null || part.drmInitData != null) throw new IOException("Protected track");
                    if (part.initializationSegment != null && part.initializationSegment != init) {
                        segment(factory, playlist.toString(), part.initializationSegment, stream); init = part.initializationSegment;
                    }
                    segment(factory, playlist.toString(), part, stream);
                }
            } else try (InputStream data = open(factory, Uri.parse(uri))) { copy(data, stream); }
        }
        String original = originalFormat(input);
        String format = options.optString("format", "original");
        boolean keep = format.equals("original") && original != null;
        if (format.equals("original")) format = keep ? original : "flac";
        if (!Arrays.asList("mp3","flac","opus","ogg","m4a","wav").contains(format)) throw new IOException("Unknown format");
        JSONObject tags = options.getJSONObject("tags");
        String name = tags.optString("artist") + " - " + tags.optString("title");
        name = name.replaceAll("[^\\p{L}\\p{N} _.-]", "_").trim();
        if (name.length() > 56) name = name.substring(0, 56);
        File output = new File(directory, name + "." + format);
        List<String> args = new ArrayList<>(Arrays.asList(new File(context.getApplicationInfo().nativeLibraryDir, "libaudioexport.so").getPath(), "-nostdin", "-v", "error", "-i", input.getPath()));
        String artwork = options.optString("artwork", "");
        Bitmap cover;
        try { cover = MediaArtwork.load(context, artwork); }
        catch (Exception offline) { cover = null; }
        if (cover == null) cover = MediaArtwork.load(context, "");
        if (cover != null && Arrays.asList("mp3","flac","m4a").contains(format)) {
            File image = new File(directory, "cover.jpg");
            try (OutputStream data = new FileOutputStream(image)) { cover.compress(Bitmap.CompressFormat.JPEG, 90, data); }
            Collections.addAll(args, "-i", image.getPath(), "-map","0:a:0","-map","1:v:0","-c:v","copy","-disposition:v:0","attached_pic");
        } else {
            Collections.addAll(args, "-map","0:a:0");
            if (cover != null && (format.equals("opus") || format.equals("ogg"))) {
                ByteArrayOutputStream jpeg = new ByteArrayOutputStream(); cover.compress(Bitmap.CompressFormat.JPEG, 90, jpeg);
                ByteArrayOutputStream block = new ByteArrayOutputStream();
                try (DataOutputStream picture = new DataOutputStream(block)) {
                    picture.writeInt(3); picture.writeInt(10); picture.writeBytes("image/jpeg"); picture.writeInt(0);
                    picture.writeInt(cover.getWidth()); picture.writeInt(cover.getHeight()); picture.writeInt(24); picture.writeInt(0); picture.writeInt(jpeg.size()); jpeg.writeTo(picture);
                }
                File meta = new File(directory, "cover.ffmeta");
                try (FileWriter file = new FileWriter(meta)) { file.write(";FFMETADATA1\nMETADATA_BLOCK_PICTURE=" + android.util.Base64.encodeToString(block.toByteArray(), android.util.Base64.NO_WRAP) + "\n"); }
                int insertion = args.indexOf("-map");
                args.addAll(insertion, Arrays.asList("-f","ffmetadata","-i",meta.getPath()));
                Collections.addAll(args, "-map_metadata","1");
            }
        }
        if (keep) Collections.addAll(args, "-c:a", "copy");
        else if (format.equals("mp3")) Collections.addAll(args, "-c:a","libmp3lame","-b:a","320k");
        else if (format.equals("opus")) Collections.addAll(args, "-c:a","opus","-strict","experimental","-ar","48000","-ac","2");
        else Collections.addAll(args, "-c:a","flac");
        for (String key : Arrays.asList("title","artist","album","date","track")) if (tags.has(key)) Collections.addAll(args, "-metadata", key + "=" + tags.optString(key));
        args.add(output.getPath());
        Process process = new ProcessBuilder(args).redirectErrorStream(true).start();
        try (InputStream log = process.getInputStream()) { byte[] buffer = new byte[4096]; while (log.read(buffer) != -1) {} }
        if (process.waitFor() != 0 || output.length() == 0) throw new IOException("Audio export failed");
        for (File file : directory.listFiles()) if (!file.equals(output)) file.delete();
        return output;
    }
    private static HlsPlaylist playlist(DataSource.Factory factory, Uri uri) throws IOException {
        try (InputStream data = open(factory, uri)) { return new HlsPlaylistParser().parse(uri, data); }
    }
    private static InputStream open(DataSource.Factory factory, Uri uri) {
        return new DataSourceInputStream(factory.createDataSource(), new DataSpec(uri));
    }
    private static void segment(DataSource.Factory factory, String base, androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist.Segment segment, OutputStream out) throws Exception {
        Uri uri = Uri.parse(new java.net.URI(base).resolve(segment.url).toString());
        DataSpec spec = new DataSpec.Builder().setUri(uri).setPosition(segment.byteRangeOffset).setLength(segment.byteRangeLength).build();
        try (InputStream data = new DataSourceInputStream(factory.createDataSource(), spec)) { copy(data,out); }
    }
    public static void copy(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[65536]; int count;
        while ((count = input.read(buffer)) != -1) output.write(buffer,0,count);
    }
    private static String originalFormat(File file) {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(file.getPath());
            for (int i=0; i<extractor.getTrackCount(); i++) {
                String mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
                if ("audio/mpeg".equals(mime)) return "mp3";
                if ("audio/mp4a-latm".equals(mime) || "audio/alac".equals(mime)) return "m4a";
                if ("audio/flac".equals(mime)) return "flac";
                if ("audio/opus".equals(mime)) return "opus";
                if ("audio/vorbis".equals(mime)) return "ogg";
            }
        } catch (IOException ignored) {} finally { extractor.release(); }
        return null;
    }
}
