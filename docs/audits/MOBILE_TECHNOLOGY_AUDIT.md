# Mobile Technology Audit — Existing Implementation

**Repository:** Grace Valley College Computer Science Department website  
**Scope:** Read-only source and local APK inspection. No files other than this report were changed. No packages were installed, APK was not executed, and no Firebase/Vercel service was accessed.

## Executive finding

The repository is a static multi-page website with PWA-related pieces: a web app manifest, a service worker, responsive viewport tags, and an install prompt handler. It is **not configured as a Capacitor or Cordova project**. One APK is present, but local Android tooling finds malformed package metadata and does not verify a signing certificate. There is no evidence that this APK was built with Capacitor, Cordova, TWA, Flutter, or React Native.

**Recommendation:** Keep the current HTML/CSS/JavaScript application as a PWA and complete the manifest, offline, update, and release validation work. Do not distribute the current APK. If a Play Store listing is later required and the app remains a web experience, assess a Trusted Web Activity; use Capacitor only if the product needs native plugins or native screens.

## 1. Existing mobile implementation

- The app consists of root-level static HTML pages, CSS and JavaScript; no mobile framework/build project is present.
- The 12 application pages inspected have mobile viewport metadata. Their heads reference `manifest.json`, theme color, and touch/favicon assets.
- `pwa-client.js` registers `sw.js`, handles Chromium's `beforeinstallprompt`, and gives iOS users manual Add to Home Screen instructions.
- `sw.js` precaches selected static files, applies a network-first strategy to navigations, and cache-first/background-revalidation to other GET requests.
- `download.html` advertises both PWA installation and a direct APK download.
- `.gitignore` contains Firebase, environment, and emulator-data exclusions; it has no mobile build framework configuration. It does not determine whether an APK is valid.

## 2. PWA inspection and status

| Area | Status | Evidence and assessment |
|---|---|---|
| Manifest registration/loading | **Partially implemented** | Application HTML pages link `manifest.json`; `vercel.json` sets its MIME type. Source wiring is present, but no live browser/network check was performed. See [index.html](../../index.html), [download.html](../../download.html), [vercel.json](../../vercel.json). |
| Service worker registration | **Partially implemented** | `pwa-client.js` registers `sw.js` after `load` on HTTPS or loopback and logs success/failure. Runtime registration was not tested. Registration is relative to the root-level pages. |
| Service worker lifecycle | **Partially implemented** | Install calls `skipWaiting`; activation removes older named caches and calls `clients.claim`. This supports replacement, but no runtime lifecycle test was performed. See [sw.js](../../sw.js). |
| Install prompt | **Partially implemented** | `beforeinstallprompt` is captured, prevented, and used by `window.installPWA`; acceptance and `appinstalled` update the button. The custom event is not supported on iOS, where the code shows manual instructions. No supported-device prompt was tested. |
| App icons | **Partially implemented** | PNG assets were inspected: `apple-touch-icon.png` 180×180, `icon-192.png` 192×192, `icon-512.png` 512×512, `icon-maskable.png` 512×512. The manifest's top-level `icons` array names only the 180×180 icon. The 192/512 and maskable assets are not declared there; shortcut entries separately reference the 192 icon. |
| Offline caching | **Partially implemented** | `sw.js` precaches a selected shell, styles, scripts, manifest, and some images. It does not precache every page-specific script or the advertised study PDFs; those PDFs are not present in the repository. Firebase Realtime Database requests are bypassed, so student records/forum data are not made available offline. |
| Offline fallback | **Partially implemented** | Navigation is network-first; on network failure it returns an exact cached navigation or falls back to `index.html`. This is a basic app-shell fallback, not a page-specific offline screen. It was not tested with a browser offline. |
| Update handling | **Partially implemented** | New service workers call `skipWaiting`, remove older cache names, and claim clients. There is no `updatefound`/`controllerchange` UI, user update prompt, or explicit reload strategy. Existing open pages may continue with already-loaded code until navigated/reloaded. |
| Mobile viewport | **Working in source** | Application pages use `width=device-width, initial-scale=1.0` (one uses the compact equivalent). Visual behavior on physical devices remains unverified. |
| Installability | **Partially implemented; browser result unverified** | `name`, `short_name`, `start_url`, and `display: standalone` are present. The manifest's primary icon list lacks declared 192×192 and 512×512 entries, which common Chromium installability checks expect. The page must also be served over HTTPS (or localhost for development). Browser criteria vary and evolve; MDN's current guide lists the manifest requirements and explains platform-specific install behavior: [Making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable). |

