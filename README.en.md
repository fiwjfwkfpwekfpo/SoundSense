<div align="center">

<img src="assets/branding/SoundSense.png" alt="SoundSense" width="128" />

# SoundSense

**A personal music player for Android, Windows and Linux.**<br>
SoundCloud, YouTube Music, Yandex Music and local files in one library.

[![Android](https://img.shields.io/badge/Android-3DDC84?style=flat&logo=android&logoColor=white)](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)
[![Linux](https://img.shields.io/badge/Linux-AppImage-FCC624?style=flat&logo=linux&logoColor=black)](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)
[![Windows](https://img.shields.io/badge/Windows-x64-0078D4?style=flat&logo=windows&logoColor=white)](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)
![Svelte](https://img.shields.io/badge/Svelte_5-FF3E00?style=flat&logo=svelte&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
![Telemetry](https://img.shields.io/badge/telemetry-none-8b5cf6?style=flat)

🇬🇧 English · [🇷🇺 Русский](README.md)

[Download](#install) · [Plugins](#plugins) · [Development](#development) · [Docs](docs/)

</div>

<p align="center">
  <img src="docs/screens/desktop/player.png" alt="Full-screen player on desktop" width="860" />
</p>

## Features

- **One library for every source.** Likes, playlists and history are shared. If a track disappears from one service, the player finds it in another.
- **Search for tracks, artists and playlists** across all services at once or in one of them.
- **Import by link** from SoundCloud, YouTube Music, Yandex Music, Spotify, Apple Music and Deezer. Large lists load in batches, and a repeated import adds only new tracks.
- **Smooth crossfade** between tracks (0–12 s), loudness normalization, resume where you stopped.
- **Sound:** speed and pitch, Slowed + Reverb and Nightcore presets, reverb, 10-band equalizer.
- **A waveform instead of a progress bar.** Computed on the device as a stream, tap to seek.
- **Lyrics** with line highlighting and word-by-word sweep, your own text and `.lrc` files.
- **Offline:** download tracks, playlists and likes, with a separate cache for listened tracks.
- **PC ↔ phone sync** directly between devices, no server of your own; the data is encrypted.
- **Three independent appearance axes:** style, colors (including colors from the cover) and animations.
- **Plugins** with clear permissions and a catalog inside the app.
- **No telemetry, no ads.** Tokens live in the system's secure storage.

## Screenshots

### Desktop

<table>
  <tr>
    <td><img src="docs/screens/desktop/home.png" alt="Home" /></td>
    <td><img src="docs/screens/desktop/library.png" alt="Library" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/search.png" alt="Search" /></td>
    <td><img src="docs/screens/desktop/liked.png" alt="Liked tracks" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/sound.png" alt="Sound and equalizer" /></td>
    <td><img src="docs/screens/desktop/queue.png" alt="Queue" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/settings.png" alt="Settings" /></td>
    <td><img src="docs/screens/desktop/appearance.png" alt="Colours" /></td>
  </tr>
  <tr>
    <td><img src="docs/screens/desktop/plugins.png" alt="Plugin catalog" /></td>
    <td><img src="docs/screens/desktop/player.png" alt="Player with lyrics" /></td>
  </tr>
</table>

### Android

<p align="center">
  <img src="docs/screens/mobile/m1.jpg" alt="Android 1" width="18%" />
  <img src="docs/screens/mobile/m2.jpg" alt="Android 2" width="18%" />
  <img src="docs/screens/mobile/m3.jpg" alt="Android 3" width="18%" />
  <img src="docs/screens/mobile/m4.jpg" alt="Android 4" width="18%" />
  <img src="docs/screens/mobile/m5.jpg" alt="Android 5" width="18%" />
</p>

## Install

**[⬇ Download the latest version](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest)** — the release description links to Android, Windows and Linux builds. To receive prereleases, enable the option in Settings.

| Platform | File | |
|---|---|---|
| **Android** | `SoundSense-<version>.apk` | updates itself |
| **Linux** | `SoundSense-<version>-x86_64.AppImage` | updates itself |
| **Windows** | `…-windows-x64-setup.exe` | installer, updates itself |
| | `…-windows-x64-portable.exe` | no install |

Install the first APK manually. Android asks for permission to install from that source.

### Linux

Download the AppImage from [Releases](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest) or build it with `npm run desktop:appimage` (the file appears in `artifacts/desktop/`). Put the AppImage wherever you like (for example `~/Applications`), make it executable and run it. On first start the app adds itself to the menu: `~/.local/share/applications/soundsense.desktop` and icons in `~/.local/share/icons/hicolor/`. If you move the file, the entry is updated on the next start. If AppImageLauncher or a similar tool already manages the AppImage, the app leaves everything alone. Remove the entry with `./SoundSense.AppImage --remove-integration`; turn the automatic step off with `SS_NO_INTEGRATION=1`.

Files follow XDG: settings in `~/.config/soundsense/`, data in `~/.local/share/soundsense/`, cache in `~/.cache/soundsense/`.

### Windows

Windows 10 and 11, x64. Two options, same app inside:

- **setup.exe** — a regular install: Start menu shortcut, uninstall from Apps.
- **portable.exe** — no install, just run it.

Everything it needs is bundled. The files are not signed yet, so on first launch Windows SmartScreen may warn you: **More info → Run anyway**.

Settings live in `%APPDATA%\SoundSense\`, data and cache in `%LOCALAPPDATA%\SoundSense\`. The portable and installed versions share these folders. Account tokens are encrypted by Windows (DPAPI).

### Updates

The app watches the `releases` branch. If it holds a version newer than the installed one, the app offers to download it. Changelogs of earlier versions are on the updates screen. Before installing, it checks the Ed25519 signature, SHA-256, size, package ID and certificate; it will not accept an older version. Checks run on their own, at launch and on a timer. On Windows the installed version updates itself (it runs the new installer silently and restarts); download the portable build from [Releases](https://github.com/fiwjfwkfpwekfpo/SoundSense/releases/latest).

## Plugins

A plugin runs in an isolated Worker and sees only what the user allows. The catalog of reviewed plugins is in [`plugins/`](plugins/). In the app: **Plugins → Plugin catalog → Get**.

| Plugin | What it does |
|---|---|
| **Now Playing in Discord** | posts the current track to a Discord channel through a webhook |
| **ListenBrainz scrobbler** | records your listens in ListenBrainz |
| **Sleep timer** | pauses after 15–60 minutes or after the track |
| **Play counter** | top tracks, an example of the API |
| **lyrics.ovh** | an extra lyrics source |

Your own plugin: a folder in `plugins/src/` with `manifest.json` (name and description are required), `main.js` and an icon, then `npm run plugin:catalog`. The API and permissions are described in [docs/PLUGINS.md](docs/PLUGINS.md) (Russian).

## Development

Node.js 20.18+ and npm are required.

```sh
npm ci
npm run dev            # http://127.0.0.1:5173, add /?demo=1 for the demo library
npm run check          # Svelte and TypeScript types
npm run lint           # colors only from appearance packs, layer boundaries
npm test               # unit tests
npm run test:ui        # browser tests (Playwright)
```

```sh
npm run desktop                 # Electron in development mode
npm run desktop:appimage        # AppImage in artifacts/desktop/
npm run desktop:win             # Windows x64: installer and portable (build notes in docs/RELEASES.md)
npm run android:setup           # once: SDK and JDK in .toolchain/
npm run android:apk             # APK in artifacts/android/
npm run plugin:catalog          # rebuild the plugin catalog
```

Releasing (checks, APK, signing, publishing to the `releases` branch): `npm run release` or `npm run release -- --prerelease`, see [docs/RELEASES.md](docs/RELEASES.md) (Russian).

### Structure

```text
src/core/        core: sources, library, queue, sync, updates, plugins
src/platform/    browser, Android and Electron adapters
src/ui/          Svelte interface (shared by PC and phone)
android/         Capacitor and native Java parts
desktop/         Electron shell
config/          build and test configuration
plugins/         plugin catalog: src/, packages/, catalog.json
scripts/         build, checks, releases
tests/           unit, UI, build, performance
tools/           Telegram bot for the channel and forum
docs/            spec, appearance, plugins, releases, changes
```

## Community

- Channel: [@OpenSoundSense](https://t.me/OpenSoundSense)
- Forum: [@SoundSenseForum](https://t.me/SoundSenseForum)

## Documentation

Most documents are in Russian.

- [Spec and principles](docs/SPEC.md)
- [Appearance: style, colors, animations](docs/APPEARANCE.md)
- [Shared interface components](docs/UI.md)
- [Plugins and catalog](docs/PLUGINS.md)
- [Building and releasing](docs/RELEASES.md) · [Updates and changelogs](docs/updates-and-releases.md)
- [Android changelog](docs/CHANGELOG.android.md) · [Desktop changelog](docs/CHANGELOG.desktop.md)
- [About the repository](docs/REPOSITORY.md)
- [Telegram bot for the channel and forum](tools/telegram/README.md)
