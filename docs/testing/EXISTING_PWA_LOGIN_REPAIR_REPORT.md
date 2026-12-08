# Existing PWA Preservation and Login Repair Report

## Summary

The existing static HTML/CSS/JavaScript PWA was preserved. The login code now authenticates through Firebase Authentication and accepts identity/role only from the signed-in UID's trusted `authUsers/<uid>` mapping. It no longer reads plaintext passwords from Realtime Database or treats localStorage values as a signed-in session.

The candidate production hostname `csdept.vercel.app` is recorded as pending but remains blocked by the existing exact-host guard. No Firebase project/configuration, database rules, Vercel setting, production account, or production data was changed.

## Root cause

Before this repair, `security.js` used the legacy flow: it read `globalStudentDB/<regNo>` before authentication and compared the submitted password against `record.password` in browser JavaScript. `login.html` loaded the Auth SDK, but the login flow never called Firebase Auth. The current database rules require `auth != null` for `globalStudentDB` record reads and use `authUsers/<uid>` to identify the authenticated student. Therefore the old read was denied even on a permitted production hostname.

Separately, `resolveFirebaseEnvironment()` allows only the exact hostname `computer-science-main.vercel.app` for production. `csdept.vercel.app` remains an unapproved candidate and fails closed. It was not added to the active production host set.

## Existing PWA behavior preserved

- `manifest.json` is unchanged: app name, start URL, scope, standalone display mode, theme, shortcuts, and existing icon declarations/assets remain intact.
- `pwa-client.js` is unchanged. Install prompts and instructions remain; a waiting worker is activated only after the user selects “Reload to update”, and reload occurs after the approved worker takes control.
- `offline.html` is unchanged and remains the same public offline fallback.
- `sw.js` cache policy, allowlist, scope, cache prefix, network-only navigation behavior, Firebase bypass, and offline fallback are unchanged. Its cache version is bumped from v11 to v12 so this release is detected. The v11 cache is removed only when the new worker activates after the existing user-approved update flow.
- No service worker is unregistered. The manifest identity and scope are unchanged; no reinstall or browser-storage clearing is required. Legacy session keys remain in browser storage but are ignored.
- PWA verification uses source and mocked service-worker tests. Existing installation behavior on actual devices was not exercised.

## Files inspected

`manifest.json`, `sw.js`, `pwa-client.js`, `offline.html`, PWA-related selectors in `style.css`, `phase4.css`, and `phase6.css`, PWA JavaScript, `tests/pwa.test.cjs`, mobile/PWA reports, `security.js`, `login.js`, `login.html`, `database.rules.json`, `.firebaserc`, `firebase.json`, `vercel.json`, auth/session consumers, Firebase safety tests, and emulator availability.

## Files modified

| File | Change | Safety/compatibility reason |
| --- | --- | --- |
| `security.js` | Replaces browser password comparison and client-stored sessions with Firebase Auth sign-in, one-time Auth-state restoration, and trusted UID mapping reads. Roles are accepted only from `authUsers/<uid>`. Keeps the existing production config and active hostname set. Adds `csdept.vercel.app` as an exposed pending candidate only; it remains unapproved and blocked. | Firebase rules receive a real Auth identity. Forged localStorage flags no longer create a session. No student data is read before Auth. |
| `login.js` | Calls the new Auth-based `CSAuth.signIn`, preserves password whitespace, gives safe mapping/host/auth errors, and logs only an error code. | Avoids client-side password comparison and credential-bearing console output. |
| `index.html` | Loads the existing Firebase Auth compat SDK alongside the existing SDKs. | Allows the shared homepage navigation/session UI to restore an Auth session without changing PWA metadata. |
| `cjp-exact.js` | Changes login/logout UI state to use async Auth-derived session data; removes localStorage session fallback. | Keeps displayed role/name linked to a trusted mapping. |
| `script.js` | Removes the dormant legacy localStorage session fallback from its login UI helper. | Avoids leaving a second implementation that trusts client-controlled session keys. |
| `c-programs.html` | Removes a dead inline logout handler that cleared localStorage keys for a nonexistent `#logoutBtn`; the shared navbar uses `CSAuth.logout()`. | Avoids preserving a second legacy logout path; unrelated user storage is not cleared. |
| `sw.js` | Bumps cache version v11 to v12 only. | Causes installed clients to discover the new release while retaining user approval before activation/reload. |
| `tests/auth-login.test.cjs` | Adds mocked synthetic tests for Auth alias login, UID mapping, role validation, stale localStorage rejection, logout, blocked pending host, and unchanged rule requirements. | No Firebase endpoint or real account is used. |
| `tests/auth-emulator.integration.cjs` | Adds a loopback-only integration test that creates, signs in, and removes only synthetic Auth/Database fixtures and checks own/unauthenticated/cross-student reads. | Explicitly requires demo project and loopback emulator environment before any request; it cannot address a remote host. **Not run** because Firebase CLI/emulators are unavailable. |
| `tests/pwa.test.cjs` | Updates cache-version expectations and adds a regression check that update activation/reload remains user-approved. | Confirms service worker upgrade and PWA behavior remain compatible. |
| `docs/testing/EXISTING_PWA_LOGIN_REPAIR_REPORT.md` | This report. | Records the implementation and its verification limits. |

`login.html`, `database.rules.json`, `.firebaserc`, `firebase.json`, `vercel.json`, `manifest.json`, `pwa-client.js`, and `offline.html` were inspected and left unchanged.

