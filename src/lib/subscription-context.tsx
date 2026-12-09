"use client";

import { createContext, useContext, useState, useEffect, ReactNode, useCallback, useRef, useMemo } from "react";
import { deleteDoc, doc, setDoc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import { useAuth } from "./auth-context";
import { isAndroidApp, setCarLibrary, setCarSyncAccount } from "./native-audio";

// Device preferences kept when an account is deleted; every other "litecast-" key is library data
const DEVICE_SETTING_KEYS = new Set(["litecast-theme-choice", "litecast-keep-screen-on", "litecast-mini-player-minimized"]);

export interface Podcast {
  id: string;
  title: string;
  author: string;
  description: string;
  artworkUrl: string;
  feedUrl: string;
  subscribedAt?: string; // ISO time; compared against unsubscribe times when syncing devices
  isPrivate?: boolean; // added from a private link; its feed is never sent to Podcast Index
}

export interface Episode {
  id: string;
  podcastId: string;
  title: string;
  description: string;
  audioUrl: string;
  duration: number;
  publishedAt: string;
  podcastTitle: string;
  podcastArtworkUrl: string;
  transcriptUrl?: string;
}

export interface PlaybackProgress {
  episodeId: string;
  currentTime: number;
  completed: boolean;
  updatedAt?: string; // ISO time of the last save; the newest wins when devices merge
}

export interface ListeningStats {
  podcastId: string;
  playCount: number;
  totalTimeListened: number; // in seconds
  lastPlayedAt: string;
}

interface UserData {
  podcasts: Podcast[];
  episodes: Episode[];
  playbackProgress: PlaybackProgress[];
  bookmarkedEpisodeIds: string[];
  pinnedPodcastIds: string[];
  listeningStats: ListeningStats[];
  unsubscribedAt?: UnsubscribeLog;
}

// podcastId -> ISO time it was last unsubscribed, so removals sync across devices
type UnsubscribeLog = Record<string, string>;

interface SubscriptionContextType {
  podcasts: Podcast[];
  episodes: Episode[];
  playbackProgress: PlaybackProgress[];
  // Saved position for an episode, if any (quick lookup for episode lists)
  getProgress: (episodeId: string) => PlaybackProgress | undefined;
  bookmarkedEpisodeIds: string[];
  pinnedPodcastIds: string[];
  listeningStats: ListeningStats[];
  isHydrated: boolean;
  // Checks every subscribed feed for new episodes now
  refreshEpisodes: () => Promise<FeedRefreshResult>;
  isRefreshingFeeds: boolean;
  /** Permanently deletes the signed-in account and its data, clears this device's library and
   *  reloads. Asks Google to confirm it's you first (rejects with ReauthCancelledError if not). */
  deleteAccount: () => Promise<void>;
  subscribe: (podcast: Podcast, feedUrl: string) => Promise<boolean>;
  unsubscribe: (podcastId: string) => void;
  isSubscribed: (podcastId: string) => boolean;
  getNewReleases: (sortBy?: NewReleasesSortOption) => Episode[];
  getNewEpisodeCount: (podcastId: string) => number;
  getSortedPodcasts: (sortBy: NewReleasesSortOption) => Podcast[];
  getInProgressEpisodes: () => (Episode & { progress: number })[];
  getBookmarkedEpisodes: () => Episode[];
  updateProgress: (episodeId: string, currentTime: number, completed: boolean) => void;
  toggleBookmark: (episodeId: string) => void;
  isBookmarked: (episodeId: string) => boolean;
  fetchAllEpisodes: (podcastId: string) => Promise<{ added: number; total: number }>;
  togglePin: (podcastId: string) => void;
  isPinned: (podcastId: string) => boolean;
  recordPlay: (podcastId: string, duration: number) => void;
  getListeningStats: (podcastId: string) => ListeningStats | undefined;
}

export interface FeedRefreshResult {
  checked: number; // podcasts checked
  added: number; // new episodes found
}

export type NewReleasesSortOption = "newest" | "pinned" | "most-listened" | "oldest" | "a-z";

const SubscriptionContext = createContext<SubscriptionContextType | null>(null);

// An episode as returned by /api/feed/episodes
interface FeedEpisode {
  id?: string;
  title: string;
  description?: string;
  audioUrl?: string;
  duration?: number;
  publishedAt?: string;
  transcriptUrl?: string;
}

// Episodes API URL for a feed; private feeds are read directly, never via Podcast Index
function episodesApiUrl(feedUrl: string, isPrivate?: boolean, limit?: string): string {
  let url = `/api/feed/episodes?url=${encodeURIComponent(feedUrl)}`;
  if (isPrivate) url += "&private=1";
  if (limit) url += `&limit=${limit}`;
  return url;
}

// Maps an episode from /api/feed/episodes onto our Episode shape
function toEpisode(ep: FeedEpisode, podcast: Podcast): Episode {
  return {
    id: ep.id || `${podcast.id}-${ep.title}`,
    podcastId: podcast.id,
    title: ep.title,
    description: ep.description || "",
    audioUrl: ep.audioUrl || "",
    duration: ep.duration || 0,
    publishedAt: ep.publishedAt || new Date().toISOString(),
    podcastTitle: podcast.title,
    podcastArtworkUrl: podcast.artworkUrl,
    transcriptUrl: ep.transcriptUrl,
  };
}

// How many feeds to refresh at once
const FEED_REFRESH_CONCURRENCY = 4;
// Feeds are checked again when the app is in the foreground and this long has passed
const FEED_REFRESH_INTERVAL_MS = 15 * 60_000;

// This device's saved copy (localStorage), the first thing shown on load
function readLocalData(): UserData {
  const read = <T,>(key: string, fallback: T): T => {
    try {
      const saved = localStorage.getItem(key);
      return saved ? (JSON.parse(saved) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    podcasts: read("litecast-podcasts", []),
    episodes: read("litecast-episodes", []),
    playbackProgress: read("litecast-progress", []),
    bookmarkedEpisodeIds: read("litecast-bookmarks", []),
    pinnedPodcastIds: read("litecast-pinned", []),
    listeningStats: read("litecast-listening-stats", []),
    unsubscribedAt: read("litecast-unsubscribed", {}),
  };
}

// Merges listening positions from two devices, keeping the most recently saved one
// per episode. Returns `current` itself when nothing changes, so React skips a re-render.
function mergeProgress(current: PlaybackProgress[], incoming: PlaybackProgress[] = []): PlaybackProgress[] {
  const byId = new Map(current.map((p) => [p.episodeId, p]));
  let changed = false;
  for (const p of incoming) {
    const existing = byId.get(p.episodeId);
    if (!existing || (p.updatedAt ?? "") > (existing.updatedAt ?? "")) {
      byId.set(p.episodeId, p);
      changed = true;
    }
  }
  return changed ? Array.from(byId.values()) : current;
}

// Combines two unsubscribe logs, keeping the latest time for each podcast
function mergeUnsubscribeLogs(a: UnsubscribeLog = {}, b: UnsubscribeLog = {}): UnsubscribeLog {
  const merged = { ...a };
  for (const [id, time] of Object.entries(b)) {
    if (!merged[id] || time > merged[id]) merged[id] = time;
  }
  return merged;
}

// A podcast is gone if it was unsubscribed after it was (last) subscribed.
// Podcasts saved before subscribedAt existed count as subscribed at the epoch.
function wasUnsubscribed(podcast: Podcast, log: UnsubscribeLog): boolean {
  const removedAt = log[podcast.id];
  return !!removedAt && (podcast.subscribedAt ?? "") < removedAt;
}

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, reauthenticate, deleteSignIn } = useAuth();
  // Set while an account is being deleted, so a pending save can't recreate its data
  const cloudSavesBlockedRef = useRef(false);
  const [podcasts, setPodcasts] = useState<Podcast[]>([]);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [playbackProgress, setPlaybackProgress] = useState<PlaybackProgress[]>([]);
  const [bookmarkedEpisodeIds, setBookmarkedEpisodeIds] = useState<string[]>([]);
  const [pinnedPodcastIds, setPinnedPodcastIds] = useState<string[]>([]);
  const [listeningStats, setListeningStats] = useState<ListeningStats[]>([]);
  const [unsubscribedAt, setUnsubscribedAt] = useState<UnsubscribeLog>({});
  const unsubscribedAtRef = useRef<UnsubscribeLog>({});
  const podcastsRef = useRef<Podcast[]>([]);
  const episodesRef = useRef<Episode[]>([]);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const firestoreErrorCount = useRef(0);
  const refreshedForUserRef = useRef<string | null>(null);

  // The Firestore listener reads the latest values without re-subscribing
  useEffect(() => {
    unsubscribedAtRef.current = unsubscribedAt;
    podcastsRef.current = podcasts;
    episodesRef.current = episodes;
  }, [unsubscribedAt, podcasts, episodes]);

  // Save to Firestore when user is logged in
  const saveToFirestore = useCallback(async (data: UserData) => {
    if (!user || isSyncing || !db || cloudSavesBlockedRef.current) return;

    // Stop trying after too many errors (e.g., document too large)
    if (firestoreErrorCount.current >= 5) {
      console.warn("Firestore saves disabled due to repeated errors. Using localStorage only.");
      return;
    }

    try {
      // Firestore documents max out at 1MB, and feeds are refetched on every load, so the
      // cloud copy only keeps episodes another device can't get from the feed's latest list:
      // ones you've started (In Progress, resume) or bookmarked. Descriptions are dropped.
      const referencedIds = new Set([
        ...data.playbackProgress.filter(p => !p.completed).map(p => p.episodeId),
        ...data.bookmarkedEpisodeIds,
      ]);
      const minimalEpisodes = data.episodes.filter(ep => referencedIds.has(ep.id)).map(ep => ({
        id: ep.id,
        podcastId: ep.podcastId,
        title: ep.title,
        description: "", // Don't store descriptions in Firestore - too large
        audioUrl: ep.audioUrl,
        duration: ep.duration,
        publishedAt: ep.publishedAt,
        podcastTitle: ep.podcastTitle,
        podcastArtworkUrl: ep.podcastArtworkUrl,
        // Omit transcriptUrl to save space
      }));

      await setDoc(doc(db, "users", user.uid), {
        podcasts: data.podcasts,
        episodes: minimalEpisodes,
        playbackProgress: data.playbackProgress,
        bookmarkedEpisodeIds: data.bookmarkedEpisodeIds,
        pinnedPodcastIds: data.pinnedPodcastIds || [],
        listeningStats: data.listeningStats || [],
        unsubscribedAt: data.unsubscribedAt || {},
        updatedAt: new Date().toISOString(),
      });

      // Reset error count on success
      firestoreErrorCount.current = 0;
      console.log(`Firestore save successful: ${data.podcasts.length} podcasts, ${minimalEpisodes.length} episodes`);
    } catch (error: any) {
      console.error("Error saving to Firestore:", error?.message || error);
      firestoreErrorCount.current++;

      // If it's a size error, try saving just podcasts without episodes
      if (error?.message?.includes("size") || firestoreErrorCount.current >= 3) {
        try {
          await setDoc(doc(db, "users", user.uid), {
            podcasts: data.podcasts,
            episodes: [], // Skip episodes if document too large
            playbackProgress: data.playbackProgress,
            bookmarkedEpisodeIds: data.bookmarkedEpisodeIds,
            pinnedPodcastIds: data.pinnedPodcastIds || [],
            listeningStats: data.listeningStats || [],
            unsubscribedAt: data.unsubscribedAt || {},
            updatedAt: new Date().toISOString(),
            note: "Episodes stored locally only due to size limits",
          });
          // The save went through, so don't count it toward disabling cloud saves
          firestoreErrorCount.current = 0;
          console.log("Firestore fallback save (podcasts only) successful");
        } catch (fallbackError) {
          console.error("Firestore fallback save also failed:", fallbackError);
        }
      }
    }
  }, [user, isSyncing]);

  // Applies the cloud copy (from another device, or this one's own save echoing back) on top
  // of what's here. The first time, after loading, pins and listening stats from the cloud are
  // added too; after that only removals made elsewhere are applied to them.
  const applyCloudData = useCallback((cloudData: UserData, initial: boolean) => {
    // Apply unsubscribes made on other devices, and add podcasts subscribed there
    const log = mergeUnsubscribeLogs(unsubscribedAtRef.current, cloudData.unsubscribedAt);
    setUnsubscribedAt((current) => mergeUnsubscribeLogs(current, cloudData.unsubscribedAt));

    const cloudPodcasts = (cloudData.podcasts || []).filter(p => !wasUnsubscribed(p, log));
    const cloudPodcastIds = new Set(cloudPodcasts.map(p => p.id));
    const removedHere = new Set(
      podcastsRef.current.filter(p => wasUnsubscribed(p, log)).map(p => p.id)
    );
    const keptIds = new Set([
      ...podcastsRef.current.filter(p => !wasUnsubscribed(p, log)).map(p => p.id),
      ...cloudPodcastIds,
    ]);

    setPodcasts(currentPodcasts => {
      const localIds = new Set(currentPodcasts.map(p => p.id));
      const newPodcasts = cloudPodcasts.filter(p => !localIds.has(p.id));
      const kept = currentPodcasts.filter(p => !wasUnsubscribed(p, log));
      if (newPodcasts.length === 0 && kept.length === currentPodcasts.length) return currentPodcasts;
      return [...kept, ...newPodcasts];
    });

    // Local episodes have full descriptions, so cloud ones (started or bookmarked elsewhere)
    // are only added when missing; removed podcasts' episodes are dropped
    setEpisodes(currentEpisodes => {
      const localEpisodeIds = new Set(currentEpisodes.map(e => e.id));
      const newEpisodes = (cloudData.episodes || []).filter(
        e => !localEpisodeIds.has(e.id) && cloudPodcastIds.has(e.podcastId)
      );
      const kept = currentEpisodes.filter(e => !removedHere.has(e.podcastId));
      if (newEpisodes.length === 0 && kept.length === currentEpisodes.length) return currentEpisodes;
      return [...kept, ...newEpisodes];
    });

    setPinnedPodcastIds(currentPinned => {
      const merged = initial ? [...new Set([...currentPinned, ...(cloudData.pinnedPodcastIds || [])])] : currentPinned;
      const kept = merged.filter(id => !removedHere.has(id) && keptIds.has(id));
      return kept.length === currentPinned.length && kept.every((id, i) => id === currentPinned[i]) ? currentPinned : kept;
    });

    if (initial) {
      setListeningStats(currentStats => {
        const localIds = new Set(currentStats.map(s => s.podcastId));
        const cloudOnly = (cloudData.listeningStats || []).filter(s => !localIds.has(s.podcastId));
        return cloudOnly.length > 0 ? [...currentStats, ...cloudOnly] : currentStats;
      });
    }

    // Newest position per episode wins
    setPlaybackProgress(currentProgress => mergeProgress(currentProgress, cloudData.playbackProgress));

    setBookmarkedEpisodeIds(currentBookmarks => {
      const merged = new Set([...currentBookmarks, ...(cloudData.bookmarkedEpisodeIds || [])]);
      return merged.size > currentBookmarks.length ? [...merged] : currentBookmarks;
    });
  }, []);

  // Load: show this device's saved copy right away, then (when signed in) merge in the cloud
  // copy and keep listening for changes from other devices
  useEffect(() => {
    // Don't load until auth has finished initializing
    if (authLoading) return;

    let stopListening: (() => void) | undefined;
    const load = async () => {
      const local = readLocalData();
      setPodcasts(local.podcasts);
      setEpisodes(local.episodes);
      setPlaybackProgress(local.playbackProgress);
      setBookmarkedEpisodeIds(local.bookmarkedEpisodeIds);
      setPinnedPodcastIds(local.pinnedPodcastIds);
      setListeningStats(local.listeningStats);
      setUnsubscribedAt(local.unsubscribedAt || {});
      podcastsRef.current = local.podcasts;
      unsubscribedAtRef.current = local.unsubscribedAt || {};

      if (!user || !db) {
        setIsHydrated(true);
        return;
      }

      // Cloud saves wait until the cloud copy is merged, so this device can't overwrite
      // podcasts or progress saved elsewhere. A device with nothing saved waits to show anything.
      setIsSyncing(true);
      if (local.podcasts.length > 0) setIsHydrated(true);

      let merged = false;
      const finishInitialSync = () => {
        if (merged) return;
        merged = true;
        setIsSyncing(false);
        setIsHydrated(true);
      };

      stopListening = onSnapshot(
        doc(db, "users", user.uid),
        (docSnap) => {
          if (docSnap.exists()) applyCloudData(docSnap.data() as UserData, !merged);
          finishInitialSync();
        },
        (error) => {
          // Offline or refused: carry on with this device's copy
          console.error("Error loading from Firestore:", error);
          finishInitialSync();
        }
      );
    };
    load();

    return () => stopListening?.();
  }, [user, authLoading, applyCloudData]);

  // Checks every subscribed feed for episodes we don't have yet: once loaded (stored
  // episodes can be missing on a fresh device, or stale), then again when the app comes back
  // to the foreground or has been open a while, since the apps rarely reload the page.
  const refreshFeedsRef = useRef<() => Promise<FeedRefreshResult>>(async () => ({ checked: 0, added: 0 }));
  const lastFeedRefreshRef = useRef(0);
  // The check in progress, so a refresh button pressed during an automatic check waits for it
  const feedRefreshRef = useRef<Promise<FeedRefreshResult> | null>(null);
  const [isRefreshingFeeds, setIsRefreshingFeeds] = useState(false);
  useEffect(() => {
    refreshFeedsRef.current = () => {
      if (feedRefreshRef.current) return feedRefreshRef.current;
      const feeds = podcastsRef.current.filter((p) => p.feedUrl);
      if (feeds.length === 0) return Promise.resolve({ checked: 0, added: 0 });
      feedRefreshRef.current = runFeedRefresh(feeds).finally(() => {
        feedRefreshRef.current = null;
        setIsRefreshingFeeds(false);
      });
      return feedRefreshRef.current;
    };
    const runFeedRefresh = async (feeds: Podcast[]): Promise<FeedRefreshResult> => {
      setIsRefreshingFeeds(true);
      lastFeedRefreshRef.current = Date.now();
      // Ids already here or added by this check, to count what's new
      const knownIds = new Set(episodesRef.current.map((e) => e.id));
      let added = 0;

      const refreshFeed = async (podcast: Podcast) => {
        try {
          const response = await fetch(episodesApiUrl(podcast.feedUrl, podcast.isPrivate));
          const data = await response.json();
          if (data.error || !data.episodes?.length) return;

          const fetched: Episode[] = data.episodes.map((ep: FeedEpisode) => toEpisode(ep, podcast));
          for (const ep of fetched) {
            if (!knownIds.has(ep.id)) {
              knownIds.add(ep.id);
              added++;
            }
          }
          setEpisodes((prev) => {
            // Skip a show unsubscribed while its feed was loading
            if (!podcastsRef.current.some((p) => p.id === podcast.id)) return prev;
            const existingIds = new Set(prev.map((e) => e.id));
            const missing = fetched.filter((ep) => !existingIds.has(ep.id));
            return missing.length > 0 ? [...prev, ...missing] : prev;
          });
        } catch (error) {
          console.error(`Failed to refresh episodes for ${podcast.title}:`, error);
        }
      };

      const queue = [...feeds];
      const workers = Array.from({ length: Math.min(FEED_REFRESH_CONCURRENCY, queue.length) }, async () => {
        while (queue.length > 0) await refreshFeed(queue.shift()!);
      });
      await Promise.all(workers);
      console.log(`Refreshed episodes for ${feeds.length} podcasts, ${added} new`);
      return { checked: feeds.length, added };
    };
  });

  const deleteAccount = async () => {
    if (!user || !db) throw new Error("Not signed in");
    await reauthenticate();

    cloudSavesBlockedRef.current = true;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    try {
      await deleteDoc(doc(db, "users", user.uid));
    } catch (error) {
      cloudSavesBlockedRef.current = false;
      throw error;
    }

    // Android: empty Android Auto's lists and stop the player uploading to the account
    if (isAndroidApp()) {
      await setCarLibrary({ library: JSON.stringify({ sections: {}, podcasts: [] }), positions: "{}" }).catch(() => {});
      await setCarSyncAccount(null).catch(() => {});
    }

    await deleteSignIn();

    // Clear this device's library, then start fresh (a reload also drops everything in memory)
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("litecast-") && !DEVICE_SETTING_KEYS.has(key)) localStorage.removeItem(key);
      }
    } catch {
      // Storage unavailable
    }
    window.location.replace("/");
  };

  // Check every feed now (the refresh buttons)
  const refreshEpisodes = useCallback(() => refreshFeedsRef.current(), []);

  useEffect(() => {
    // Wait for the cloud merge, so podcasts subscribed on other devices are included
    if (!isHydrated || authLoading || isSyncing) return;
    const refreshKey = user?.uid ?? "local";
    if (refreshedForUserRef.current !== refreshKey) {
      refreshedForUserRef.current = refreshKey;
      refreshFeedsRef.current();
    }

    const refreshIfStale = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastFeedRefreshRef.current >= FEED_REFRESH_INTERVAL_MS) refreshFeedsRef.current();
    };
    document.addEventListener("visibilitychange", refreshIfStale);
    const timer = setInterval(refreshIfStale, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfStale);
      clearInterval(timer);
    };
  }, [isHydrated, authLoading, isSyncing, user]);

  // Save to storage when state changes
  useEffect(() => {
    // Don't save until hydrated and auth is done loading
    if (!isHydrated || authLoading) return;

    const data: UserData = { podcasts, episodes, playbackProgress, bookmarkedEpisodeIds, pinnedPodcastIds, listeningStats, unsubscribedAt };

    // Always save to localStorage as immediate backup
    try {
      localStorage.setItem("litecast-podcasts", JSON.stringify(podcasts));
      localStorage.setItem("litecast-episodes", JSON.stringify(episodes));
      localStorage.setItem("litecast-progress", JSON.stringify(playbackProgress));
      localStorage.setItem("litecast-bookmarks", JSON.stringify(bookmarkedEpisodeIds));
      localStorage.setItem("litecast-pinned", JSON.stringify(pinnedPodcastIds));
      localStorage.setItem("litecast-listening-stats", JSON.stringify(listeningStats));
      localStorage.setItem("litecast-unsubscribed", JSON.stringify(unsubscribedAt));
      console.log(`LocalStorage saved: ${podcasts.length} podcasts, ${episodes.length} episodes`);
    } catch (error: any) {
      console.error("LocalStorage save failed:", error?.message || error);
      // If localStorage is full, try to save at least the podcasts
      if (error?.name === "QuotaExceededError") {
        try {
          localStorage.setItem("litecast-podcasts", JSON.stringify(podcasts));
          localStorage.setItem("litecast-progress", JSON.stringify(playbackProgress));
          localStorage.setItem("litecast-pinned", JSON.stringify(pinnedPodcastIds));
          localStorage.setItem("litecast-unsubscribed", JSON.stringify(unsubscribedAt));
          console.warn("LocalStorage quota exceeded - saved podcasts only, episodes may be incomplete");
        } catch (e) {
          console.error("Even minimal save failed:", e);
        }
      }
    }

    // Debounce Firestore saves to avoid overwhelming the backend
    if (user) {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
      saveTimeoutRef.current = setTimeout(() => {
        saveToFirestore(data);
      }, 2000); // Wait 2 seconds after last change before saving to Firestore
    }

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [podcasts, episodes, playbackProgress, bookmarkedEpisodeIds, pinnedPodcastIds, listeningStats, unsubscribedAt, isHydrated, authLoading, user, saveToFirestore]);

  const subscribe = async (podcast: Podcast, feedUrl: string) => {
    if (podcasts.some((p) => p.id === podcast.id)) return true;

    try {
      const response = await fetch(episodesApiUrl(feedUrl, podcast.isPrivate));
      const data = await response.json();

      if (data.error) {
        console.error("Failed to fetch episodes:", data.error);
        return false;
      }

      const newPodcast: Podcast = { ...podcast, feedUrl, subscribedAt: new Date().toISOString() };
      const newEpisodes: Episode[] = (data.episodes || []).map((ep: FeedEpisode) => toEpisode(ep, newPodcast));

      setPodcasts((prev) => [...prev, newPodcast]);
      setEpisodes((prev) => [...prev, ...newEpisodes]);
      return true;
    } catch (error) {
      console.error("Failed to subscribe:", error);
      return false;
    }
  };

  const unsubscribe = (podcastId: string) => {
    setPodcasts((prev) => prev.filter((p) => p.id !== podcastId));
    setEpisodes((prev) => prev.filter((e) => e.podcastId !== podcastId));
    setPinnedPodcastIds((prev) => prev.filter((id) => id !== podcastId));
    // Recorded so other devices drop it too instead of syncing it back
    setUnsubscribedAt((prev) => ({ ...prev, [podcastId]: new Date().toISOString() }));
  };

  const progressById = useMemo(
    () => new Map(playbackProgress.map((p) => [p.episodeId, p])),
    [playbackProgress]
  );
  const getProgress = (episodeId: string) => progressById.get(episodeId);

  const isSubscribed = (podcastId: string) => {
    return podcasts.some((p) => p.id === podcastId);
  };

  const getNewReleases = (sortBy: NewReleasesSortOption = "newest"): Episode[] => {
    const startedEpisodeIds = playbackProgress.map((p) => p.episodeId);
    const unlistenedEpisodes = episodes.filter((ep) => !startedEpisodeIds.includes(ep.id));

    const latestPerPodcast = new Map<string, Episode>();
    for (const ep of unlistenedEpisodes) {
      const existing = latestPerPodcast.get(ep.podcastId);
      if (!existing || new Date(ep.publishedAt) > new Date(existing.publishedAt)) {
        latestPerPodcast.set(ep.podcastId, ep);
      }
    }

    const releases = Array.from(latestPerPodcast.values());

    switch (sortBy) {
      case "newest":
        return releases.sort((a, b) =>
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
        );

      case "pinned":
        return releases.sort((a, b) => {
          const aPinned = pinnedPodcastIds.includes(a.podcastId);
          const bPinned = pinnedPodcastIds.includes(b.podcastId);
          if (aPinned && !bPinned) return -1;
          if (!aPinned && bPinned) return 1;
          return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
        });

      case "most-listened":
        return releases.sort((a, b) => {
          const aStats = listeningStats.find(s => s.podcastId === a.podcastId);
          const bStats = listeningStats.find(s => s.podcastId === b.podcastId);
          const aScore = aStats ? aStats.playCount + (aStats.totalTimeListened / 3600) : 0;
          const bScore = bStats ? bStats.playCount + (bStats.totalTimeListened / 3600) : 0;
          if (bScore !== aScore) return bScore - aScore;
          return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
        });

      case "oldest":
        return releases.sort((a, b) =>
          new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime()
        );

      case "a-z":
        return releases.sort((a, b) =>
          a.podcastTitle.localeCompare(b.podcastTitle)
        );

      default:
        return releases.sort((a, b) =>
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
        );
    }
  };

  // Unplayed episodes released since the newest one you've played from this show.
  // A show you've never played counts 1 (its latest), matching New Releases,
  // rather than its whole back catalog.
  const getNewEpisodeCount = (podcastId: string): number => {
    const startedIds = new Set(playbackProgress.map((p) => p.episodeId));
    const podcastEpisodes = episodes.filter((ep) => ep.podcastId === podcastId);
    const unplayed = podcastEpisodes.filter((ep) => !startedIds.has(ep.id));
    if (unplayed.length === 0) return 0;

    const lastPlayedAt = podcastEpisodes
      .filter((ep) => startedIds.has(ep.id))
      .reduce((latest, ep) => Math.max(latest, new Date(ep.publishedAt).getTime()), 0);
    if (lastPlayedAt === 0) return 1;

    return unplayed.filter((ep) => new Date(ep.publishedAt).getTime() > lastPlayedAt).length;
  };

  // Library order, using the same options as New Releases but applied per show
  // (Newest/Oldest go by each show's most recent episode).
  const getSortedPodcasts = (sortBy: NewReleasesSortOption): Podcast[] => {
    const latestEpisodeAt = new Map<string, number>();
    for (const ep of episodes) {
      const time = new Date(ep.publishedAt).getTime();
      if (time > (latestEpisodeAt.get(ep.podcastId) ?? 0)) latestEpisodeAt.set(ep.podcastId, time);
    }
    const newestFirst = (a: Podcast, b: Podcast) =>
      (latestEpisodeAt.get(b.id) ?? 0) - (latestEpisodeAt.get(a.id) ?? 0);
    const listenScore = (podcastId: string) => {
      const stats = listeningStats.find((s) => s.podcastId === podcastId);
      return stats ? stats.playCount + stats.totalTimeListened / 3600 : 0;
    };

    const sorted = [...podcasts];
    switch (sortBy) {
      case "newest":
        return sorted.sort(newestFirst);
      case "pinned":
        return sorted.sort((a, b) => {
          const aPinned = pinnedPodcastIds.includes(a.id);
          const bPinned = pinnedPodcastIds.includes(b.id);
          if (aPinned !== bPinned) return aPinned ? -1 : 1;
          return newestFirst(a, b);
        });
      case "most-listened":
        return sorted.sort((a, b) => listenScore(b.id) - listenScore(a.id) || newestFirst(a, b));
      case "oldest":
        return sorted.sort((a, b) => newestFirst(b, a));
      case "a-z":
        return sorted.sort((a, b) => a.title.localeCompare(b.title));
      default:
        return sorted;
    }
  };

  const getInProgressEpisodes = (): (Episode & { progress: number })[] => {
    const inProgressIds = playbackProgress
      .filter((p) => !p.completed && p.currentTime > 0)
      .map((p) => p.episodeId);

    return episodes
      .filter((ep) => inProgressIds.includes(ep.id))
      .map((ep) => {
        const progress = playbackProgress.find((p) => p.episodeId === ep.id)!;
        return {
          ...ep,
          progress: ep.duration > 0 ? Math.round((progress.currentTime / ep.duration) * 100) : 0,
        };
      })
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  };

  const updateProgress = (episodeId: string, currentTime: number, completed: boolean) => {
    const updatedAt = new Date().toISOString();
    setPlaybackProgress((prev) => {
      const existing = prev.find((p) => p.episodeId === episodeId);
      if (existing) {
        return prev.map((p) =>
          p.episodeId === episodeId ? { ...p, currentTime, completed, updatedAt } : p
        );
      }
      return [...prev, { episodeId, currentTime, completed, updatedAt }];
    });
  };

  const toggleBookmark = (episodeId: string) => {
    setBookmarkedEpisodeIds((prev) => {
      if (prev.includes(episodeId)) {
        return prev.filter((id) => id !== episodeId);
      }
      return [...prev, episodeId];
    });
  };

  const isBookmarked = (episodeId: string) => {
    return bookmarkedEpisodeIds.includes(episodeId);
  };

  const fetchAllEpisodes = async (podcastId: string): Promise<{ added: number; total: number }> => {
    const podcast = podcasts.find((p) => p.id === podcastId);
    if (!podcast || !podcast.feedUrl) {
      return { added: 0, total: 0 };
    }

    try {
      // Fetch all episodes (no limit)
      const response = await fetch(episodesApiUrl(podcast.feedUrl, podcast.isPrivate, "all"));
      const data = await response.json();

      if (data.error) {
        console.error("Failed to fetch episodes:", data.error);
        return { added: 0, total: 0 };
      }

      const existingIds = new Set(episodes.filter(e => e.podcastId === podcastId).map(e => e.id));

      const newEpisodes: Episode[] = (data.episodes || [])
        .map((ep: FeedEpisode) => toEpisode(ep, podcast))
        .filter((ep: Episode) => !existingIds.has(ep.id));

      if (newEpisodes.length > 0) {
        setEpisodes((prev) => [...prev, ...newEpisodes]);
      }

      return { added: newEpisodes.length, total: data.episodes?.length || 0 };
    } catch (error) {
      console.error("Failed to fetch all episodes:", error);
      return { added: 0, total: 0 };
    }
  };

  const getBookmarkedEpisodes = (): Episode[] => {
    return episodes
      .filter((ep) => bookmarkedEpisodeIds.includes(ep.id))
      .sort((a, b) => {
        const indexA = bookmarkedEpisodeIds.indexOf(a.id);
        const indexB = bookmarkedEpisodeIds.indexOf(b.id);
        return indexB - indexA;
      });
  };

  const togglePin = (podcastId: string) => {
    setPinnedPodcastIds((prev) => {
      if (prev.includes(podcastId)) {
        return prev.filter((id) => id !== podcastId);
      }
      return [...prev, podcastId];
    });
  };

  const isPinned = (podcastId: string) => {
    return pinnedPodcastIds.includes(podcastId);
  };

  const recordPlay = (podcastId: string, duration: number) => {
    setListeningStats((prev) => {
      const existing = prev.find((s) => s.podcastId === podcastId);
      if (existing) {
        return prev.map((s) =>
          s.podcastId === podcastId
            ? {
                ...s,
                playCount: s.playCount + 1,
                totalTimeListened: s.totalTimeListened + duration,
                lastPlayedAt: new Date().toISOString(),
              }
            : s
        );
      }
      return [
        ...prev,
        {
          podcastId,
          playCount: 1,
          totalTimeListened: duration,
          lastPlayedAt: new Date().toISOString(),
        },
      ];
    });
  };

  const getListeningStats = (podcastId: string): ListeningStats | undefined => {
    return listeningStats.find((s) => s.podcastId === podcastId);
  };

  return (
    <SubscriptionContext.Provider
      value={{
        podcasts,
        episodes,
        playbackProgress,
        getProgress,
        bookmarkedEpisodeIds,
        pinnedPodcastIds,
        listeningStats,
        isHydrated,
        refreshEpisodes,
        isRefreshingFeeds,
        deleteAccount,
        subscribe,
        unsubscribe,
        isSubscribed,
        getNewReleases,
        getInProgressEpisodes,
        getNewEpisodeCount,
        getSortedPodcasts,
        getBookmarkedEpisodes,
        updateProgress,
        toggleBookmark,
        isBookmarked,
        fetchAllEpisodes,
        togglePin,
        isPinned,
        recordPlay,
        getListeningStats,
      }}
    >
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscriptions() {
  const context = useContext(SubscriptionContext);
  if (!context) {
    throw new Error("useSubscriptions must be used within a SubscriptionProvider");
  }
  return context;
}
