package com.litecast.app;

import androidx.annotation.Nullable;

/**
 * Which episode the player holds and who loaded it: the app (LiteCastAudioPlugin) or a car or
 * other controller browsing the library (PlaybackService). The web layer adopts episodes it
 * didn't load itself, so the app shows what's playing in the car.
 */
final class NowPlaying {

    static final String SOURCE_APP = "app";
    static final String SOURCE_CAR = "car";

    @Nullable
    private static String episodeJson;

    private static String source = SOURCE_APP;
    private static int seq = 0;

    private NowPlaying() {}

    static synchronized void set(@Nullable String json, String from) {
        episodeJson = json;
        source = from;
        seq++;
    }

    @Nullable
    static synchronized String episodeJson() {
        return episodeJson;
    }

    static synchronized String source() {
        return source;
    }

    static synchronized int seq() {
        return seq;
    }
}