The manifest includes shortcut entries for Events, Dashboard, Resources, Forum, and Download App. Shortcuts do not replace the main app icon list. A 512×512 maskable image exists but is not currently declared as a maskable manifest icon.

### Offline limits visible in source

The service worker caches an app shell and assets, not the whole application as a guaranteed offline product. Several resource entries are placeholders, and no syllabus/notes PDFs are tracked in the repository. Dashboard, insights, profile, and forum data come from Firebase and are not stored in the service worker cache. The `download.html` copy overstates offline notes/syllabus availability relative to the checked-in assets and cache list.

## 3. Capacitor, Cordova, and native project search

**Capacitor:** Not configured. No `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/ios`, `capacitor.config.ts`, `capacitor.config.json`, or Capacitor initialization/native plugin calls were found in the repository.

**Cordova:** Not configured. No Cordova project files, `config.xml`, `cordova` package/dependency, or `cordova.plugins` use was found.

**Android/iOS source projects:** No `android/` or `ios/` directory appears in the repository file listing. No Flutter or React Native project markers/dependencies were found.

This conclusion is from a repository-wide text and file search, excluding Git internals and the APK binary. The APK archive was examined separately below.

## 4. Android APK inspection

One APK was found: `assets/csdept-portal.apk` — **1,492 bytes** (about **0.0014 MiB**).

| Field | Extracted value / result |
|---|---|
| Self-declared application ID | `com.gracevalley.csdept.portal` |
| Self-declared version name | `1.0.0` |
| Self-declared version code | `1` |
| Self-declared minimum SDK | `21` |
| Self-declared target SDK | `34` |
| Declared permissions | `INTERNET`, `ACCESS_NETWORK_STATE` |
| Signing | **Invalid/unverifiable.** `jarsigner` reported `META-INF/CERT.SF` unparsable and treated the archive as unsigned; no valid signer certificate was verified. `apksigner` could not verify because the manifest is malformed. |
| App type | **Unknown; not attributable to Capacitor/TWA/native framework from evidence.** The manifest declares a launcher `MainActivity`, but does not identify a WebView or framework. |
| Installability/package integrity | **Malformed; do not distribute as an installable release APK.** `aapt` reported an invalid/corrupt resource table; `apkanalyzer` reported an unknown chunk type; `apksigner` reported a malformed manifest. The archive contains a plain-text XML `AndroidManifest.xml` where Android tooling expects compiled binary XML, a 68-byte invalid resource table, and a 108-byte DEX containing only a DEX header and zero-filled remainder. |

Inspection was static only: `jar tf`, Android SDK `aapt`, `apkanalyzer`, `apksigner`, `jarsigner`, and archive-byte inspection. The APK was not installed, launched, or modified. Extracted manifest fields are **self-declared only** because the package is malformed; they are not proof that it can be installed or that the stated application identity is authentic.

`download.html` calls this package “clean, verified & malware-free,” but the repository contains no verifiable signature or scan evidence supporting that statement. Do not rely on that claim.

## 5. Missing mobile capabilities

- No confirmed installable/signable Android package or reproducible mobile build process.
- No native Android/iOS project, native plugin integration, push notification wiring, app links/deep links, native share handling, or store metadata/release pipeline found.
- No complete offline resource bundle, offline data synchronization, or user-facing update flow.
- No browser/device matrix or installability report. Runtime PWA registration, installation, and offline behavior remain unverified.
- Primary manifest icons do not enumerate the available 192×192 and 512×512 assets.
- Student data and forum functionality remain network/Firebase dependent; the service worker bypasses Firebase Realtime Database hosts.

## 6. Alternative technology assessment

