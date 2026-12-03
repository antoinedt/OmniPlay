# OmniPlay

A media player for your own library: local folders and network (SMB) shares, live TV from your
TV provider, internet radio and podcasts, casting to Chromecast / Google TV and DLNA TVs, and
torrent downloads that can be started on another device.

| Folder | App | Builds |
| --- | --- | --- |
| [`windows/`](windows/) | Windows desktop app (Electron) | `.github/workflows/windows.yml` → `omniplay-setup.exe` |
| [`android/`](android/) | Android phone and Google TV (Kotlin, Compose) | `.github/workflows/android.yml` → `omniplay.apk` |
| [`tizen/`](tizen/) | Samsung TV (Tizen web app) | see [`tizen/README.md`](tizen/README.md) |

Every push to `main` builds the Windows and Android apps and publishes them as GitHub releases
(`windows-build-N`, `android-build-N`); the installed apps update themselves from those releases.

The Windows build needs two repository secrets, `EVS_ACCOUNT_NAME` and `EVS_PASSWD` (a free
Castlabs EVS account), to sign the app for Widevine so live TV plays. Without them the build
still runs, but protected channels won't play.