## Authentication changes

- Registration number maps to the existing documented alias scheme: `<lowercase-registration-number>@cs-database-42dd0.firebaseapp.com`; `ADMIN` maps to `admin@cs-database-42dd0.firebaseapp.com`.
- Emulator mode uses `<lowercase-registration-number>@demo-cs-dept-local.test` and the existing explicit Auth/Realtime Database emulator endpoints.
- After Firebase Auth sign-in, the client reads only `authUsers/<authenticated uid>`, verifies the mapped registration number matches the one entered, and derives name/role from that trusted record. Missing, invalid, or mismatched mappings cause sign-out and no session.
- Session restoration uses Firebase Auth `currentUser` and the trusted mapping. Firebase Auth's own persistence is used; the app no longer trusts `isLoggedIn`, registration/name localStorage values, or the old session JSON.
- Passwords are never compared with database fields in browser code. Failed Auth credentials receive a generic message; logs contain only error codes.
- The existing rules remain unchanged and continue to require Auth/mapping for private reads. No public-read exception was added.

The repository documents aliases and a migration from legacy database passwords, but production Auth users/mappings were not inspected. If those aliases and mappings do not already exist, users will need an administrator-approved migration or reset/provisioning before this login flow can succeed. No production migration was run. The current `scripts/migrate-auth.cjs` is emulator-only and must not be pointed at production; historical instructions in `FIREBASE_SECURITY_SETUP.md` need an approved, current production migration procedure before use.

## Tests executed and results

Offline command:

```text
node --test tests/auth-login.test.cjs tests/firebase-safety.test.cjs tests/navbar.test.cjs tests/pwa.test.cjs tests/mobile-bottom-nav.test.cjs
```

**Result: 45 passed, 0 failed.** This includes eight new Auth/config/rules mock tests, existing Firebase isolation tests, navbar/mobile tests, PWA tests, and one PWA update-approval regression test. These are offline/mock or static tests; they do not prove actual Firebase Emulator behavior.

Syntax checks passed for `security.js`, `login.js`, `cjp-exact.js`, `script.js`, `nav-upgrade.js`, `sw.js`, `pwa-client.js`, and both new Auth test files. Targeted `git diff --check` passed; Git emitted only line-ending normalization warnings.

## Emulator tests not executed

The Auth and Database emulator ports `127.0.0.1:9099` and `127.0.0.1:9000` (and UI `127.0.0.1:4000`) were not listening. `firebase` is not installed/available, and `npx.cmd --no-install firebase --version` reports that the command is not recognized. Java 21 is present.

An ephemeral Firebase CLI download was attempted without changing repository dependencies and was blocked by network `EACCES`. An elevated retry was rejected by automatic approval review because the earlier emulator-safety instruction requires reporting a missing CLI rather than installing it without approval. I did not retry through another path. Consequently, these required runtime checks remain **blocked/not run**:

- Synthetic Firebase Auth sign-in against a running Auth Emulator.
- Realtime Database rules enforcement for unauthenticated, own-record, and cross-student requests.
- Browser `login.html` flow and request capture against real local emulator endpoints.
- Actual installed-PWA update, offline, and browser/device compatibility.

When an approved Firebase CLI is available, the synthetic integration test is intended to run only with explicit environment values and an explicit demo project, for example:

```powershell
$env:FIREBASE_PROJECT_ID = 'demo-cs-dept-local'
$env:GCLOUD_PROJECT = 'demo-cs-dept-local'
$env:FIREBASE_EMULATOR_MODE = 'true'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
$env:FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000'
firebase emulators:exec --only auth,database --project demo-cs-dept-local "node tests/auth-emulator.integration.cjs"
```

Do not omit `--project`; `.firebaserc` still defaults to production.

## Production blockers and approvals

1. A Vercel administrator must verify that `csdept.vercel.app` is the intended production alias and is attached to the correct Vercel production project/deployment. Until approved, the code keeps it outside `PRODUCTION_HOSTS`.
2. A Firebase administrator must confirm Email/Password Auth is enabled and the exact canonical origin is in Firebase Auth authorized domains.
3. A department/data owner must confirm whether production Auth aliases and UID mappings already exist. If they do not, approve a protected backup, production migration/reset plan, mapping validation, staged cutover, and rollback plan. No student accounts were enumerated.
4. A release owner must approve a later code deployment after emulator/staging tests pass. No production deployment is authorized or performed here.

## Safety confirmation

No production Firebase endpoint was requested. No student records, production Auth users, or credentials were accessed. No accounts were created/migrated/reset. `database.rules.json` and production settings were not changed. No Firebase or Vercel deployment occurred. The pending hostname remains blocked. No dependency was installed, and no migration script was run.

## Phase 6.2.1 host-marker update — 2026-12-08

The earlier references in this report to pending host `csdept.vercel.app` are historical. Phase 6.2.1 updates `PENDING_PRODUCTION_HOST` to `gvc-cs.vercel.app`; it remains excluded from the exact `PRODUCTION_HOSTS` allowlist until Vercel ownership and Production assignment are explicitly verified. No Firebase/Vercel setting or deployment was changed. See [`PRODUCTION_LOGIN_HOST_DIAGNOSIS.md`](PRODUCTION_LOGIN_HOST_DIAGNOSIS.md) for current requirements and local verification.
