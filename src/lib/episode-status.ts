import type { PlaybackProgress } from "./subscription-context";

// Where you are with an episode, from its saved listening position
export type EpisodeStatus = "unplayed" | "in-progress" | "played";

export function episodeStatus(saved: PlaybackProgress | undefined): EpisodeStatus {
  if (saved?.completed) return "played";
  if (saved && saved.currentTime > 0) return "in-progress";
  return "unplayed";
}
