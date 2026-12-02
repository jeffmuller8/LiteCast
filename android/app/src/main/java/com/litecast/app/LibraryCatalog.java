package com.litecast.app;

import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import androidx.annotation.Nullable;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.session.MediaConstants;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What Android Auto (or any media browser) can browse: In Progress, New Releases, Up Next and the
 * Library, as the web layer last described them (src/lib/car-library.ts), plus everyone's
 * listening positions. Saved to files so the car can browse while the app's page isn't running.
 */
final class LibraryCatalog {

    static final String ROOT = "root";
    static final String IN_PROGRESS = "inprogress";
    static final String NEW_RELEASES = "new";
    static final String UP_NEXT = "queue";
    static final String LIBRARY = "library";
    static final String PODCAST_PREFIX = "podcast/";
    static final String EPISODE_PREFIX = "ep/";

    private static final String LIBRARY_FILE = "car_library.json";
    private static final String POSITIONS_FILE = "car_positions.json";

    private static JSONObject library;
    private static JSONObject positions;
    private static Map<String, JSONObject> episodesById;
    private static Set<String> artworkUrls;

    private LibraryCatalog() {}

    // MARK: Storage

    static synchronized void saveLibrary(Context context, String json) throws JSONException {
        library = new JSONObject(json);
        index();
        write(context, LIBRARY_FILE, json);
    }

    static synchronized void savePositions(Context context, String json) throws JSONException {
        positions = new JSONObject(json);
        write(context, POSITIONS_FILE, json);
    }

