"use client";

// The queue icon (three lines + a music note, lucide's ListMusic) with a "+" beside the
// note when an episode can be added, and a check in its place once it's queued. The + turns
// and fades into the check, so adding reads as one motion in the same icon family as the
// player's Queue button. The viewBox is widened to 32 so the note keeps its full size.
export function QueueAddIcon({ queued, className = "w-[22px] h-4" }: { queued: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 32 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {/* ListMusic: queue lines and the music note */}
      <path d="M16 6H3" />
      <path d="M12 12H3" />
      <path d="M12 18H3" />
      <path d="M21 15V6" />
      <path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
      {/* "+" to the right of the note */}
      <g
        style={{ transformOrigin: "28px 12px", transformBox: "view-box" }}
        className={`transition-all duration-300 ease-out ${queued ? "opacity-0 rotate-90 scale-50" : "opacity-100"}`}
      >
        <path d="M28 9v6" />
        <path d="M25 12h6" />
      </g>
      {/* Check in the same spot once queued */}
      <path
        d="M25 12.5l2 2 4-5"
        style={{ transformOrigin: "28px 12px", transformBox: "view-box" }}
        className={`transition-all duration-300 ease-out ${queued ? "opacity-100" : "opacity-0 -rotate-90 scale-50"}`}
      />
    </svg>
  );
}

interface QueueAddButtonProps {
  queued: boolean;
  onToggle: () => void;
}

// Add-to-queue toggle used on every episode row. On phones it's the icon alone in a circle
// (so episode titles keep their room); from md up the "Queue"/"Queued" label joins it.
export function QueueAddButton({ queued, onToggle }: QueueAddButtonProps) {
  return (
    <button
      onClick={onToggle}
      aria-pressed={queued}
      aria-label={queued ? "Remove from queue" : "Add to queue"}
      title={queued ? "In your queue - tap to remove" : "Add to queue"}
      className={`flex flex-shrink-0 items-center justify-center gap-1.5 h-9 w-9 md:w-auto md:px-3 rounded-full border text-sm font-medium whitespace-nowrap transition-colors ${
        queued
          ? "bg-light-primary dark:bg-sky-600 border-light-primary dark:border-sky-600 text-white hover:bg-light-primary/90 dark:hover:bg-sky-500"
          : "border-gray-300 dark:border-zinc-600 text-gray-600 dark:text-zinc-300 hover:border-light-primary dark:hover:border-sky-500 hover:text-light-primary dark:hover:text-sky-400"
      }`}
    >
      <QueueAddIcon queued={queued} />
      <span className="hidden md:inline">{queued ? "Queued" : "Queue"}</span>
    </button>
  );
}
