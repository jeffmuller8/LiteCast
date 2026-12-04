# Cast Lite for Windows

The web player (https://app.castlite.app) in a Windows window, using Microsoft Edge WebView2,
which comes with Windows 10 and 11. It targets .NET Framework 4.8, also already on every
Windows 10/11 PC, so the installer is about 1 MB.

- **Audio** plays in the page; WebView2 keeps it going while the window is minimized. Windows'
  media keys and the media controls in the volume flyout work through the page's Media Session.
- **Sign-in** opens `/desktop-sign-in` in the default browser (Google blocks its sign-in page in
  embedded browsers), which hands the Google ID token back through `litecast://auth`, as in the
  Mac app. A second copy started by that link passes it to the running one and exits.
- **Bridge:** the page sees `window.LiteCastMac` with `platform: "windows"` and only the
  `LiteCastAuth` plugin (see `src/lib/native-bridge.ts`).

## Build (on a Mac)

```bash
./build.sh
```

Needs the .NET SDK (`dotnet`, or Microsoft's `dotnet-install.sh` into `~/.dotnet`) and NSIS
(`brew install makensis`). Writes `build/CastLite-Setup.exe`, which installs for the current
user only (no admin prompt) into `%LOCALAPPDATA%\Programs\Cast Lite`, adds a Start menu shortcut
and the `litecast://` link, and can be removed from Settings → Apps.

Set `LITECAST_URL` when running the app to point it at another copy of the site.

The icon (`AppIcon.ico`) is rendered from `website/logo-icon.svg` by `scripts/make-icon.swift`;
delete it and rebuild to regenerate. The app isn't code-signed, so Windows SmartScreen warns on
first run: **More info → Run anyway**.
