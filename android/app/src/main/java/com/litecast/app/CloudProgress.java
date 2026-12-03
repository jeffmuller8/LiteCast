package com.litecast.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import androidx.annotation.Nullable;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Uploads positions the player recorded (ListenProgress) straight to the signed-in account's
 * Firestore document, so listening in the car shows up on other devices without opening the
 * app on the phone. The page hands over its Firebase sign-in (LiteCastAudio.setSyncAccount);
 * this uses the Firestore REST API with it and merges like the page does: the newest
 * position per episode wins.
 */
final class CloudProgress {

    private static final String TAG = "CloudProgress";
    private static final String PREFS = "cloud_sync";
    private static final String REFERER = "https://app.castlite.app/";

    private static final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor();

    @Nullable
    private static ScheduledFuture<?> pending;

    private static long pendingAt;

    @Nullable
    private static String idToken;

    private static long idTokenExpires;

    private CloudProgress() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** The account to upload to, or null (signed out) to stop. */
    static synchronized void setAccount(Context context, @Nullable JSONObject account) {
        SharedPreferences.Editor editor = prefs(context).edit().clear();
        if (account != null) {
            editor
                .putString("apiKey", account.optString("apiKey"))
                .putString("projectId", account.optString("projectId"))
                .putString("uid", account.optString("uid"))
                .putString("refreshToken", account.optString("refreshToken"));
        }
        editor.apply();
        idToken = null;
        idTokenExpires = 0;
        if (account != null) schedule(context, 2_000);
    }

    /** Uploads within delayMs; an upload already due sooner stays as it is. */
    static synchronized void schedule(Context context, long delayMs) {
        Context app = context.getApplicationContext();
        long at = System.currentTimeMillis() + delayMs;
        if (pending != null && !pending.isDone() && pendingAt <= at) return;
        if (pending != null) pending.cancel(false);
        pendingAt = at;
        pending = executor.schedule(() -> upload(app), delayMs, TimeUnit.MILLISECONDS);
    }

    // Executor thread only
    private static void upload(Context context) {
        SharedPreferences account = prefs(context);
        String projectId = account.getString("projectId", "");
        String uid = account.getString("uid", "");
        if (projectId.isEmpty() || uid.isEmpty()) return;
        Map<String, JSONObject> positions = ListenProgress.pendingUpload(context);
        if (positions.isEmpty()) return;

        String docUrl =
            "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/(default)/documents/users/" + uid;
        try {
            String token = token(context);
            // Retry once if another device saved in between
            for (int attempt = 0; attempt < 2; attempt++) {
                Response got = request("GET", docUrl + "?mask.fieldPaths=playbackProgress&mask.fieldPaths=episodes", token, null);
                if (got.code == 404) return; // Not set up by the page yet
                if (got.code != 200) throw new IOException("Read failed: " + got.code + " " + got.body);
                JSONObject doc = new JSONObject(got.body);
                JSONObject fields = doc.optJSONObject("fields");
                JSONObject patchFields = merge(context, fields != null ? fields : new JSONObject(), positions);
                if (patchFields == null) break; // The account already has these or newer

                String url = docUrl
                    + "?updateMask.fieldPaths=playbackProgress&updateMask.fieldPaths=episodes&updateMask.fieldPaths=updatedAt"
                    + "&currentDocument.updateTime=" + URLEncoder.encode(doc.optString("updateTime"), "UTF-8");
                Response put = request("PATCH", url, token, new JSONObject().put("fields", patchFields).toString());
                if (put.code == 200) break;
                if (put.code == 400 && put.body.contains("FAILED_PRECONDITION") && attempt == 0) continue;
                throw new IOException("Save failed: " + put.code + " " + put.body);
            }
            for (Map.Entry<String, JSONObject> e : positions.entrySet()) {
                ListenProgress.markUploaded(context, e.getKey(), e.getValue().optString("at"));
            }
            Log.i(TAG, "Uploaded " + positions.size() + " listening position(s)");
        } catch (Exception e) {
            Log.w(TAG, "Upload failed; will retry", e);
            schedule(context, 5 * 60_000);
        }
    }

