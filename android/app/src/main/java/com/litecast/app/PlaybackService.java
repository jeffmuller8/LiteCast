package com.litecast.app;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.LibraryResult;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionError;
import androidx.media3.session.SessionResult;
import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * Owns the native player. Media3 runs it as a foreground service while playing, which keeps
 * audio going with the screen off or another app open, and draws the notification and
 * lock-screen controls from the session. It's also a media library (LibraryCatalog) that
 * Android Auto browses and plays from, and it records listening positions itself so time in
 * the car counts even when the app's page isn't running.
 */
public class PlaybackService extends MediaLibraryService {

    private static final long SKIP_BACK_MS = 10_000;
    private static final long SKIP_FORWARD_MS = 30_000;
    private static final long PROGRESS_SAVE_MS = 10_000;

    // Android Auto only draws buttons that carry a custom command, so the skips are sent as these
    private static final SessionCommand SKIP_BACK =
        new SessionCommand("com.litecast.app.SKIP_BACK", Bundle.EMPTY);
    private static final SessionCommand SKIP_FORWARD =
        new SessionCommand("com.litecast.app.SKIP_FORWARD", Bundle.EMPTY);

    // The running service, so the plugin can tell browsers the library changed
    private static WeakReference<PlaybackService> running = new WeakReference<>(null);

    @Nullable
    private MediaLibrarySession session;

    private final Handler handler = new Handler(Looper.getMainLooper());

