// What Android Auto shows: the same lists as the app (In Progress, New Releases, Up Next and
// the library), sent to the Android player (LibraryCatalog.java) as JSON. Descriptions are left
// out to keep it small.

import type { Episode, Podcast, PlaybackProgress } from "./subscription-context";

// Episodes per show in the car's Library
const EPISODES_PER_PODCAST = 20;
const SECTION_LIMIT = 50;

// Queue entries may lack a podcastId
type SourceEpisode = Omit<Episode, "podcastId"> & { podcastId?: string };
type CarEpisode = Omit<SourceEpisode, "description" | "transcriptUrl"> & { description: "" };

function carEpisode(ep: SourceEpisode): CarEpisode {
  return {
    id: ep.id,
    podcastId: ep.podcastId,
    title: ep.title,
    description: "",
    audioUrl: ep.audioUrl,
    duration: ep.duration,
    publishedAt: ep.publishedAt,
    podcastTitle: ep.podcastTitle,
    podcastArtworkUrl: ep.podcastArtworkUrl,
  };
}

export function buildCarLibrary(options: {
  inProgress: Episode[];
  newReleases: Episode[];
  upNext: SourceEpisode[];
  podcasts: Podcast[];
  episodes: Episode[];
}): string {
  const byPodcast = new Map<string, Episode[]>();
  for (const ep of options.episodes) {
    const list = byPodcast.get(ep.podcastId) ?? [];
    list.push(ep);
    byPodcast.set(ep.podcastId, list);
  }
  const newestFirst = (a: Episode, b: Episode) =>
    new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();

  return JSON.stringify({
    sections: {
      inprogress: options.inProgress.slice(0, SECTION_LIMIT).map(carEpisode),
      new: options.newReleases.slice(0, SECTION_LIMIT).map(carEpisode),
      queue: options.upNext.map(carEpisode),
    },
    podcasts: options.podcasts.map((p) => ({
      id: p.id,
      title: p.title,
      author: p.author,
      artworkUrl: p.artworkUrl,
      episodes: (byPodcast.get(p.id) ?? []).sort(newestFirst).slice(0, EPISODES_PER_PODCAST).map(carEpisode),
    })),
  });
}

// { episodeId: { t, done, at } }, the shape the player records its own positions in
export function buildCarPositions(progress: PlaybackProgress[]): string {
  const positions: Record<string, { t: number; done: boolean; at: string }> = {};
  for (const p of progress) positions[p.episodeId] = { t: p.currentTime, done: p.completed, at: p.updatedAt ?? "" };
  return JSON.stringify(positions);
}
