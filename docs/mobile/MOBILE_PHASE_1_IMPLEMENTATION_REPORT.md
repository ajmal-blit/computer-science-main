# Mobile Phase 1 — PWA Improvement Implementation Report

## Summary

Implemented the PWA-focused improvements from `MOBILE_TECHNOLOGY_AUDIT.md`. The app remains a static HTML/CSS/JavaScript PWA; no Capacitor, Cordova, Flutter, or React Native tooling was added. The existing APK remains in `assets/` but is no longer linked or advertised by the download page.

## Changes

| File | Change | Safety / reason |
|---|---|---|
| `manifest.json` | Declares the existing 192×192 and 512×512 general icons, the 512×512 maskable icon with `purpose: maskable`, and the existing 180×180 touch icon. Normalized `start_url` to `./index.html`; retained `scope: ./`, `display: standalone`, app name and `theme_color`. Removed the APK wording from the Download shortcut. | Uses only existing assets and supplies the primary install icons while preserving the configured app identity and navigation scope. |
| `sw.js` | Replaced broad page/dynamic caching with an explicit allowlist of public static resources and a dedicated offline fallback. Navigation responses are network-only and never cached. Unlisted requests, Firebase hosts, cross-origin requests, non-GET requests, and requests with Authorization headers bypass cache handling. Static responses marked `private` or `no-store`, or carrying `Set-Cookie`, are not cached. Cache cleanup now removes only older `csdept-portal-*` caches. Bumped cache version to v11. | Prevents authenticated HTML and Firebase/API data from entering the service worker cache. Keeps unrelated origin caches intact. |
| `offline.html` | Added a standalone responsive offline message with no scripts, Firebase SDK, student data, or external stylesheet dependency. | Gives network-failed navigations a safe public fallback that is available from the worker cache. |
| `pwa-client.js` | Rebuilt the client controller as a valid IIFE. Preserved the install prompt and iOS instructions. Detects `updatefound` and waiting workers, shows an accessible “Reload to update” / “Later” notice, and sends `SKIP_WAITING` only after the user chooses to update. Reloads on `controllerchange` only after that approval. | Does not automatically replace the active worker or reload a page while a user may have unsaved work. The notice asks the user to save work and choose when to reload. |
| `download.html` | Removed the APK download card/link and package/security claims. Kept browser PWA installation instructions. Replaced unsupported complete-offline notes/forum/instant-update claims with an accurate description of the limited public offline fallback and online-only student/forum data. | The malformed APK is not promoted. The APK file itself was not deleted or altered. |
| `phase6.css` | Raised common navigation, login, menu, and PWA install control minimum hit areas to 44px. | Improves mobile touch usability without a broad redesign. Existing focus-visible styles remain. |
| `tests/pwa.test.cjs` | Added seven Node built-in tests covering manifest and icon assets/dimensions, precache assets/privacy scope, cache cleanup, navigation fallback/non-caching, private response rejection, user-approved activation, HTML metadata, and APK download removal while preserving the APK file. | Uses local source, mock service-worker APIs, and synthetic responses only. No Firebase request is made. |

## Responsive and accessibility source review

All 12 application HTML pages have a viewport meta tag and manifest link. The 11 pages with the shared site navigation load `nav-upgrade.js` and include the existing mobile menu controls; the login page uses a simplified header with a home link. Existing CSS contains responsive breakpoints and mobile overflow handling, including scrollable navigation/table areas, and `nav-upgrade.js` sets menu labels, `aria-controls`, `aria-expanded`, keyboard Escape handling, and dropdown state. Focus-visible styles remain in the site styles. Common tap controls now have a 44px minimum height.

This was source inspection, not visual device testing. CSS can still have page-specific overflow or layout issues at particular viewport sizes; physical Android/iOS and browser checks remain necessary.

## Verification

- `node --test tests/pwa.test.cjs`: **7 passed, 0 failed**.
- `node --check pwa-client.js`: passed.
- `node --check sw.js`: passed.
- `node --check tests/pwa.test.cjs`: passed.
- `JSON.parse(manifest.json)`: passed.
- Tests verified each manifest icon and shortcut icon references an existing PNG and that declared PNG dimensions match the files.
- Tests verified every precache path exists and the precache excludes dashboard, forum, login, security helper, and student-data paths.
- Tests simulated network navigation, offline fallback, cache-write policy, and explicit update approval using mock service-worker objects.
- Tests confirmed `assets/csdept-portal.apk` still exists and `download.html` no longer contains an APK link or unsupported APK/offline claims.

No dependency install, browser launch, Firebase access, build, deployment, commit, or push occurred.

## Limitations and remaining work

- Install prompts, update UI layout, service-worker lifecycle, and offline navigation have not been exercised in a real browser or on physical devices.
- Offline scope intentionally covers the public fallback and selected static assets only. Notes, course documents, forum, and student records are not available offline.
- A browser test matrix should verify first install, update waiting/approval, offline fallback, cache eviction, and responsive layouts on current Android and iOS browsers.
- The APK remains in the repository but has no download link. Its disposition should be decided separately; it was not deleted or rebuilt.
