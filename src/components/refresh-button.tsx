"use client";

import { RefreshCw } from "lucide-react";
import { useSubscriptions } from "@/lib/subscription-context";
import { useToast } from "@/components/toast";

// Checks every subscribed podcast for new episodes now
export function RefreshButton() {
  const { refreshEpisodes, isRefreshingFeeds, podcasts } = useSubscriptions();
  const { showToast } = useToast();

  const handleRefresh = async () => {
    const { added } = await refreshEpisodes();
    showToast(added > 0 ? `Found ${added} new episode${added === 1 ? "" : "s"}` : "No new episodes");
  };

  if (podcasts.length === 0) return null;

  return (
    <button
      onClick={handleRefresh}
      disabled={isRefreshingFeeds}
      aria-label="Check for new episodes"
      className="flex items-center gap-2 px-3 py-1.5 text-sm text-gray-500 dark:text-zinc-400 hover:text-light-text dark:hover:text-white hover:bg-gray-100 dark:hover:bg-zinc-800 rounded-lg transition-colors disabled:opacity-70"
    >
      <RefreshCw className={`w-4 h-4 ${isRefreshingFeeds ? "animate-spin" : ""}`} />
      <span>{isRefreshingFeeds ? "Checking…" : "Refresh"}</span>
    </button>
  );
}
