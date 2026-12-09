"use client";

import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import {
  User,
  GoogleAuthProvider,
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
  signOut as firebaseSignOut,
} from "firebase/auth";
import { app, auth, googleProvider } from "./firebase";
import { isAndroidApp, setCarSyncAccount } from "./native-audio";
import { hasNativeAuth, nativeGoogleSignIn, nativeSignOut } from "./native-auth";

interface AuthContextType {
  user: User | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Signs in again to confirm it's you (Google requires a recent sign-in to delete an
   *  account). Rejects with ReauthCancelledError if the user backs out. */
  reauthenticate: () => Promise<void>;
  /** Deletes the Firebase sign-in itself; the account's data must already be gone. */
  deleteSignIn: () => Promise<void>;
}

export class ReauthCancelledError extends Error {
  constructor() {
    super("Sign-in cancelled");
    this.name = "ReauthCancelledError";
  }
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // If Firebase auth is not configured, just mark as not loading
    if (!auth) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setUser(user);
      setLoading(false);
      // The Android player saves listening in the car to the account itself, even when this
      // page isn't running
      if (isAndroidApp()) {
        const options = app?.options;
        setCarSyncAccount(
          user && options?.apiKey && options.projectId
            ? { apiKey: options.apiKey, projectId: options.projectId, uid: user.uid, refreshToken: user.refreshToken }
            : null
        ).catch((e) => console.warn("Couldn't share sign-in with the player:", e));
      }
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = async () => {
    if (!auth || !googleProvider) {
      console.warn("Firebase auth not configured");
      return;
    }
    try {
      if (hasNativeAuth()) {
        // Google blocks its sign-in page in the Android app's WebView; sign in natively instead
        const idToken = await nativeGoogleSignIn();
        if (!idToken) return; // Cancelled
        await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
      } else {
        await signInWithPopup(auth, googleProvider);
      }
    } catch (error) {
      console.error("Error signing in with Google:", error);
      throw error;
    }
  };

  const signOut = async () => {
    if (!auth) {
      console.warn("Firebase auth not configured");
      return;
    }
    try {
      await firebaseSignOut(auth);
      if (hasNativeAuth()) await nativeSignOut();
    } catch (error) {
      console.error("Error signing out:", error);
      throw error;
    }
  };

  const reauthenticate = async () => {
    const current = auth?.currentUser;
    if (!current || !googleProvider) throw new Error("Not signed in");
    try {
      if (hasNativeAuth()) {
        const idToken = await nativeGoogleSignIn();
        if (!idToken) throw new ReauthCancelledError();
        await reauthenticateWithCredential(current, GoogleAuthProvider.credential(idToken));
      } else {
        await reauthenticateWithPopup(current, googleProvider);
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        throw new ReauthCancelledError();
      }
      if (code === "auth/user-mismatch") {
        throw new Error("That's a different Google account. Sign in with the one you use for Cast Lite.");
      }
      throw error;
    }
  };

  const deleteSignIn = async () => {
    const current = auth?.currentUser;
    if (!current) return;
    await deleteUser(current);
    if (hasNativeAuth()) await nativeSignOut().catch(() => {});
  };

  return (
    <AuthContext.Provider value={{ user, loading, signInWithGoogle, signOut, reauthenticate, deleteSignIn }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
