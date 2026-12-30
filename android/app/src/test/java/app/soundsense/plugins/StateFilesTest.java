package app.soundsense.plugins;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Map;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public final class StateFilesTest {
    private static final String KEY = "ss_library_v2";
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private StateFiles files;

    @Before public void open() { files = new StateFiles(folder.getRoot()); }
    private File file(String directory, String key) { return new File(folder.getRoot(), directory + "/" + key + ".json"); }
    private void put(String key, String text) throws Exception { Files.write(file("state", key).toPath(), text.getBytes(StandardCharsets.UTF_8)); }

    @Test public void damagedOrLostLibraryComesBack() throws Exception {
        files.write(KEY, "{\"tracks\":[1]}"); files.read();
        for (String damage : new String[] { "{\"tracks\":[1", "\0\0\0", "" }) {
            put(KEY, damage); assertEquals("{\"tracks\":[1]}", files.read().get(KEY));
        }
        assertTrue(file("state", KEY).delete());
        assertEquals("{\"tracks\":[1]}", files.read().get(KEY)); assertEquals("{\"tracks\":[1]}", files.read().get(KEY));
    }
    @Test public void oneUnreadableFileDoesNotHideTheOthers() throws Exception {
        files.write(KEY, "{\"tracks\":[]}");
        try (java.io.RandomAccessFile huge = new java.io.RandomAccessFile(file("state", "ss_player_v2"), "rw")) { huge.setLength(StateFiles.LIMIT + 1L); }
        assertEquals(Map.of(KEY, "{\"tracks\":[]}"), files.read());
    }
    @Test public void copyIsRenewedOnceADayAndRemovedWithItsKey() throws Exception {
        files.write(KEY, "{\"a\":1}"); files.read(); files.write(KEY, "{\"a\":2}"); files.read();
        put(KEY, ""); assertEquals("{\"a\":1}", files.read().get(KEY));
        files.write(KEY, "{\"a\":3}"); assertTrue(file("state-backup", KEY).setLastModified(System.currentTimeMillis() - 90_000_000L)); files.read();
        put(KEY, ""); assertEquals("{\"a\":3}", files.read().get(KEY));
        files.remove(KEY); assertEquals(Map.of(), files.read());
    }
}
