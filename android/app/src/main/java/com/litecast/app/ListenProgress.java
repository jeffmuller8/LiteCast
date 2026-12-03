package com.litecast.app;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.Nullable;
import java.time.Instant;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Listening positions the player records itself, so listening in the car counts even when the
 * app's page isn't running. The web layer takes them (LiteCastAudio.takeProgress) and saves
 * them like its own, and CloudProgress uploads them to the account directly in case the page
 * isn't opened for a while. Also remembers the last episode, for "resume" from the car.
 */
final class ListenProgress {

    private static final String PREFS = "listen_progress";
    private static final String LAST_EPISODE = "__last_episode";

    private ListenProgress() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static synchronized void record(Context context, String episodeId, double position, boolean completed) {
        try {
            JSONObject entry = new JSONObject()
                .put("t", position)
                .put("done", completed)
                .put("at", Instant.now().toString());
            prefs(context).edit().putString(episodeId, entry.toString()).apply();
        } catch (JSONException ignored) {
            // Not reachable with these values
        }
    }

    /** Recorded positions not yet uploaded to the account: episodeId -> {t, done, at}. */
    static synchronized Map<String, JSONObject> pendingUpload(Context context) {
        Map<String, JSONObject> pending = new java.util.HashMap<>();
        for (Map.Entry<String, ?> e : prefs(context).getAll().entrySet()) {
            if (e.getKey().equals(LAST_EPISODE)) continue;
            try {
                JSONObject saved = new JSONObject(String.valueOf(e.getValue()));
                if (!saved.optBoolean("up", false)) pending.put(e.getKey(), saved);
            } catch (JSONException ignored) {
                // Unreadable; take() drops it
            }
        }
        return pending;
    }

    /** Marks a position as uploaded, unless a newer one was recorded since. */
    static synchronized void markUploaded(Context context, String episodeId, String at) {
        JSONObject saved = get(context, episodeId);
        if (saved == null || !saved.optString("at").equals(at)) return;
        try {
            prefs(context).edit().putString(episodeId, saved.put("up", true).toString()).apply();
        } catch (JSONException ignored) {
            // Not reachable
        }
    }

    /** {t, done, at} for an episode, or null. */
    @Nullable
    static JSONObject get(Context context, String episodeId) {
        String saved = prefs(context).getString(episodeId, null);
        try {
            return saved != null ? new JSONObject(saved) : null;
        } catch (JSONException e) {
            return null;
        }
    }

    /** All recorded positions as [{episodeId, position, completed, at}], clearing them. */
    static synchronized JSONArray take(Context context) {
        SharedPreferences prefs = prefs(context);
        JSONArray entries = new JSONArray();
        SharedPreferences.Editor editor = prefs.edit();
        for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) {
            if (e.getKey().equals(LAST_EPISODE)) continue;
            try {
                JSONObject saved = new JSONObject(String.valueOf(e.getValue()));
                entries.put(
                    new JSONObject()
                        .put("episodeId", e.getKey())
                        .put("position", saved.optDouble("t", 0))
                        .put("completed", saved.optBoolean("done", false))
                        .put("at", saved.optString("at", ""))
                );
            } catch (JSONException ignored) {
                // Drop an unreadable entry
            }
            editor.remove(e.getKey());
        }
        editor.apply();
        return entries;
    }

    static void setLastEpisode(Context context, String episodeJson) {
        prefs(context).edit().putString(LAST_EPISODE, episodeJson).apply();
    }

    @Nullable
    static String lastEpisode(Context context) {
        return prefs(context).getString(LAST_EPISODE, null);
    }
}
