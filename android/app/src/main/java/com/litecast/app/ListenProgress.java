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
 * them like its own. Also remembers the last episode, for "resume" from the car.
 */
final class ListenProgress {

    private static final String PREFS = "listen_progress";
    private static final String LAST_EPISODE = "__last_episode";

    private ListenProgress() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void record(Context context, String episodeId, double position, boolean completed) {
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
