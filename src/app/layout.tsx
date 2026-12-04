import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Sidebar } from "@/components/sidebar";
import { MobileNav } from "@/components/mobile-nav";
import { MiniPlayer } from "@/components/mini-player";
import { PlayerProvider } from "@/lib/player-context";
import { SubscriptionProvider } from "@/lib/subscription-context";
import { ToastProvider } from "@/components/toast";
import { AuthProvider } from "@/lib/auth-context";
import { ThemeProvider } from "@/lib/theme-context";
import { THEME_KEY } from "@/lib/theme-key";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "LiteCast - Podcast Player",
  description: "A lightweight podcast player",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

// Sets the theme before the page draws, so it doesn't flash the wrong one (theme-context.tsx
// keeps it current afterwards)
const themeScript = `try{var c=localStorage.getItem(${JSON.stringify(THEME_KEY)});var d=c==="dark"||(c!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light"}catch(e){}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className={`${inter.className} bg-light-bg text-light-text dark:bg-zinc-950 dark:text-white`}>
        <ThemeProvider>
        <AuthProvider>
          <SubscriptionProvider>
            <PlayerProvider>
              <ToastProvider>
                <div className="flex h-screen">
                  {/* Desktop Sidebar - hidden on mobile */}
                  <div className="hidden md:flex h-full">
                    <Sidebar />
                  </div>
                  <div className="flex-1 flex flex-col overflow-hidden">
                    {/* Bottom padding on mobile for the nav bar plus the mini-player (its height, set by MiniPlayer) */}
                    <main className="flex-1 overflow-y-auto pb-[calc(4rem+var(--mobile-player-height,0px))] md:pb-0">{children}</main>
                    <MiniPlayer />
                  </div>
                  {/* Mobile Bottom Nav */}
                  <MobileNav />
                </div>
              </ToastProvider>
            </PlayerProvider>
          </SubscriptionProvider>
        </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