    private static void write(Context context, String name, String json) {
        try (FileOutputStream out = new FileOutputStream(new File(context.getFilesDir(), name))) {
            out.write(json.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            // Browsing falls back to what's in memory
        }
    }

    private static JSONObject read(Context context, String name) {
        try {
            File file = new File(context.getFilesDir(), name);
            if (!file.exists()) return new JSONObject();
            return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static synchronized void ensureLoaded(Context context) {
        if (library == null) {
            library = read(context, LIBRARY_FILE);
            index();
        }
        if (positions == null) positions = read(context, POSITIONS_FILE);
    }

    private static void index() {
        episodesById = new HashMap<>();
        artworkUrls = new HashSet<>();
        JSONObject sections = library.optJSONObject("sections");
        if (sections != null) {
            for (String key : new String[] { IN_PROGRESS, NEW_RELEASES, UP_NEXT }) {
                indexEpisodes(sections.optJSONArray(key));
            }
        }
        JSONArray podcasts = library.optJSONArray("podcasts");
        if (podcasts != null) {
            for (int i = 0; i < podcasts.length(); i++) {
                JSONObject podcast = podcasts.optJSONObject(i);
                if (podcast == null) continue;
                artworkUrls.add(podcast.optString("artworkUrl"));
                indexEpisodes(podcast.optJSONArray("episodes"));
            }
        }
    }

    private static void indexEpisodes(@Nullable JSONArray episodes) {
        if (episodes == null) return;
        for (int i = 0; i < episodes.length(); i++) {
            JSONObject ep = episodes.optJSONObject(i);
            if (ep == null) continue;
            episodesById.put(ep.optString("id"), ep);
            artworkUrls.add(ep.optString("podcastArtworkUrl"));
        }
    }

    /** Whether the artwork provider may fetch this URL (only artwork the library uses). */
    static synchronized boolean isKnownArtwork(Context context, String url) {
        ensureLoaded(context);
        return !url.isEmpty() && artworkUrls.contains(url);
    }

    // MARK: Lookups

    @Nullable
    static synchronized JSONObject episode(Context context, String episodeId) {
        ensureLoaded(context);
        return episodesById.get(episodeId);
    }

    /** {t, done, at} from the web layer's saved progress, or null. */
    @Nullable
    static synchronized JSONObject webPosition(Context context, String episodeId) {
        ensureLoaded(context);
        return positions.optJSONObject(episodeId);
    }

    /** The newer of the web layer's saved position and the player's own record. */
    @Nullable
    static JSONObject latestPosition(Context context, String episodeId) {
        JSONObject web = webPosition(context, episodeId);
        JSONObject own = ListenProgress.get(context, episodeId);
        if (web == null) return own;
        if (own == null) return web;
        return own.optString("at").compareTo(web.optString("at")) > 0 ? own : web;
    }

    // MARK: Browse tree

    static MediaItem root() {
        return folder(ROOT, "Cast Lite", null, false);
    }

    @Nullable
    static synchronized MediaItem item(Context context, String mediaId) {
        ensureLoaded(context);
        switch (mediaId) {
            case ROOT:
                return root();
            case IN_PROGRESS:
                return folder(IN_PROGRESS, "In Progress", null, false);
            case NEW_RELEASES:
                return folder(NEW_RELEASES, "New Releases", null, false);
            case UP_NEXT:
                return folder(UP_NEXT, "Up Next", null, false);
            case LIBRARY:
                return folder(LIBRARY, "Library", null, true);
            default:
                break;
        }
        if (mediaId.startsWith(PODCAST_PREFIX)) {
            JSONObject podcast = podcast(mediaId.substring(PODCAST_PREFIX.length()));
            return podcast != null ? podcastFolder(podcast) : null;
        }
        String id = mediaId.startsWith(EPISODE_PREFIX) ? mediaId.substring(EPISODE_PREFIX.length()) : mediaId;
        JSONObject ep = episodesById.get(id);
        return ep != null ? browseEpisode(context, ep) : null;
    }

    static synchronized List<MediaItem> children(Context context, String parentId) {
        ensureLoaded(context);
        List<MediaItem> items = new ArrayList<>();
        JSONObject sections = library.optJSONObject("sections");
        switch (parentId) {
            case ROOT:
                // Android Auto shows up to four top-level folders as tabs
                items.add(item(context, IN_PROGRESS));
                items.add(item(context, NEW_RELEASES));
                items.add(item(context, UP_NEXT));
                items.add(item(context, LIBRARY));
                return items;
            case IN_PROGRESS:
            case NEW_RELEASES:
            case UP_NEXT:
                addEpisodes(context, items, sections != null ? sections.optJSONArray(parentId) : null);
                return items;
            case LIBRARY: {
                JSONArray podcasts = library.optJSONArray("podcasts");
                if (podcasts != null) {
                    for (int i = 0; i < podcasts.length(); i++) {
                        JSONObject podcast = podcasts.optJSONObject(i);
                        if (podcast != null) items.add(podcastFolder(podcast));
                    }
                }
                return items;
            }
            default:
                break;
        }
        if (parentId.startsWith(PODCAST_PREFIX)) {
            JSONObject podcast = podcast(parentId.substring(PODCAST_PREFIX.length()));
            if (podcast != null) addEpisodes(context, items, podcast.optJSONArray("episodes"));
        }
        return items;
    }

    @Nullable
    private static JSONObject podcast(String podcastId) {
        JSONArray podcasts = library.optJSONArray("podcasts");
        if (podcasts == null) return null;
        for (int i = 0; i < podcasts.length(); i++) {
            JSONObject podcast = podcasts.optJSONObject(i);
            if (podcast != null && podcast.optString("id").equals(podcastId)) return podcast;
        }
        return null;
    }

    private static void addEpisodes(Context context, List<MediaItem> items, @Nullable JSONArray episodes) {
        if (episodes == null) return;
        for (int i = 0; i < episodes.length(); i++) {
            JSONObject ep = episodes.optJSONObject(i);
            if (ep != null) items.add(browseEpisode(context, ep));
        }
    }

    private static MediaItem folder(String id, String title, @Nullable String artworkUrl, boolean gridChildren) {
        Bundle extras = new Bundle();
        if (gridChildren) {
            extras.putInt(MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE, MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM);
        }
        MediaMetadata.Builder metadata = new MediaMetadata.Builder()
            .setTitle(title)
            .setIsBrowsable(true)
            .setIsPlayable(false)
            .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_PODCASTS)
            .setExtras(extras);
        if (artworkUrl != null && !artworkUrl.isEmpty()) metadata.setArtworkUri(ArtworkProvider.uriFor(artworkUrl));
        return new MediaItem.Builder().setMediaId(id).setMediaMetadata(metadata.build()).build();
    }

    private static MediaItem podcastFolder(JSONObject podcast) {
        MediaItem folder = folder(
            PODCAST_PREFIX + podcast.optString("id"),
            podcast.optString("title"),
            podcast.optString("artworkUrl"),
            false
        );
        MediaMetadata metadata = folder.mediaMetadata.buildUpon()
            .setArtist(podcast.optString("author"))
            .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST)
            .build();
        return folder.buildUpon().setMediaMetadata(metadata).build();
    }

    // A browse row: Auto shows the played / in progress state and how far along
    private static MediaItem browseEpisode(Context context, JSONObject ep) {
        String id = ep.optString("id");
        Bundle extras = new Bundle();
        JSONObject position = latestPosition(context, id);
        double duration = ep.optDouble("duration", 0);
        if (position != null && position.optBoolean("done", false)) {
            extras.putInt(MediaConstants.EXTRAS_KEY_COMPLETION_STATUS, MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_FULLY_PLAYED);
        } else if (position != null && position.optDouble("t", 0) > 0) {
            extras.putInt(MediaConstants.EXTRAS_KEY_COMPLETION_STATUS, MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_PARTIALLY_PLAYED);
            if (duration > 0) {
                extras.putDouble(MediaConstants.EXTRAS_KEY_COMPLETION_PERCENTAGE, Math.min(1.0, position.optDouble("t", 0) / duration));
            }
        } else {
            extras.putInt(MediaConstants.EXTRAS_KEY_COMPLETION_STATUS, MediaConstants.EXTRAS_VALUE_COMPLETION_STATUS_NOT_PLAYED);
        }
        MediaMetadata.Builder metadata = new MediaMetadata.Builder()
            .setTitle(ep.optString("title"))
            .setArtist(ep.optString("podcastTitle"))
            .setIsBrowsable(false)
            .setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE)
            .setExtras(extras);
        if (duration > 0) metadata.setDurationMs((long) (duration * 1000));
        String artwork = ep.optString("podcastArtworkUrl");
        if (!artwork.isEmpty()) metadata.setArtworkUri(ArtworkProvider.uriFor(artwork));
        return new MediaItem.Builder().setMediaId(EPISODE_PREFIX + id).setMediaMetadata(metadata.build()).build();
    }