    /**
     * The document's playbackProgress and episodes with these positions merged in (newest wins),
     * plus updatedAt, as Firestore fields; null if nothing changes.
     */
    @Nullable
    private static JSONObject merge(Context context, JSONObject fields, Map<String, JSONObject> positions)
        throws JSONException {
        JSONArray progress = arrayValues(fields.optJSONObject("playbackProgress"));
        JSONArray episodes = arrayValues(fields.optJSONObject("episodes"));
        Set<String> handled = new HashSet<>();
        boolean changed = false;

        JSONArray mergedProgress = new JSONArray();
        for (int i = 0; i < progress.length(); i++) {
            JSONObject value = progress.getJSONObject(i);
            JSONObject entry = value.optJSONObject("mapValue");
            JSONObject entryFields = entry != null ? entry.optJSONObject("fields") : null;
            String id = string(entryFields, "episodeId");
            JSONObject mine = id != null ? positions.get(id) : null;
            if (mine != null) {
                handled.add(id);
                String theirs = string(entryFields, "updatedAt");
                if (theirs == null || mine.optString("at").compareTo(theirs) > 0) {
                    value = progressValue(id, mine);
                    changed = true;
                }
            }
            mergedProgress.put(value);
        }
        for (Map.Entry<String, JSONObject> e : positions.entrySet()) {
            if (handled.contains(e.getKey())) continue;
            mergedProgress.put(progressValue(e.getKey(), e.getValue()));
            changed = true;
        }
        if (!changed) return null;

        // Other devices list an unfinished episode under In Progress only if they know it, so
        // add ones the account doesn't have (the page's cloud copy keeps the same few fields)
        Set<String> known = new HashSet<>();
        for (int i = 0; i < episodes.length(); i++) {
            JSONObject entry = episodes.getJSONObject(i).optJSONObject("mapValue");
            String id = string(entry != null ? entry.optJSONObject("fields") : null, "id");
            if (id != null) known.add(id);
        }
        for (Map.Entry<String, JSONObject> e : positions.entrySet()) {
            if (known.contains(e.getKey()) || e.getValue().optBoolean("done", false)) continue;
            JSONObject ep = LibraryCatalog.episode(context, e.getKey());
            if (ep != null) episodes.put(episodeValue(ep));
        }

        return new JSONObject()
            .put("playbackProgress", new JSONObject().put("arrayValue", new JSONObject().put("values", mergedProgress)))
            .put("episodes", new JSONObject().put("arrayValue", new JSONObject().put("values", episodes)))
            .put("updatedAt", str(Instant.now().toString()));
    }

    private static JSONArray arrayValues(@Nullable JSONObject field) {
        JSONObject array = field != null ? field.optJSONObject("arrayValue") : null;
        JSONArray values = array != null ? array.optJSONArray("values") : null;
        return values != null ? values : new JSONArray();
    }

    @Nullable
    private static String string(@Nullable JSONObject fields, String name) {
        JSONObject value = fields != null ? fields.optJSONObject(name) : null;
        return value != null && value.has("stringValue") ? value.optString("stringValue") : null;
    }

    private static JSONObject str(String s) throws JSONException {
        return new JSONObject().put("stringValue", s);
    }

    private static JSONObject num(double d) throws JSONException {
        return new JSONObject().put("doubleValue", d);
    }

    private static JSONObject map(JSONObject fields) throws JSONException {
        return new JSONObject().put("mapValue", new JSONObject().put("fields", fields));
    }

    private static JSONObject progressValue(String episodeId, JSONObject position) throws JSONException {
        return map(
            new JSONObject()
                .put("episodeId", str(episodeId))
                .put("currentTime", num(position.optDouble("t", 0)))
                .put("completed", new JSONObject().put("booleanValue", position.optBoolean("done", false)))
                .put("updatedAt", str(position.optString("at")))
        );
    }

    private static JSONObject episodeValue(JSONObject ep) throws JSONException {
        return map(
            new JSONObject()
                .put("id", str(ep.optString("id")))
                .put("podcastId", str(ep.optString("podcastId")))
                .put("title", str(ep.optString("title")))
                .put("description", str(""))
                .put("audioUrl", str(ep.optString("audioUrl")))
                .put("duration", num(ep.optDouble("duration", 0)))
                .put("publishedAt", str(ep.optString("publishedAt")))
                .put("podcastTitle", str(ep.optString("podcastTitle")))
                .put("podcastArtworkUrl", str(ep.optString("podcastArtworkUrl")))
        );
    }

    // A Firebase ID token for the account, refreshed from the saved refresh token when needed
    private static String token(Context context) throws IOException, JSONException {
        if (idToken != null && System.currentTimeMillis() < idTokenExpires) return idToken;
        SharedPreferences account = prefs(context);
        String body = "grant_type=refresh_token&refresh_token="
            + URLEncoder.encode(account.getString("refreshToken", ""), "UTF-8");
        Response res = request(
            "POST",
            "https://securetoken.googleapis.com/v1/token?key=" + URLEncoder.encode(account.getString("apiKey", ""), "UTF-8"),
            null,
            body
        );
        if (res.code != 200) throw new IOException("Sign-in refresh failed: " + res.code + " " + res.body);
        JSONObject json = new JSONObject(res.body);
        idToken = json.getString("id_token");
        idTokenExpires = System.currentTimeMillis() + (json.optLong("expires_in", 3600) - 300) * 1000;
        String refresh = json.optString("refresh_token", "");
        if (!refresh.isEmpty()) account.edit().putString("refreshToken", refresh).apply();
        return idToken;
    }

    private static final class Response {
        final int code;
        final String body;

        Response(int code, String body) {
            this.code = code;
            this.body = body;
        }
    }

    private static Response request(String method, String url, @Nullable String token, @Nullable String body)
        throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            // HttpURLConnection has no PATCH; Google APIs accept it through this override
            conn.setRequestMethod(method.equals("PATCH") ? "POST" : method);
            if (method.equals("PATCH")) conn.setRequestProperty("X-HTTP-Method-Override", "PATCH");
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(20_000);
            // The web API key may only accept requests from the site
            conn.setRequestProperty("Referer", REFERER);
            if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty(
                    "Content-Type",
                    token == null ? "application/x-www-form-urlencoded" : "application/json; charset=utf-8"
                );
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int code = conn.getResponseCode();
            InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            return new Response(code, in != null ? read(in) : "");
        } finally {
            conn.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        try (InputStream stream = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = stream.read(buffer)) != -1) out.write(buffer, 0, n);
            return out.toString("UTF-8");
        }
    }
}