| Option | Fit with existing code | Maintenance | Android / iOS | Native functionality and store distribution |
|---|---|---|---|---|
| **PWA only** | **Best immediate fit:** retains current HTML/CSS/JS and static hosting. | Lowest; one web app and deployment. | Broad browser access; installation UX differs by browser/OS. | Web APIs only. Can be installed from supported browsers; no conventional Play Store package by itself. Offline quality depends on completing the service worker/resource work. |
| **PWA + Capacitor** | Good if native plugin access becomes a real requirement; Capacitor is designed to add to an existing JavaScript web app and can bridge native plugins. | Medium/high; maintain web app plus Android/iOS projects, SDKs, signing, plugin compatibility, and store releases. | Android and iOS. | Native plugins and app-store packages; requires a genuine build/sign/release pipeline. No current Capacitor evidence exists. [Capacitor docs](https://capacitorjs.com/docs/getting-started) |
| **Trusted Web Activity (TWA)** | Good Android store path if the PWA meets requirements and should remain web-first. | Medium; Android packaging/asset links/signing in addition to web maintenance. | Android only; iOS continues as PWA/browser. | Opens verified website content fullscreen using the browser runtime. Digital Asset Links verify the app/site relationship; it does not add a native feature bridge like Capacitor. Current APK is not evidence of TWA. [Android TWA guide](https://developer.android.com/develop/ui/views/layout/webapps/guide-trusted-web-activities-version2) |
| **Flutter** | Poor fit for incremental reuse; UI and most app behavior would be rewritten in Dart. | High; separate mobile application architecture and release lifecycle. | Android and iOS. | Natively compiled multi-platform apps and platform plugins; appropriate if a full mobile product is required, not a thin wrapper for this site. [Flutter platform docs](https://docs.flutter.dev/platform-integration) |
| **React Native** | Poor fit for the current plain DOM app; UI would need a React Native rewrite. Some non-UI JavaScript logic could be reused after refactoring. | High; new framework, native build tooling, dependencies, and release process. | Android and iOS. | React components render platform-backed native views and can call platform APIs; no React/React Native setup is present. [React Native components](https://reactnative.dev/docs/intro-react-native-components) |

## 7. Recommended architecture

1. Treat the existing website as the canonical product and finish it as a **PWA-only application** first.
2. Correct the manifest to declare actual 192×192 and 512×512 icons, add the maskable icon with the proper purpose, and verify the deployed manifest/icon responses in supported browsers.
3. Align install instructions and offline claims with what is actually cached. Add the intended resources to the repository/cache only after confirming their distribution rights and content.
4. Add a deliberate update notice/reload experience and test offline navigation, first install, and update activation on Android Chrome/Samsung Internet and iOS Safari.
5. Rebuild or remove the current APK. If Play Store distribution is required without native features, evaluate a TWA against the verified production PWA and store requirements. If native APIs/plugins become necessary, choose Capacitor as the web-code reuse path. Do not infer the current APK's framework.

## 8. Migration risks

- A PWA-to-Capacitor/TWA transition requires domain ownership verification, package ID/version planning, signing keys, Android SDK/build configuration, and a reproducible CI release process. The existing APK cannot serve as a trusted signing/build baseline.
- The student portal depends on Firebase and currently has authentication/rules mismatches described in the earlier audit. A mobile wrapper would carry those risks into the installed app; wrapping does not fix backend authorization.
- Caching private HTML/data incorrectly could expose stale content on shared devices. The current worker bypasses Firebase database requests; preserve authorization boundaries when expanding offline support.
- TWA depends on a verified relationship between the Android package and the served website; if verification fails, browser UI may appear. It is Android-only.
- Capacitor introduces platform-specific testing, plugin maintenance, signing, store policy, privacy declarations, and app update responsibilities.
- Rewriting in Flutter or React Native duplicates UI and may cause web/mobile feature drift.

## 9. Recommended implementation stages

1. **Repair PWA metadata:** declare correct icons and purposes; verify manifest, `start_url`, scope, MIME type, and HTTPS behavior.
2. **Define actual offline scope:** identify available, approved resources; cache them intentionally; document which authenticated features remain online-only.
3. **Harden service-worker lifecycle:** add clear update UX, test fallback behavior, and ensure only safe content is cached.
4. **Browser/device verification:** test install prompt/manual installation, standalone launch, viewport/layout, offline launch, update activation, and Firebase-dependent behavior across representative Android/iOS browsers.
5. **Resolve APK disposition:** keep it unpublished until recreated from a documented build and verified with Android package/signature tools; otherwise remove the download offer in a separately approved change.
6. **Decide on store packaging:** if required, assess TWA first for a web-only product; select Capacitor if native plugins are needed. Consider Flutter/React Native only with an approved full mobile rewrite scope.
7. **Release governance:** establish package/version ownership, signing-key custody, privacy review, artifact scans, staged rollout, and rollback procedures before any store release.

## Final recommendation

**Continue with PWA-only as the primary mobile architecture for now.** The repository already contains the right web foundation, but its install metadata and offline promise need completion and browser verification. The only APK found is malformed and unsigned/unverifiable, so it should not be distributed. There is no repository evidence supporting Capacitor or Cordova. If Android app-store distribution becomes a requirement without native features, evaluate a new TWA package; adopt Capacitor only when a concrete native capability justifies the extra platform maintenance.

### References

- [MDN: Making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
- [MDN: Offline and background operation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation)
