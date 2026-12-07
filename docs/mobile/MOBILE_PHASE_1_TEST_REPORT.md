# Mobile Phase 1 — Test Report

## Result

**Passed: 7 tests, 0 failures.** Checks ran locally with Node's built-in test runner and mocked service-worker APIs. No Firebase endpoint or browser was contacted.

## Executed commands

```text
node --test tests/pwa.test.cjs
node --check pwa-client.js
node --check sw.js
node --check tests/pwa.test.cjs
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"
```

## Test coverage

| Test | Result |
|---|---|
| Manifest name, short name, `start_url`, scope, display mode, and theme color | Pass |
| Manifest icons, shortcut icons, local file existence, PNG format and dimensions | Pass |
| Service worker JavaScript syntax and existing allowlisted precache resources | Pass |
| Precache excludes authenticated pages and student-data helper paths | Pass |
| Old app cache cleanup is limited to the `csdept-portal-*` cache namespace | Pass |
| Navigation response is never cached; failed navigation uses offline fallback | Pass |
| Only allowlisted static files cache; private responses are rejected | Pass |
| `skipWaiting` is not called during install and responds to explicit client approval | Pass |
| All application HTML pages have viewport and manifest metadata | Pass |
| Responsive navigation controls, focus styles, menu ARIA source hooks and touch target rule | Pass (source assertions) |
| Download page contains no APK link or unsupported offline claims; APK file remains present | Pass |

## Not verified in this run

- Rendering and overflow on a real browser/device at representative viewport widths.
- Actual install prompt availability or PWA installability scoring in browser tooling.
- Real service worker registration, waiting-worker update UI, activation, offline transition, or reload.
- Real network behavior and CDN caching headers after hosting/deployment.
- The APK package itself was not opened, installed, modified, or removed.

These are runtime/device checks; the current results establish static configuration, syntax, local asset validity, and mocked service-worker policy only.
