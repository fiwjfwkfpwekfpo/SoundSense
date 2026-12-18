package app.soundsense.plugins;

import android.content.Intent;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import java.io.IOException;
import java.util.Collections;
import java.util.Iterator;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import okhttp3.*;

@CapacitorPlugin(name = "CloudConnection")
public class CloudConnectionPlugin extends Plugin {
    private static final String APPDATA = "https://www.googleapis.com/auth/drive.appdata";
    private static final long LIMIT = 6_000_000;
    private final OkHttpClient http = new OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build();
    private final ConcurrentHashMap<String, Call> active = new ConcurrentHashMap<>();
    private ActivityResultLauncher<IntentSenderRequest> consent;
    private PluginCall authorizing;

    @Override public void load() {
        consent = getActivity().getActivityResultRegistry().register("soundsense.drive.consent", new ActivityResultContracts.StartIntentSenderForResult(), result -> {
            PluginCall call = authorizing;
            authorizing = null;
            if (call == null) return;
            try {
                Intent data = result.getData();
                if (data == null) throw new IllegalStateException();
                finish(call, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(data));
            } catch (Exception e) { call.reject("Drive authorization cancelled"); }
        });
    }
    private static void finish(PluginCall call, AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null || token.isEmpty()) { call.reject("Drive authorization unavailable"); return; }
        JSObject value = new JSObject(); value.put("token", token); call.resolve(value);
    }
    @PluginMethod public void google(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (authorizing != null) { call.reject("Authorization in progress"); return; }
            AuthorizationRequest request = AuthorizationRequest.builder().setRequestedScopes(Collections.singletonList(new Scope(APPDATA))).build();
            Identity.getAuthorizationClient(getActivity()).authorize(request)
                .addOnFailureListener(error -> call.reject("Drive authorization unavailable"))
                .addOnSuccessListener(result -> {
                    if (!result.hasResolution()) { finish(call, result); return; }
                    if (!Boolean.TRUE.equals(call.getBoolean("interactive")) || result.getPendingIntent() == null) { call.reject("Drive sign-in required"); return; }
                    authorizing = call;
                    try { consent.launch(new IntentSenderRequest.Builder(result.getPendingIntent()).build()); }
                    catch (RuntimeException error) { authorizing = null; call.reject("Drive authorization unavailable"); }
                });
        });
    }

    /** Android HttpURLConnection rejects PROPFIND on several supported API levels. */
    @PluginMethod public void request(PluginCall call) {
        String id = call.getString("id", ""), method = call.getString("method", "");
        try {
            if (!("PROPFIND".equals(method) || "MKCOL".equals(method) || "PATCH".equals(method) || "PUT".equals(method)) || id.isEmpty()) throw new IllegalArgumentException();
            HttpUrl url = HttpUrl.get(call.getString("url", ""));
            if (!url.isHttps() || !url.username().isEmpty() || !url.password().isEmpty()) throw new IllegalArgumentException();
            Request.Builder request = new Request.Builder().url(url);
            JSObject headers = call.getObject("headers", new JSObject());
            for (Iterator<String> it = headers.keys(); it.hasNext();) {
                String key = it.next(); request.header(key, headers.getString(key));
            }
            String body = call.getString("body", ""), contentType = headers.optString("Content-Type", "application/json");
            if (body.length() > LIMIT) throw new IllegalArgumentException();
            request.method(method, RequestBody.create(body, MediaType.parse(contentType)));
            Call pending = http.newCall(request.build()); active.put(id, pending);
            pending.enqueue(new Callback() {
                @Override public void onFailure(Call sent, IOException e) { active.remove(id, sent); call.reject("Cloud request failed"); }
                @Override public void onResponse(Call sent, Response received) {
                    try (Response response = received) {
                        ResponseBody body = response.body();
                        if (body != null && (body.contentLength() > LIMIT || body.source().request(LIMIT + 1))) throw new IOException();
                        JSObject value = new JSObject(); value.put("status", response.code()); value.put("text", body == null ? "" : body.string()); call.resolve(value);
                    } catch (Exception error) { call.reject("Invalid cloud response"); }
                    finally { active.remove(id, sent); }
                }
            });
        } catch (Exception error) { call.reject("Invalid cloud request"); }
    }
    @PluginMethod public void cancel(PluginCall call) {
        Call pending = active.remove(call.getString("id", "")); if (pending != null) pending.cancel(); call.resolve();
    }
    @Override protected void handleOnDestroy() {
        for (Call call : active.values()) call.cancel();
        if (consent != null) consent.unregister();
        if (authorizing != null) authorizing.reject("Drive authorization cancelled");
    }
}
