# SostaAI — Android TWA (Trusted Web Activity) Configuration

SostaAI is pre-configured and packaged for **Android Trusted Web Activity (TWA)** with:
- **Package ID:** `com.sostaai.app`
- **Primary Host:** `https://sostaai.cloud.run`
- **Additional Trusted Origins:** `https://ais-dev-knz6mpyfh57od5jjieehaq-969201858634.asia-northeast1.run.app`, `https://ais-pre-knz6mpyfh57od5jjieehaq-969201858634.asia-northeast1.run.app`
- **Signing SHA-256 Fingerprint (Default):** `BC:E7:B0:E0:F6:6C:84:C1:A1:77:4F:7F:57:A3:01:C0:27:76:87:F3:E7:FD:F9:DB:DC:C4:F5:DC:43:AA:BE:6C`
- **Signed APK Download:** `/api/android-apk` (`public/downloads/SostaAI-Android.apk`)
- **Web App Manifest:** `/manifest.webmanifest` (`/manifest.json`)
- **Digital Asset Links:** `/.well-known/assetlinks.json`
- **Android Home-Screen Shortcuts:** `New Chat` (`/?view=chat`), `Image Studio` (`/?view=images`), `Video Studio` (`/?view=videos`)
- **Android System Share Target:** `/?share=1` (accepts shared titles, text, and URLs directly into SostaAI)

---

## Deploying Fullscreen TWA (No Chrome URL Bar)

1. Publish/deploy SostaAI so `https://sostaai.cloud.run/.well-known/assetlinks.json` and `/manifest.webmanifest` are publicly reachable.
2. Verify `/.well-known/assetlinks.json` returns `package_name: "com.sostaai.app"` and fingerprint `BC:E7:B0:E0:F6:6C:84:C1:A1:77:4F:7F:57:A3:01:C0:27:76:87:F3:E7:FD:F9:DB:DC:C4:F5:DC:43:AA:BE:6C`.
3. Download and install `SostaAI-Android.apk` from `/api/android-apk` (or use the in-app **Download Android App** action).

---

## Customizing Signing Keys or Rebuilding with Bubblewrap

To override the package name or add additional SHA-256 fingerprints (for example, a Google Play App Signing key):
```env
ANDROID_TWA_PACKAGE_NAME=com.sostaai.app
ANDROID_TWA_SHA256_FINGERPRINTS=BC:E7:B0:E0:F6:6C:84:C1:A1:77:4F:7F:57:A3:01:C0:27:76:87:F3:E7:FD:F9:DB:DC:C4:F5:DC:43:AA:BE:6C,AA:BB:CC:...
```

To rebuild locally with Bubblewrap CLI:
```bash
npm install -g @bubblewrap/cli
cd android-twa
bubblewrap update
bubblewrap build
```