    /**
     * What plays after an episode, as in the app: the Up Next episodes after it if it's queued,
     * otherwise the whole queue.
     */
    static synchronized List<MediaItem> upNextAfter(Context context, String episodeId) {
        ensureLoaded(context);
        List<MediaItem> items = new ArrayList<>();
        JSONObject sections = library.optJSONObject("sections");
        JSONArray queue = sections != null ? sections.optJSONArray(UP_NEXT) : null;
        if (queue == null) return items;
        int start = 0;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject ep = queue.optJSONObject(i);
            if (ep != null && ep.optString("id").equals(episodeId)) {
                start = i + 1;
                break;
            }
        }
        for (int i = start; i < queue.length(); i++) {
            JSONObject ep = queue.optJSONObject(i);
            if (ep != null && !ep.optString("id").equals(episodeId)) items.add(playable(ep));
        }
        return items;
    }

    /** The item to actually play for an episode: its audio URL and web-loadable artwork. */
    @Nullable
    static MediaItem playable(Context context, String mediaId) {
        String id = mediaId.startsWith(EPISODE_PREFIX) ? mediaId.substring(EPISODE_PREFIX.length()) : mediaId;
        JSONObject ep = episode(context, id);
        return ep != null ? playable(ep) : null;
    }

    static MediaItem playable(JSONObject ep) {
        MediaMetadata.Builder metadata = new MediaMetadata.Builder()
            .setTitle(ep.optString("title"))
            .setArtist(ep.optString("podcastTitle"))
            .setAlbumTitle("Cast Lite")
            .setIsBrowsable(false)
            .setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_PODCAST_EPISODE);
        String artwork = ep.optString("podcastArtworkUrl");
        if (!artwork.isEmpty()) metadata.setArtworkUri(Uri.parse(artwork));
        return new MediaItem.Builder()
            .setMediaId(ep.optString("id"))
            .setUri(ep.optString("audioUrl"))
            .setMediaMetadata(metadata.build())
            .build();
    }
}
