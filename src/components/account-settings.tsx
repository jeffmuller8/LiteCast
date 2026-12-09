"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Trash2, UserRound } from "lucide-react";
import { ReauthCancelledError, useAuth } from "@/lib/auth-context";
import { useSubscriptions } from "@/lib/subscription-context";

// Settings → Account: who's signed in, and deleting the account (Google Play requires apps
// with sign-in to offer this; castlite.app/delete-account.html points here)
export function AccountSettings() {
  const { user, signInWithGoogle } = useAuth();
  const { deleteAccount } = useSubscriptions();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!confirming || deleting) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setConfirming(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirming, deleting]);

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteAccount(); // Reloads the app when it's done
    } catch (e) {
      setDeleting(false);
      if (e instanceof ReauthCancelledError) return;
      console.error("Account deletion failed:", e);
      setError(e instanceof Error && e.message ? e.message : "Couldn't delete your account. Try again.");
    }
  };

  return (
    <section className="max-w-2xl mt-8">
      <h2 className="text-lg font-semibold mb-4">Account</h2>
      <div className="bg-light-surface dark:bg-zinc-800/50 rounded-xl p-6">
        {user ? (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="min-w-0">
              <p className="font-medium text-light-text dark:text-white">Delete account</p>
              <p className="text-sm text-gray-500 dark:text-zinc-400">
                Signed in as <span className="break-all">{user.email}</span>. Deleting removes your
                subscriptions, progress and bookmarks from every device, permanently.
              </p>
            </div>
            <button
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
              className="flex shrink-0 items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              Delete account
            </button>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="font-medium text-light-text dark:text-white">Not signed in</p>
              <p className="text-sm text-gray-500 dark:text-zinc-400">
                Sign in with Google to sync your library across devices. You can delete your
                account here at any time.
              </p>
            </div>
            <button
              onClick={() => signInWithGoogle().catch(() => {})}
              className="flex shrink-0 items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-light-primary dark:bg-sky-600 text-white hover:opacity-90 transition-opacity"
            >
              <UserRound className="w-4 h-4" />
              Sign in with Google
            </button>
          </div>
        )}
      </div>

      {confirming && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 animate-fadeIn"
          onClick={() => !deleting && setConfirming(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-3">
              <div className="flex items-center justify-center w-10 h-10 rounded-full bg-red-100 dark:bg-red-950/60">
                <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400" />
              </div>
              <h3 id="delete-account-title" className="text-lg font-semibold text-light-text dark:text-white">
                Delete your account?
              </h3>
            </div>
            <p className="text-sm text-gray-600 dark:text-zinc-300 mb-2">
              This permanently deletes your Cast Lite account and everything saved with it:
              subscriptions, pinned shows, bookmarks, listening progress and listening time. It
              can&rsquo;t be undone.
            </p>
            <p className="text-sm text-gray-500 dark:text-zinc-400 mb-5">
              Google will ask you to sign in again to confirm it&rsquo;s you.
            </p>
            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400 mb-4">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirming(false)}
                disabled={deleting}
                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-600 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-70 transition-colors"
              >
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                {deleting ? "Deleting…" : "Delete account"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
