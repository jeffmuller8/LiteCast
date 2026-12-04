"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, ReactNode } from "react";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { THEME_KEY } from "./theme-key";

/** "system" follows the device's light/dark setting, including a sunset/sunrise schedule. */
export type Theme = "light" | "dark" | "system";

interface ThemeContextType {
  theme: Theme;
  /** What's showing now: the choice, or the device's setting for "system". */
  resolvedTheme: "light" | "dark";
  setTheme: (theme: Theme) => void;
}


const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

// Android app: the phone tells the page about dark mode itself (LiteCastThemePlugin.java),
// since the web view may not update prefers-color-scheme while the app is open
interface LiteCastThemePlugin {
  getSystemTheme(): Promise<{ dark: boolean }>;
  setAppearance(options: { dark: boolean }): Promise<void>;
  addListener(event: "systemTheme", listener: (state: { dark: boolean }) => void): Promise<PluginListenerHandle>;
}
const LiteCastTheme = registerPlugin<LiteCastThemePlugin>("LiteCastTheme");
const hasNativeTheme = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LiteCastTheme");

// The device's setting, kept current
let nativeDark: boolean | null = null;
const systemListeners = new Set<() => void>();
const notifySystem = () => systemListeners.forEach((l) => l());

function subscribeSystem(onChange: () => void) {
  systemListeners.add(onChange);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", onChange);
  let handle: Promise<PluginListenerHandle> | undefined;
  if (hasNativeTheme() && systemListeners.size === 1) {
    LiteCastTheme.getSystemTheme().then(({ dark }) => {
      nativeDark = dark;
      notifySystem();
    }, () => {});
    handle = LiteCastTheme.addListener("systemTheme", ({ dark }) => {
      nativeDark = dark;
      notifySystem();
    });
  }
  return () => {
    systemListeners.delete(onChange);
    media.removeEventListener("change", onChange);
    handle?.then((h) => h.remove());
  };
}

function systemIsDark() {
  return nativeDark ?? window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function readChoice(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Starts as "system" (matching the server render), then the saved choice
  const [theme, setThemeState] = useState<Theme>("system");
  useEffect(() => {
    const saved = readChoice();
    if (saved !== "system") setThemeState(saved); // eslint-disable-line react-hooks/set-state-in-effect
  }, []);

  // The server can't know the device's setting; the script in layout.tsx sets the class first
  const systemDark = useSyncExternalStore(subscribeSystem, systemIsDark, () => true);
  const resolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
    document.documentElement.style.colorScheme = resolvedTheme;
    if (hasNativeTheme()) LiteCastTheme.setAppearance({ dark: resolvedTheme === "dark" }).catch(() => {});
  }, [resolvedTheme]);

  const setTheme = (next: Theme) => {
    setThemeState(next);
    try {
      if (next === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage unavailable; the choice lasts until the page reloads
    }
  };

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