    // The episode before the current one, to mark it played when the playlist moves on
    @Nullable
    private String previousMediaId;
    private final Runnable saveProgressTick = new Runnable() {
        @Override
        public void run() {
            recordProgress(false);
            if (session != null && session.getPlayer().isPlaying()) handler.postDelayed(this, PROGRESS_SAVE_MS);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();

        // Podcast hosts often redirect through tracking prefixes that switch between http and https
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setUserAgent("CastLite/1.0 (Android)");

        ExoPlayer exoPlayer = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(this, http)))
            .setAudioAttributes(
                new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(),
                /* handleAudioFocus= */ true
            )
            .setHandleAudioBecomingNoisy(true)
            // Holds CPU and Wi-Fi locks while playing so streaming continues with the screen off
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setSeekBackIncrementMs(SKIP_BACK_MS)
            .setSeekForwardIncrementMs(SKIP_FORWARD_MS)
            .build();
        Player player = new SkipPlayer(exoPlayer);

        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent openApp = PendingIntent.getActivity(
            this,
            0,
            launch,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        // Back 10s / forward 30s in place of previous / next on the notification, lock screen
        // and car screen
        CommandButton back = new CommandButton.Builder(CommandButton.ICON_SKIP_BACK_10)
            .setDisplayName("Back 10 seconds")
            .setSessionCommand(SKIP_BACK)
            .setSlots(CommandButton.SLOT_BACK)
            .build();
        CommandButton forward = new CommandButton.Builder(CommandButton.ICON_SKIP_FORWARD_30)
            .setDisplayName("Forward 30 seconds")
            .setSessionCommand(SKIP_FORWARD)
            .setSlots(CommandButton.SLOT_FORWARD)
            .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                recordProgress(false);
                handler.removeCallbacks(saveProgressTick);
                if (isPlaying) handler.postDelayed(saveProgressTick, PROGRESS_SAVE_MS);
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED) recordProgress(true);
            }

            // Moving through a playlist the car started: the finished episode counts as played,
            // and the app is told which episode is on now
            @Override
            public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && previousMediaId != null) {
                    JSONObject finished = LibraryCatalog.episode(PlaybackService.this, previousMediaId);
                    double duration = finished != null ? finished.optDouble("duration", 0) : 0;
                    ListenProgress.record(PlaybackService.this, previousMediaId, duration, true);
                    CloudProgress.schedule(PlaybackService.this, 3_000);
                }
                previousMediaId = item != null ? item.mediaId : null;
                if (item == null || reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) return;
                JSONObject ep = LibraryCatalog.episode(PlaybackService.this, item.mediaId);
                if (ep != null) {
                    NowPlaying.set(ep.toString(), NowPlaying.SOURCE_CAR);
                    ListenProgress.setLastEpisode(PlaybackService.this, ep.toString());
                }
            }
        });

        session = new MediaLibrarySession.Builder(this, player, new LibraryCallback())
            .setSessionActivity(openApp)
            .setMediaButtonPreferences(ImmutableList.of(back, forward))
            .build();
        running = new WeakReference<>(this);
    }

    @Nullable
    @Override
    public MediaLibrarySession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    /** Called when the web layer sends a new library, so the car refreshes its lists. */
    static void libraryChanged() {
        PlaybackService service = running.get();
        if (service == null) return;
        service.handler.post(() -> {
            if (service.session == null) return;
            for (String folder : new String[] {
                LibraryCatalog.IN_PROGRESS, LibraryCatalog.NEW_RELEASES, LibraryCatalog.UP_NEXT, LibraryCatalog.LIBRARY,
            }) {
                service.session.notifyChildrenChanged(folder, Integer.MAX_VALUE, null);
            }
        });
    }

    private void recordProgress(boolean completed) {
        if (session == null) return;
        Player player = session.getPlayer();
        MediaItem item = player.getCurrentMediaItem();
        if (item == null || item.mediaId.isEmpty()) return;
        double position = player.getCurrentPosition() / 1000.0;
        if (!completed && position < 1) return;
        ListenProgress.record(this, item.mediaId, position, completed);
        // To the account soon after a pause or finish, and about once a minute while playing
        CloudProgress.schedule(this, player.isPlaying() ? 60_000 : 3_000);
    }

    private boolean isOwnApp(MediaSession.ControllerInfo controller) {
        return controller.getPackageName().equals(getPackageName());
    }

    // Episodes from the car arrive as browse ids; swap in the playable item and resume where
    // it was left off
    private ListenableFuture<MediaSession.MediaItemsWithStartPosition> resolve(
        MediaSession.ControllerInfo controller,
        List<MediaItem> mediaItems,
        int startIndex,
        long startPositionMs
    ) {
        List<MediaItem> resolved = new ArrayList<>();
        for (MediaItem item : mediaItems) {
            if (item.localConfiguration != null) {
                resolved.add(item);
                continue;
            }
            MediaItem playable = LibraryCatalog.playable(this, item.mediaId);
            if (playable != null) resolved.add(playable);
        }
        if (resolved.isEmpty()) {
            return Futures.immediateFailedFuture(new IllegalArgumentException("Episode not found"));
        }
        int index = Math.max(0, Math.min(startIndex == C.INDEX_UNSET ? 0 : startIndex, resolved.size() - 1));
        MediaItem first = resolved.get(index);
        long position = startPositionMs;
        if (!isOwnApp(controller)) {
            // An episode picked in the car carries on into Up Next on its own, like in the app,
            // even when the app's page isn't running to start the next one
            if (resolved.size() == 1) resolved.addAll(LibraryCatalog.upNextAfter(this, first.mediaId));
            JSONObject ep = LibraryCatalog.episode(this, first.mediaId);
            if (ep != null) {
                NowPlaying.set(ep.toString(), NowPlaying.SOURCE_CAR);
                ListenProgress.setLastEpisode(this, ep.toString());
            }
            if (position == C.TIME_UNSET) {
                JSONObject saved = LibraryCatalog.latestPosition(this, first.mediaId);
                boolean done = saved != null && saved.optBoolean("done", false);
                position = saved != null && !done ? (long) (saved.optDouble("t", 0) * 1000) : 0;
            }
        }
        return Futures.immediateFuture(new MediaSession.MediaItemsWithStartPosition(resolved, index, position));
    }

    /**
     * Next and previous skip 30s forward and 10s back, as podcast apps do, so steering-wheel
     * and headset buttons move within the episode. Up Next still follows on when one ends.
     */
    private static final class SkipPlayer extends ForwardingPlayer {
        private static final int[] SKIP_COMMANDS = {
            COMMAND_SEEK_TO_PREVIOUS, COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
            COMMAND_SEEK_TO_NEXT, COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
        };

        SkipPlayer(Player player) {
            super(player);
        }

        @Override
        public Commands getAvailableCommands() {
            Commands commands = super.getAvailableCommands();
            if (!commands.contains(COMMAND_SEEK_BACK)) return commands;
            return commands.buildUpon().addAll(SKIP_COMMANDS).build();
        }

        @Override
        public boolean isCommandAvailable(int command) {
            return getAvailableCommands().contains(command);
        }

        @Override
        public void seekToNext() {
            seekForward();
        }

        @Override
        public void seekToNextMediaItem() {
            seekForward();
        }

        @Override
        public void seekToPrevious() {
            seekBack();
        }

        @Override
        public void seekToPreviousMediaItem() {
            seekBack();
        }
    }

    private final class LibraryCallback implements MediaLibrarySession.Callback {
        @Override
        public MediaSession.ConnectionResult onConnect(
            MediaSession session,
            MediaSession.ControllerInfo controller
        ) {
            SessionCommands commands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS
                .buildUpon()
                .add(SKIP_BACK)
                .add(SKIP_FORWARD)
                .build();
            return new MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(commands)
                .build();
        }

        @Override
        public ListenableFuture<SessionResult> onCustomCommand(
            MediaSession session,
            MediaSession.ControllerInfo controller,
            SessionCommand command,
            Bundle args
        ) {
            if (command.equals(SKIP_BACK)) {
                session.getPlayer().seekBack();
            } else if (command.equals(SKIP_FORWARD)) {
                session.getPlayer().seekForward();
            } else {
                return Futures.immediateFuture(new SessionResult(SessionError.ERROR_NOT_SUPPORTED));
            }
            return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
        }


        @NonNull
        @Override
        public ListenableFuture<LibraryResult<MediaItem>> onGetLibraryRoot(
            @NonNull MediaLibrarySession session,
            @NonNull MediaSession.ControllerInfo browser,
            @Nullable LibraryParams params
        ) {
            return Futures.immediateFuture(LibraryResult.ofItem(LibraryCatalog.root(), params));
        }

        @NonNull
        @Override
        public ListenableFuture<LibraryResult<MediaItem>> onGetItem(
            @NonNull MediaLibrarySession session,
            @NonNull MediaSession.ControllerInfo browser,
            @NonNull String mediaId
        ) {
            MediaItem item = LibraryCatalog.item(PlaybackService.this, mediaId);
            return Futures.immediateFuture(
                item != null ? LibraryResult.ofItem(item, null) : LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE)
            );
        }

        @NonNull
        @Override
        public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetChildren(
            @NonNull MediaLibrarySession session,
            @NonNull MediaSession.ControllerInfo browser,
            @NonNull String parentId,
            int page,
            int pageSize,
            @Nullable LibraryParams params
        ) {
            List<MediaItem> all = LibraryCatalog.children(PlaybackService.this, parentId);
            int from = Math.min(all.size(), Math.max(0, page) * Math.max(1, pageSize));
            int to = Math.min(all.size(), from + Math.max(1, pageSize));
            return Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.copyOf(all.subList(from, to)), params));
        }

        @NonNull
        @Override
        public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onSetMediaItems(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller,
            @NonNull List<MediaItem> mediaItems,
            int startIndex,
            long startPositionMs
        ) {
            return resolve(controller, mediaItems, startIndex, startPositionMs);
        }

        @NonNull
        @Override
        public ListenableFuture<List<MediaItem>> onAddMediaItems(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller,
            @NonNull List<MediaItem> mediaItems
        ) {
            List<MediaItem> resolved = new ArrayList<>();
            for (MediaItem item : mediaItems) {
                MediaItem playable = item.localConfiguration != null ? item : LibraryCatalog.playable(PlaybackService.this, item.mediaId);
                if (playable != null) resolved.add(playable);
            }
            return Futures.immediateFuture(resolved);
        }

        // "Play" in the car with nothing loaded: pick up the last episode where it was left off
        @NonNull
        @Override
        public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onPlaybackResumption(
            @NonNull MediaSession mediaSession,
            @NonNull MediaSession.ControllerInfo controller
        ) {
            String last = ListenProgress.lastEpisode(PlaybackService.this);
            try {
                if (last == null) throw new IllegalStateException("Nothing played yet");
                JSONObject ep = new JSONObject(last);
                JSONObject saved = LibraryCatalog.latestPosition(PlaybackService.this, ep.optString("id"));
                long position = saved != null && !saved.optBoolean("done", false) ? (long) (saved.optDouble("t", 0) * 1000) : 0;
                NowPlaying.set(last, NowPlaying.SOURCE_CAR);
                List<MediaItem> items = new ArrayList<>();
                items.add(LibraryCatalog.playable(ep));
                items.addAll(LibraryCatalog.upNextAfter(PlaybackService.this, ep.optString("id")));
                return Futures.immediateFuture(new MediaSession.MediaItemsWithStartPosition(items, 0, position));
            } catch (Exception e) {
                return Futures.immediateFailedFuture(e);
            }
        }
    }

    // Swiping the app away keeps an episode that's playing going; otherwise shut down
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        Player player = session != null ? session.getPlayer() : null;
        if (player == null
            || !player.getPlayWhenReady()
            || player.getMediaItemCount() == 0
            || player.getPlaybackState() == Player.STATE_ENDED) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        recordProgress(false);
        if (session != null) {
            session.getPlayer().release();
            session.release();
            session = null;
        }
        super.onDestroy();
    }
}
