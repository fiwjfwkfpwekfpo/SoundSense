package app.soundsense.plugins;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** App state is committed to disk independently of WebView's delayed localStorage flush. */
@CapacitorPlugin(name = "StateStore")
public class StateStorePlugin extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private StateFiles files;
    @Override public void load() { files = new StateFiles(getContext().getFilesDir()); }
    @PluginMethod public void read(PluginCall call) {
        io.execute(() -> {
            try { JSObject result = new JSObject(); files.read().forEach(result::put); call.resolve(result); }
            catch (Exception error) { call.reject("Cannot read application state", error); }
        });
    }
    private void commit(PluginCall call, String key, String value) {
        try { files.write(key, value); call.resolve(); }
        catch (Exception error) { call.reject("Cannot commit application state", error); }
    }
    @PluginMethod public void write(PluginCall call) {
        String key = call.getString("key"), value = call.getString("value");
        if (value == null || value.length() > StateFiles.LIMIT) { call.reject("Invalid application state"); return; }
        io.execute(() -> commit(call, key, value));
    }
    /** Large values arrive in pieces (see storage.ts); the file is committed once the last piece is in. */
    private final java.util.Map<String, StringBuilder> parts = new java.util.HashMap<>();
    private final java.util.Map<String, String> partIds = new java.util.HashMap<>();
    @PluginMethod public void writeChunk(PluginCall call) {
        String key = call.getString("key"), id = call.getString("id"), data = call.getString("data");
        int index = call.getInt("index", -1), count = call.getInt("count", 0);
        if (key == null || id == null || data == null || index < 0 || count <= 0 || index >= count) { call.reject("Invalid application state"); return; }
        io.execute(() -> {
            String value = null;
            synchronized (parts) {
                StringBuilder builder = parts.get(key);
                if (index == 0 || builder == null || !id.equals(partIds.get(key))) { if (index != 0) { call.reject("Out of order state piece"); return; } builder = new StringBuilder(data.length() * count); parts.put(key, builder); partIds.put(key, id); }
                builder.append(data);
                if (builder.length() > StateFiles.LIMIT) { parts.remove(key); partIds.remove(key); call.reject("Invalid application state"); return; }
                if (index == count - 1) { value = builder.toString(); parts.remove(key); partIds.remove(key); }
            }
            if (value == null) { call.resolve(); return; }
            commit(call, key, value);
        });
    }
    @PluginMethod public void remove(PluginCall call) { io.execute(() -> { try { files.remove(call.getString("key")); call.resolve(); } catch (Exception error) { call.reject("Cannot remove application state", error); } }); }
    @Override protected void handleOnDestroy() { io.shutdown(); }
}
