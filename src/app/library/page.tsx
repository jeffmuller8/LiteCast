"use client";

import { useState } from "react";
import { PodcastCard, PodcastListRow } from "@/components/podcast-card";
import { SortDropdown, type SortOption } from "@/components/sort-dropdown";
import { AddPodcastLinkButton } from "@/components/add-podcast-link";
import { RefreshButton } from "@/components/refresh-button";
import { LibrarySearch } from "@/components/library-search";
import { useSubscriptions, NewReleasesSortOption } from "@/lib/subscription-context";
import { Library, Loader2, SearchX, Clock, Pin, TrendingUp, ArrowUpAZ } from "lucide-react";

const SORT_OPTIONS: SortOption<NewReleasesSortOption>[] = [
  { value: "newest", label: "Newest", icon: Clock, description: "Shows with the most recent episode first" },
  { value: "pinned", label: "Pinned First", icon: Pin, description: "Your pinned podcasts appear at the top" },
  { value: "most-listened", label: "Most Listened", icon: TrendingUp, description: "Like Chrome's most visited - based on your listening habits" },
  { value: "oldest", label: "Oldest", icon: Clock, description: "Shows that haven't released in a while first" },
  { value: "a-z", label: "A-Z", icon: ArrowUpAZ, description: "Alphabetical by podcast name" },
];

export default function LibraryPage() {
  const { podcasts, isHydrated, getNewEpisodeCount, getSortedPodcasts } = useSubscriptions();
  const [sortBy, setSortBy] = useState<NewReleasesSortOption>("newest");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const needle = query.trim().toLowerCase();
  const sortedPodcasts = getSortedPodcasts(sortBy).filter(
    (p) => !needle || p.title.toLowerCase().includes(needle) || p.author?.toLowerCase().includes(needle)
  );

  if (!isHydrated) {
    return (
      <div className="p-4 md:p-8">
        <div className="mb-6 md:mb-8">
          <h1 className="text-2xl md:text-3xl font-bold text-light-text dark:text-white">Podcast Library</h1>
        </div>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 text-light-primary dark:text-sky-500 animate-spin" />
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 animate-fadeIn">
      {/* Header */}
      <div className="mb-4 md:mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-light-text dark:text-white">Podcast Library</h1>
          <p className="text-gray-500 dark:text-zinc-400 mt-1">
            {podcasts.length} subscription{podcasts.length !== 1 ? "s" : ""}
          </p>
        </div>
        {/* An empty library shows the button in its empty state instead */}
        {podcasts.length > 0 && (
          <div className={`flex items-center gap-2 ml-auto ${searchOpen ? "w-full sm:w-auto" : ""}`}>
            <LibrarySearch value={query} onChange={setQuery} onOpenChange={setSearchOpen} />
            {/* On phones an open search box has the row to itself */}
            <div className={`${searchOpen ? "hidden sm:flex" : "flex"} items-center gap-2`}>
              <RefreshButton />
              <AddPodcastLinkButton />
              {podcasts.length > 1 && (
                <SortDropdown options={SORT_OPTIONS} value={sortBy} onChange={setSortBy} />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Podcasts: compact list on mobile, artwork grid from md up */}
      {podcasts.length > 0 && sortedPodcasts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center animate-fadeIn">
          <SearchX className="w-12 h-12 text-gray-300 dark:text-zinc-700 mb-3" />
          <p className="text-gray-500 dark:text-zinc-400">No shows match &ldquo;{query.trim()}&rdquo;</p>
        </div>
      ) : podcasts.length > 0 ? (
        <>
        <div className="md:hidden divide-y divide-gray-200 dark:divide-zinc-800 animate-fadeIn">
          {sortedPodcasts.map((podcast) => (
            <PodcastListRow key={podcast.id} podcast={podcast} newEpisodeCount={getNewEpisodeCount(podcast.id)} />
          ))}
        </div>
        <div className="hidden md:grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-4">
          {sortedPodcasts.map((podcast, index) => (
            <div
              key={podcast.id}
              className="animate-fadeIn"
              // Only the first few stagger in; the rest appear together
              style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
            >
              <PodcastCard podcast={podcast} newEpisodeCount={getNewEpisodeCount(podcast.id)} />
            </div>
          ))}
        </div>
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-20 text-center animate-fadeIn">
          <Library className="w-16 h-16 text-gray-300 dark:text-zinc-700 mb-4" />
          <h2 className="text-xl font-semibold text-gray-500 dark:text-zinc-400">
            No podcasts yet
          </h2>
          <p className="text-gray-400 dark:text-zinc-500 mt-2">
            Search and subscribe to podcasts to build your library
          </p>
          <AddPodcastLinkButton className="mt-6" />
        </div>
      )}
    </div>
  );
}
