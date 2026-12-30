package app.soundsense.plugins;

import android.util.AtomicFile;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** One file per key. Not thread safe: the plugin uses it from a single thread. */
final class StateFiles {
    static final int LIMIT = 12 * 1024 * 1024;
    /** What cannot be downloaded again: a copy is made once a day and replaces a file that is lost or damaged. */
    private static final String[] KEPT = { "ss_library_v2", "ss_trims_v1", "ss_settings_v1" };
    private static final long DAY = 86_400_000L;
    private static final String KEY = "ss_[a-zA-Z0-9_.-]{1,100}";
    private final File state, backups;

    StateFiles(File root) { state = new File(root, "state"); backups = new File(root, "state-backup"); }

    private static AtomicFile file(File directory, String key) {
        if (key == null || !key.matches(KEY)) throw new IllegalArgumentException("Invalid state key");
        directory.mkdirs(); return new AtomicFile(new File(directory, key + ".json"));
    }
    private static String text(AtomicFile file) throws IOException {
        try (FileInputStream input = file.openRead(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192]; int count;
            while ((count = input.read(buffer)) >= 0) { if (output.size() + count > LIMIT) throw new IOException("State too large"); output.write(buffer, 0, count); }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }
    private static void write(AtomicFile target, String value) throws IOException {
        FileOutputStream output = target.startWrite();
        try { output.write(value.getBytes(StandardCharsets.UTF_8)); target.finishWrite(output); }
        catch (IOException error) { target.failWrite(output); throw error; }
    }
    private static boolean whole(String value) { String text = value == null ? "" : value.trim(); return text.startsWith("{") && text.endsWith("}"); }

    /** An unreadable file is left out; the others still load. */
    Map<String, String> read() {
        state.mkdirs(); Map<String, String> values = new HashMap<>();
        File[] files = state.listFiles((dir, name) -> name.matches(KEY + "\\.json(?:\\.bak)?"));
        if (files != null) for (File entry : files) {
            String name = entry.getName().replaceFirst("\\.bak$", ""), key = name.substring(0, name.length() - 5);
            try { values.put(key, text(file(state, key))); } catch (IOException ignored) { /* The copy below may still have it. */ }
        }
        for (String key : KEPT) try {
            String value = values.get(key); AtomicFile copy = file(backups, key);
            if (whole(value)) { if (System.currentTimeMillis() - copy.getBaseFile().lastModified() >= DAY) write(copy, value); }
            else { String saved = text(copy); if (whole(saved)) { values.put(key, saved); write(file(state, key), saved); } }
        } catch (IOException ignored) { /* Nothing to restore, or no room for a copy. */ }
        return values;
    }
    void write(String key, String value) throws IOException { write(file(state, key), value); }
    void remove(String key) { file(state, key).delete(); file(backups, key).delete(); }
}
