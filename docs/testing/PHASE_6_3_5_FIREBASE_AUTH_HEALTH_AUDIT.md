# Phase 6.3.5 — Comprehensive Firebase and Authentication Health Audit

**Audit Date:** 2026-12-09  
**Auditor Role:** Senior Firebase Security Engineer & Authentication Specialist  
**Scope:** Local codebase, Firebase configuration, Firebase Authentication flows (student & admin), Realtime Database rules, forum validation/security, session & browser security, PWA compatibility, and local Firebase Auth/Database Emulator verification (`demo-cs-dept-local` on `127.0.0.1:9099` and `127.0.0.1:9000`).  
**Safety Compliance:** Audit and diagnostic only. Zero production Firebase/Vercel endpoints, accounts, or student records were accessed. Zero source files, database rules, PWA assets, or deployment settings were modified.

---

## 1. Executive Summary

A full static, configuration, and live local-emulator audit of the Grace Valley College CS Department Portal shows that the **core Firebase Authentication + `authUsers/<uid>` trusted mapping architecture and Realtime Database rules are fundamentally sound for local/emulator operation**, and **all six previously reported forum security weaknesses are now blocked (`HTTP 401 Permission denied`, `stateChanged: false`) by the current `database.rules.json`**.

However, the audit identified **one Critical production-readiness gap**, **four High-priority blockers/risks**, and **six Medium functional/architectural defects**:

1. **Critical (`CRIT-01`):** Production readiness cannot be certified because (a) `PRODUCTION_HOSTS` in `security.js` allows only `computer-science-main.vercel.app` while blocking `gvc-cs.vercel.app` and `csdept2026.vercel.app`; (b) the Firebase Auth migration/implementation in the working tree is not yet in `HEAD`; and (c) production Firebase Email/Password enablement, authorized domains, and `authUsers/<uid>` mappings in `cs-database-42dd0` remain unverified (as required by safety rules).
2. **High (`HIGH-01`):** The checked-in integration suite `node tests/auth-emulator.integration.cjs` **fails immediately on line 273 (`401 !== 200`)** against the live emulator. This is a **test implementation bug**, not a rule weakness: `forumQuery()` and `forumAnswer()` in `tests/auth-emulator.integration.cjs` still send `new Date().toLocaleString()`, whereas current `database.rules.json` requires ISO-8601 `YYYY-MM-DDTHH:mm:ss.sssZ` timestamps. Additionally, `firebase emulators:exec` injects `FIREBASE_CONFIG`, causing the harness's strict env guard to abort.
3. **High (`HIGH-02`, `HIGH-03`, `HIGH-04`):** No server-side per-account login brute-force protection exists (`login.js` throttling is client-side `sessionStorage` UX only); no server-side forum posting quota exists and forum reads expose student `regNo` values to all mapped users; and the strict `vercel.json` CSP (`default-src 'self'` acting as `frame-src`, no `http://127.0.0.1` connect-src for local staging, and potential RTDB long-polling fallback impact) has not yet been browser-verified in staging.

### Major Area Status Matrix

| Audit Area | Status | Summary |
|---|---|---|
| Offline Unit / Static Test Suite (`node --test tests/*.test.cjs`) | **PASS** | 65/65 passed, 0 failed, 0 skipped. |
| JS/CJS Syntax & JSON Validation & `git diff --check` | **PASS** | 26 JS/CJS files valid; 7 JSON files valid; no whitespace errors. |
| Firebase Local Emulator Config & CLI Safety | **PASS** | `.firebaserc` defaults to `demo-cs-dept-local`; `firebase.json` binds `127.0.0.1:9099` and `9000` with `database.rules.json`. |
| Production Firebase Config & Hosting Alignment | **FAIL / BLOCKED** | Hostname mismatch (`gvc-cs.vercel.app` / `csdept2026.vercel.app` blocked), uncommitted working tree vs `HEAD`, unverified production Auth console state. |
| Student Auth Flow (Local Emulator) | **PASS (with Medium/Low findings)** | Alias normalization, Auth login, `authUsers/<uid>` verification, missing/mismatched mapping sign-out verified; 3x redundant `getSessionAsync()` calls & 80-vs-100 char name bug found. |
| Admin Auth Flow (Local Emulator) | **PASS (with Medium findings)** | Both `ADMIN` and `GVAZSCS990` with `role: 'admin'` verified against Auth + RTDB rules; unhandled transaction rejections & bulk `globalStudentDB` photo downloads found. |
| Realtime Database Security Rules (`database.rules.json`) | **PASS (with High/Medium gaps)** | Unauthenticated, cross-student, privilege escalation, and unlisted paths (`attendance`, `results`, `resources`, `announcements`) all return `401`. Lacks schema `.validate` on non-forum paths and forum rate limits. |
| Forum 6-Case Investigation (Live Emulator) | **PASS (Rules) / FAIL (Test Harness)** | All 6 attack/malformed cases return `HTTP 401` (`stateChanged: false`) under current rules; `tests/auth-emulator.integration.cjs` fails due to stale `toLocaleString()` timestamps. |
| Session & Browser Security | **BLOCKED (Browser) / PARTIAL PASS (Static)** | Static CSP and `auth-pending` verified; `frame-src` / RTDB fallback / real browser login-logout-refresh flows remain unverified in a live browser. |
| PWA Compatibility | **PASS (Static) / BLOCKED (Device)** | Manifest, icons, `sw.js` v12, offline fallback, and user-approved update flow intact; `my-card.html` omits `pwa-client.js`. Live browser/device install/update untested. |

---

## 2. Firebase Configuration Findings

### Configuration Inventory
- **Production config (`security.js:6-14`):** `projectId: 'cs-database-42dd0'`, `authDomain: 'cs-database-42dd0.firebaseapp.com'`, `databaseURL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app'`. Selected **only** when `window.location.hostname` is in `PRODUCTION_HOSTS` (`Set(['computer-science-main.vercel.app'])`).
- **Emulator config (`security.js:15-21,57-68`):** `projectId: 'demo-cs-dept-local'`, `databaseURL: 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb'`, Auth emulator `http://127.0.0.1:9099`, email alias domain `demo-cs-dept-local.test`. Activated **only** on `localhost` or `127.0.0.1` with `?firebaseEnv=emulator` (persisted per tab in `sessionStorage.cs_firebase_environment`).
- **Firebase CLI & Emulator files:**
  - `.firebaserc`: `{"projects":{"default":"demo-cs-dept-local"}}` — safe local default.
  - `firebase.json`: binds `database.rules` to `database.rules.json`, `singleProjectMode: true`, Auth `127.0.0.1:9099`, Database `127.0.0.1:9000`, UI `127.0.0.1:4000`.
  - `scripts/firebase-env-safety.cjs`: strictly rejects `cs-database-42dd0`, requires `APP_ENV=local`, `FIREBASE_EMULATOR_MODE=true`, exact loopback hosts/URL, and rejects `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT`, `GCLOUD_PROJECT`, `FIREBASE_CONFIG`, `FIREBASE_TOKEN`.
- **Firebase SDK imports:** All 12 active HTML pages (`index.html`, `login.html`, `dashboard.html`, `forum.html`, `insights.html`, `my-card.html`, `c-programs.html`, `events.html`, `hope.html`, `resources.html`, `download.html`, `about-developers.html`) import `firebase-app-compat.js`, `firebase-auth-compat.js`, and `firebase-database-compat.js` v9.22.1 from `https://www.gstatic.com`, followed by `security.js`. No duplicate `initializeApp()` calls exist (`security.js:82` guards on `firebase.apps.length`).

### Detailed Configuration Findings

#### `CRIT-01` (Critical | Configuration Problem & Unverified Assumption) — Production Hostname Allowlist, Uncommitted Auth Code, and Unverified Production Firebase State
- **Affected file / path:** `security.js:6-38`, `docs/testing/PRODUCTION_LOGIN_HOST_DIAGNOSIS.md`
- **Root cause:**
  1. `PRODUCTION_HOSTS` only permits `computer-science-main.vercel.app`. `PENDING_PRODUCTION_HOST` (`gvc-cs.vercel.app`) and previously reported `csdept2026.vercel.app` throw `'Firebase is disabled on this host. Configure an approved environment explicitly.'` before Firebase initializes.
  2. The working-tree Firebase Auth implementation (`security.js`, `login.js`, etc.) has not been committed or deployed; `HEAD` still contains the legacy plaintext DB password lookup, which is incompatible with `database.rules.json` (`auth != null`).
  3. Whether project `cs-database-42dd0` has the **Email/Password** provider enabled, canonical production origin(s) in **Authorized domains**, and Auth accounts + `authUsers/<uid>` mappings provisioned is unknown (production was not accessed).
- **Reproduction steps:** Load `login.html` on `gvc-cs.vercel.app` or any preview/alias domain outside `PRODUCTION_HOSTS` and attempt sign-in.
- **Actual evidence:** `tests/auth-login.test.cjs` lines 103–115 confirm `CSAuth.initFirebase()` throws `/Firebase is disabled on this host/` on `gvc-cs.vercel.app` and `feature-123-example.vercel.app`.
- **Impact:** 100% login failure on any domain other than `computer-science-main.vercel.app`, and 100% login failure in production if Email/Password provider or `authUsers/<uid>` mappings are absent.
- **Recommended remediation:** Obtain Vercel ownership/canonical-host confirmation for `gvc-cs.vercel.app` / `csdept2026.vercel.app`; confirm Email/Password provider, authorized domains, and account migration in `cs-database-42dd0`; then update `PRODUCTION_HOSTS` only via an approved release.
- **Staging verification required:** Yes (full staging Firebase project + Vercel preview/staging alias).

#### `HIGH-04` (High | Potential Risk & Configuration Problem) — CSP `frame-src` Fallback and RTDB Long-Polling / Staging Header Compatibility
- **Affected file / path:** `vercel.json:89-90`
- **Root cause:** `vercel.json` defines `default-src 'self'; script-src 'self' https://www.gstatic.com; ... connect-src 'self' https://*.firebaseio.com https://*.firebasedatabase.app wss://*.firebaseio.com wss://*.firebasedatabase.app https://*.googleapis.com https://*.googleusercontent.com https://www.gstatic.com https://*.gstatic.com; ... upgrade-insecure-requests`, with **no `frame-src` directive** (so `frame-src` inherits `'self'`).
- **Reproduction steps:**
  1. Serve the site locally with `vercel.json` headers and `?firebaseEnv=emulator` -> `upgrade-insecure-requests` and HTTPS-only `connect-src` block `http://127.0.0.1:9099` and `http://127.0.0.1:9000`.
  2. Connect from a network where WebSockets (`wss://`) are blocked, forcing Firebase Realtime Database compat SDK v9.22.1 to fall back to JSONP `<script>` / hidden `<iframe>` long-polling against `*.firebasedatabase.app`.
- **Actual evidence:** Inspected `vercel.json:89-90` and confirmed no browser CSP test has been executed to date (`PHASE_6_3_1` & `PHASE_6_3_2`).
- **Impact:** RTDB connections on WebSocket-blocked campus/mobile networks could fail silently under `script-src` / `frame-src` restrictions, and local staging with production `vercel.json` headers breaks emulator traffic.
- **Recommended remediation:** Test the full login, dashboard, and forum flows in a staging browser with `vercel.json` headers active (including simulated WebSocket blocking) to observe whether Firebase Auth helper frames or RTDB fallback frames are triggered before narrowing or adjusting CSP.
- **Staging verification required:** Yes.

#### `LOW-02` (Low | Configuration / Documentation Problem) — Stale Production Migration Instructions & `firebase emulators:exec` Conflict
- **Affected file / path:** `docs/phase-6/FIREBASE_SECURITY_SETUP.md:23-96`, `docs/testing/EXISTING_PWA_LOGIN_REPAIR_REPORT.md:88`, `tests/auth-emulator.integration.cjs:31`
- **Root cause:**
  1. `FIREBASE_SECURITY_SETUP.md` still states `.firebaserc` targets `cs-database-42dd0` and documents running `scripts/migrate-auth.cjs` with `GOOGLE_APPLICATION_CREDENTIALS`, even though `.firebaserc` now defaults to `demo-cs-dept-local` and `scripts/firebase-env-safety.cjs` explicitly forbids `GOOGLE_APPLICATION_CREDENTIALS` and production projects.
  2. `EXISTING_PWA_LOGIN_REPAIR_REPORT.md` recommends `firebase emulators:exec ... "node tests/auth-emulator.integration.cjs"`, which fails because `firebase emulators:exec` injects `FIREBASE_CONFIG` into the child process environment, triggering `auth-emulator.integration.cjs:31` to reject it.
- **Actual evidence:** Executed `firebase emulators:exec --only auth,database --project demo-cs-dept-local "node tests/auth-emulator.integration.cjs"` -> exited with code 1: `Emulator integration test failed: Remove FIREBASE_CONFIG; implicit credentials and project overrides are forbidden.`
- **Impact:** Developer confusion and failed CI/local test runs when following documentation.
- **Recommended remediation:** Update docs to reflect two-terminal `firebase emulators:start` + `node tests/auth-emulator.integration.cjs` workflow and clearly mark legacy production migration docs as superseded.
- **Staging verification required:** No.

#### `LOW-04` (Low | Configuration / Emulator UX) — Loopback Emulator Selection Does Not Persist Across New Browser Tabs
- **Affected file / path:** `security.js:40-55`
- **Root cause:** On `localhost` / `127.0.0.1`, `resolveFirebaseEnvironment()` persists `cs_firebase_environment = 'emulator'` in `window.sessionStorage`, which is per-tab. Opening a link in a new tab or PWA window without `?firebaseEnv=emulator` causes `initFirebase()` to throw and `requireAuth()` to silently redirect to `login.html?reason=login-required`.
- **Actual evidence:** Inspected `security.js:46-55` and `security.js:145-148`.
- **Impact:** Local emulator testing quirk only (production hosts are unaffected).
- **Recommended remediation:** Document that local browser tests must keep navigation in the same tab or append `?firebaseEnv=emulator` when opening new tabs.
- **Staging verification required:** No.

---

## 3. Student Authentication Findings

### End-to-End Flow Trace (`security.js`, `login.js`, `login.html`, `dashboard-secure.js`)
1. **Input normalization & validation (`login.js:57-59`, `security.js:71-78`):** `normalizeRegNo()` strips all whitespace and uppercases (`" gvazscs001 "` → `"GVAZSCS001"`). `isValidRegNo()` accepts `'ADMIN'` or `/^GVAZSCS\d{3}$/`.
2. **Email alias generation (`security.js:161-164`):**
   - Emulator: `gvazscs001@demo-cs-dept-local.test`
   - Production: `gvazscs001@cs-database-42dd0.firebaseapp.com`
3. **Firebase Auth (`security.js:167-176`):** Calls `auth.signInWithEmailAndPassword(email, password)`. Maps `auth/user-not-found`, `auth/wrong-password`, `auth/invalid-credential`, and `auth/invalid-login-credentials` to a single generic error (`auth/invalid-login-credentials`) to prevent account enumeration.
4. **UID retrieval & trusted mapping (`security.js:115-128,178-190`):** Reads `authUsers/<uid>` from RTDB. Validates `mapping != null`, `isValidRegNo(mapping.regNo)`, `role` in `['student', 'teacher', 'admin']`, and `session.regNo === reg`. On missing/malformed/mismatched mapping, sets `activeSession = null`, awaits `auth.signOut()`, and throws `auth/user-mapping-missing`.
5. **Routing & authorization (`login.js:69`, `dashboard-secure.js:4-6,115-127`):** Students (`role !== 'admin'`) route to `index.html`; on `dashboard.html`, `CSAuth.requireAuth()` re-verifies Auth + `authUsers/<uid>`, then reads `globalStudentDB/<regNo>` enforced by RTDB rules.

### Detailed Student Authentication Findings

#### `MED-01` (Medium | Functional Bug) — `authUsers/<uid>.name` Truncation Mismatch (100 chars vs 80 chars) Breaks Forum Posting
- **Affected file / path:** `security.js:125`, `forum.js:18,194,225`, `database.rules.json:25,34`
- **Root cause:** `getTrustedSession()` sets `session.name = cleanText(mapping.name || regNo, 100)` (up to 100 chars). `forum.js` sends `author: loggedUserName` (`readOnly` input) in every query and answer. However, `database.rules.json` enforces `author.val().length <= 80` on both `$queryId` and `$answerId`.
- **Reproduction steps:** Seed `authUsers/<uid>.name` with an 85-character string; sign in; submit a forum query or answer.
- **Actual evidence:** `security.js:125` slices to `100`; `database.rules.json:25,34` reject `> 80`.
- **Impact:** Any student, teacher, or admin whose mapped name exceeds 80 characters can log in normally but fails to post any forum query or answer (`Permission denied`).
- **Recommended remediation:** Align `security.js:125` (or `forum.js:18`) and `database.rules.json` max author length (e.g., cap `session.name` at 80 or raise rule limit to 100).
- **Staging verification required:** Yes.

#### `MED-04` (Medium | Functional & Architectural Redundancy) — Redundant `getSessionAsync()` Calls, Synchronous-Callback Unsubscribe Race, and Obsolete `script.js` / `student-data.js`
- **Affected file / path:** `security.js:102-143`, `cjp-exact.js:2-5`, `nav-upgrade.js:8-17`, `script.js`, `student-data.js`, `dashboard.html:193`
- **Root cause:**
  1. **Duplicate/conflicting scripts:** `script.js` is an unreferenced obsolete copy of `cjp-exact.js`. Inside `cjp-exact.js`, `normalizeLayout()` is defined twice (line 2 is immediately overwritten by line 3), and `setupAuth()` calls `CSAuth.getSessionAsync()` to bind navbar login/logout buttons—only for `nav-upgrade.js` to call `CSAuth.getSessionAsync()` again and overwrite the navbar and button handlers.
  2. **3× redundant Auth/RTDB reads:** Protected pages (`dashboard.html`, `forum.html`, `insights.html`, `c-programs.html`, `events.html`, `hope.html`, `resources.html`) trigger `CSAuth.getSessionAsync()` simultaneously from the page guard/controller, `cjp-exact.js`, and `nav-upgrade.js`. Because `getSessionAsync()` does not coalesce concurrent in-flight promises, each page load executes up to three `authUsers/<uid>` reads.
  3. **`waitForAuthState` race (`security.js:105-112`):** If `auth.onAuthStateChanged(cb)` invokes `cb` synchronously before returning the unsubscribe function, `unsubscribe()` invokes the placeholder `() => {}` and leaks the listener.
  4. **Dead stub (`student-data.js`, `dashboard-secure.js:30-38`):** `dashboard.html` still loads `student-data.js`, and `dashboard-secure.js` retains dead `getLocalUser()`/`getLocalDB()` helpers (they safely return `null`/`{}`).
- **Actual evidence:** Observed via source inspection of `security.js`, `cjp-exact.js`, `nav-upgrade.js`, `script.js`, `dashboard.html`, `dashboard-secure.js`, and HTML script matrix.
- **Impact:** Unnecessary RTDB reads/latency on every protected page load, potential listener leak, and maintenance confusion from dead/shadowed functions.
- **Recommended remediation:** Deduplicate in-flight `getSessionAsync()` promise in `security.js`, fix `waitForAuthState` synchronous-callback handling, remove `script.js` and duplicate `normalizeLayout`/`setupAuth` calls, and drop `student-data.js` from `dashboard.html`.
- **Staging verification required:** Yes (verify navbar + guard timing in browser).

#### `MED-06` (Medium | Functional / Migration Gap) — `migrate-auth.cjs` Ignores `teacher` Role and Strict `GVAZSCS\d{3}` Format Limits Future Cohorts
- **Affected file / path:** `scripts/migrate-auth.cjs:16-26`, `security.js:75-78`
- **Root cause:** `security.js:121`, `forum.js:39`, and `database.rules.json:23,32` all explicitly support `role === 'teacher'`, and emulator verification confirmed teacher forum posting returns HTTP `200`. However, `scripts/migrate-auth.cjs:22-26` maps every non-admin record strictly to `'student'`, silently stripping `'teacher'` roles during migration. Separately, `isValidRegNo` accepts only `'ADMIN'` or `GVAZSCS` + 3 digits (`/^GVAZSCS\d{3}$/`).
- **Actual evidence:** Source inspection + live emulator probe (`Valid teacher query (ISO timestamp)` returned HTTP `200` with `"role": "Teacher"`).
- **Impact:** Teacher accounts migrated via `migrate-auth.cjs` lose their `'Teacher'` forum badge/role; students with different batch codes or >999 roll numbers cannot sign in.
- **Recommended remediation:** Preserve `teacher` in `migrate-auth.cjs` (`roleFor`) and confirm registration-number format requirements with the department before adding new cohorts.
- **Staging verification required:** Yes (rehearse migration with synthetic teacher record).

#### `LOW-01` (Low | Functional / UX Bug) — Client Throttling Penalizes Input Typos & Network Failures; Logged-In Users Not Redirected from `login.html`
- **Affected file / path:** `login.js:59-88`, `login.html`
- **Root cause:** `login.js` calls `recordFailure()` on client-side validation errors (line 60) and on network/host-guard errors (line 72), meaning 5 typos or offline retries lock out the tab for 5 minutes. Also, `login.js` does not check `CSAuth.getSessionAsync()` on load to redirect already signed-in users.
- **Impact:** Minor user frustration on typos/flaky mobile networks.
- **Recommended remediation:** Count failures only on credential errors (`auth/invalid-login-credentials`), and optionally redirect already-authenticated users on `login.html`.
- **Staging verification required:** No.

---

## 4. Admin Authentication Findings

### End-to-End Admin Flow Trace
- **Special `ADMIN` handling (`security.js:77,164`):** `ADMIN` passes `isValidRegNo()`, normalizes to email alias `admin@<domain>`, signs into Firebase Auth, and reads `authUsers/<uid>`.
- **Non-`ADMIN` admin accounts:** Any valid `GVAZSCS###` account whose `authUsers/<uid>.role` is `'admin'` also receives `session.role === 'admin'`.
- **Routing (`login.js:69`):** `session.role === 'admin'` redirects to `dashboard.html` (students go to `index.html`).
- **Admin UI & RTDB authorization:**
  - `dashboard-secure.js:99-112` shows `#admin-section`, reads `globalStudentDB` root, and enables `pushTask`, `toggleStatus`, `removeTask`.
  - `my-card.js:133-184` shows `#admin-tools` and `#student-editor`, reads `globalStudentDB` root, and updates `globalStudentDB/<selected>`.
  - `insights-secure.js:123-174` reads `globalStudentDB` + `publicStudentInsights` and enables publishing `publicStudentInsights`.
  - `forum.js:19,85-92,112-122,205-213` enables `Delete` / `Delete Answer` buttons strictly from `session.role === 'admin'` (fixed in Phase 6.3.1; previously required `regNo === 'ADMIN'`).
  - RTDB rules enforce `root.child('authUsers').child(auth.uid).child('role').val() === 'admin'` across `authUsers`, `globalStudentDB`, `publicStudentInsights`, and forum query/answer deletion.
  - **Synthetic emulator verification (observed):**
    - `admin@demo-cs-dept-local.test` (`regNo: 'ADMIN'`, `role: 'admin'`) and `gvazscs990@demo-cs-dept-local.test` (`regNo: 'GVAZSCS990'`, `role: 'admin'`) both returned `200` on `GET /globalStudentDB`, `200` on `PUT /publicStudentInsights`, `200` on `GET /authUsers/<uidA>`, and `200` on `DELETE` of student forum queries/answers.
    - Student A (`GVAZSCS991`) attempting `PUT /authUsers/<stuA.uid>` with `{role: 'admin'}` was denied (`HTTP 401`, `stateChanged: false`).

### Detailed Admin Findings

#### `MED-03` (Medium | Functional & Performance Risk) — Full-Tree `globalStudentDB` Reads with Embedded Base64 Photos, Unhandled Admin Transaction Errors, and Insights Overwrite Risk
- **Affected file / path:** `dashboard-secure.js:102,222-256`, `insights-secure.js:124-168`, `my-card.js:137,162-174`
- **Root cause:**
  1. `my-card.js` stores compressed profile images (`photoData` up to 500,000 chars) directly inside `globalStudentDB/<regNo>`. Meanwhile, `dashboard-secure.js:102`, `insights-secure.js:125`, and `my-card.js:137` all read the entire `globalStudentDB` root on load, downloading every student's base64 photo even when rendering only names, tasks, or SGPA.
  2. `dashboard-secure.js:229-256` (`pushTask`, `toggleStatus`, `removeTask`) calls `.transaction(...)` with **no `.catch(...)` handler**—rejected writes produce unhandled promise rejections with zero admin feedback.
  3. `insights-secure.js:126` catches `publicStudentInsights` read failures as `null` (`publishedData = {}`). If that read fails transiently and the admin clicks **Publish / Update Results**, `semester1` is overwritten with all-`null` (`Pending`) values.
- **Actual evidence:** Direct code inspection of `dashboard-secure.js`, `insights-secure.js`, and `my-card.js`.
- **Impact:** Slow/heavy admin page loads as student count grows, silent task-update failures, and accidental erasure of published Semester 1 insights on transient read error.
- **Recommended remediation:** Add `.catch()` error handling to dashboard task transactions; abort or warn in `insights-secure.js` if `publicStudentInsights` fails to load before publishing; and consider moving `photoData` to a separate node (e.g., `studentPhotos/<regNo>`) or Firebase Storage in a future phase.
- **Staging verification required:** Yes.

---

## 5. Database Security Findings

All RTDB rules in `database.rules.json` were verified statically and against the live local emulator (`127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb`).

### Path-by-Path Verification Matrix (Observed on Local Emulator)

| Path | Test Operation | Identity | HTTP Status | State Changed | Governing Rule |
|---|---|---|---|---|---|
| `/authUsers` | `GET` | Unauthenticated | `401` | No | Default deny (no root `.read`) |
| `/authUsers` | `GET` | Student A (`GVAZSCS981`) | `401` | No | No root `.read` |
| `/authUsers` | `GET` | Admin (`GVAZSCS980`) | `401` | No | No root `.read` (must read per-UID) |
| `/authUsers/<uidA>` | `GET` | Unauthenticated | `401` | No | `authUsers/$uid/.read` |
| `/authUsers/<uidB>` | `GET` | Student A | `401` | No | `authUsers/$uid/.read` |
| `/authUsers/<uidA>` | `GET` | Student A (self) | `200` | No | `auth.uid === $uid` |
| `/authUsers/<uidA>` | `GET` | Admin (`GVAZSCS980`) | `200` | No | `role === 'admin'` |
| `/authUsers/<uidA>` | `PUT` (`role: 'admin'`) | Student A (self) | `401` | No | `authUsers/$uid/.write` |
| `/globalStudentDB` | `GET` | Unauthenticated / Student A | `401` | No | `globalStudentDB/.read` (admin only) |
| `/globalStudentDB` | `GET` | Admin (`ADMIN` / `GVAZSCS990`) | `200` | No | `globalStudentDB/.read` |
| `/globalStudentDB/<regA>` | `GET` | Unauthenticated | `401` | No | `$regNo/.read` |
| `/globalStudentDB/<regB>` | `GET` | Student A | `401` | No | `$regNo/.read` (`regNo === $regNo`) |
| `/globalStudentDB/<regA>` | `PATCH` (`{sgpa:10}`) | Student A (self) | `401` | No | `globalStudentDB/.write` (admin only) |
| `/globalStudentDB/GVAZSCS999` | `PUT` (`{arbitrary:123}`) | Admin (`ADMIN`) | `200` | **Yes** | No `.validate` on `globalStudentDB` |
| `/publicStudentInsights` | `GET` | Unauthenticated | `401` | No | `publicStudentInsights/.read` |
| `/publicStudentInsights` | `GET` | Unmapped Auth UID | `401` | No | `authUsers/<uid>.exists()` |
| `/publicStudentInsights` | `GET` | Mapped Student A | `200` | No | `authUsers/<uid>.exists()` (preserved as required) |
| `/publicStudentInsights` | `PUT` | Student A | `401` | No | `publicStudentInsights/.write` (admin only) |
| `/publicStudentInsights` | `PUT` | Admin (`ADMIN`) | `200` | Yes | `publicStudentInsights/.write` |
| `/cs_department_forum_queries_global` | `GET` | Unauthenticated | `401` | No | `cs_department_forum_queries_global/.read` |
| `/attendance/test`, `/results`, `/resources`, `/announcements` | `GET` / `PUT` | Unauthenticated / Student A | `401` | No | Unlisted paths default-deny |

### Detailed Database Security Findings

#### `HIGH-03` (High | Confirmed Risk) — Unbounded Forum Posting Volume & Broad `regNo` Exposure Across Mapped Students
- **Affected file / path:** `database.rules.json:20-44`, `forum.js:163,193-199,224-230`
- **Root cause:**
  1. **No posting quota:** Authenticated mapped students can create unlimited unique `$queryId` and `$answerId` push nodes (1,000 chars text + metadata each), risking spam and RTDB storage/bandwidth exhaustion.
  2. **PII/Identifier exposure:** Every forum query and answer stores the author's `regNo`, and `.read` is granted at `cs_department_forum_queries_global` root to any `authUsers/<uid>.exists()`. Any mapped student can read the entire forum JSON tree and enumerate every participant's `regNo` and posting history—even though `forum.js` hides `regNo` in the UI and `insights.html` intentionally excludes `regNo`.
- **Actual evidence:** `database.rules.json:21` grants `.read` on root; `forum.js:198,229` writes `regNo: session.regNo`; emulator probe confirmed student `GET` returns full records with `regNo`.
- **Impact:** Authenticated spam/DoS against the forum and unintended disclosure of student registration numbers to peers.
- **Recommended remediation:** Route student forum writes through a trusted Cloud Function / backend service to enforce server-side per-user rate limits (since RTDB rules alone cannot count push keys or trust client timestamps), and evaluate moving `regNo` ownership metadata out of the publicly readable forum node or into a backend-managed audit structure.
- **Staging verification required:** Yes.

#### `MED-02` (Medium | Confirmed Risk & Functional Constraint) — Missing Schema `.validate` on `authUsers`/`globalStudentDB`/`publicStudentInsights` and Rigid Forum Admin Edit Validation
- **Affected file / path:** `database.rules.json:3-19,24-29,42`
- **Root cause:**
  1. `authUsers`, `globalStudentDB`, and `publicStudentInsights` have zero `.validate` rules. In the emulator, `PUT /globalStudentDB/GVAZSCS999` with `{"arbitrary": 123}` succeeded (`HTTP 200`).
  2. `publicStudentInsights/.read`, `cs_department_forum_queries_global/.read`, and `$queryId/.write` check `root.child('authUsers').child(auth.uid).exists()` rather than verifying a valid `role` (`student`|`teacher`|`admin`), so any malformed placeholder entry under `authUsers/<uid>` still passes `exists()`.
  3. Because `$queryId/.validate` requires ISO-8601 `timestamp` and `$other: false`, an admin can `DELETE` a legacy query (since `.validate` does not run on `null`), and students can still answer a legacy query (`$answerId/.write` permits 1–80 char parent timestamps), **but an admin cannot `PATCH`/`PUT` a legacy query that still has a `toLocaleString()` timestamp or extra legacy fields** without rewriting it to the new schema.
- **Actual evidence:** Live emulator probe (`Admin writes globalStudentDB with arbitrary fields` → `HTTP 200`, `stateChanged: true`; `Valid answer to legacy query` → `HTTP 200`).
- **Impact:** Malformed records can be written by admin tooling or console mistakes; admin edits on unmigrated legacy forum queries will fail validation.
- **Recommended remediation:** Add `.validate` schemas to `authUsers/$uid`, `globalStudentDB/$regNo`, and `publicStudentInsights`, and normalize or archive legacy forum records before expecting admin edits on old threads.
- **Staging verification required:** Yes.

---

## 6. Forum Investigation Evidence

### Root Cause of the Six Previously Reported Failures & Current `auth-emulator.integration.cjs` Failure

Inspection of `firebase-debug.log` (from the prior local emulator session at `01:00–01:05 IST`), `database.rules.json`, and `tests/auth-emulator.integration.cjs` resolves the apparent contradiction cleanly:

1. **Historical rule weaknesses (now fixed in `database.rules.json`):** At `01:00:02 IST`, the emulator initially loaded an earlier `database.rules.json` lacking `.validate`, `$other: false`, ISO-8601 `timestamp` regex, `!newData.child('answers').exists()`, and parent-query `.exists()` checks. Under that earlier ruleset, those six negative forum cases were genuine rule gaps. At `01:04:39` and `01:05:29 IST`, `database.rules.json` was hardened to its current state.
2. **Current rule behavior (verified live on emulator):** When tested with valid ISO-8601 parent queries and isolated payloads against the current `database.rules.json`, **all six cases are now strictly denied with `HTTP 401 {"error":"Permission denied"}` and `stateChanged: false`**.
3. **Why `node tests/auth-emulator.integration.cjs` currently fails (`HIGH-01`):**
   - `tests/auth-emulator.integration.cjs:77,88` (`forumQuery()` and `forumAnswer()`) still construct `timestamp: new Date().toLocaleString()` (e.g., `"12/9/2026, 1:58:48 AM"`), which fails `database.rules.json:28,37` ISO-8601 regex validation.
   - As a result, running `node tests/auth-emulator.integration.cjs` today aborts at line 273 (`authenticated student can create a valid query`: `401 !== 200`) before executing any negative forum checks!
   - Furthermore, line 369 (`forged nested answer on query creation`) also inherits `toLocaleString()` from `forumQuery()`, meaning the harness does not isolate `!newData.child('answers').exists()` independently of the invalid timestamp.

### Exact Live Emulator Evidence Table (Current `database.rules.json`)

*(All requests executed against `127.0.0.1:9000`, namespace `demo-cs-dept-local-default-rtdb`, with synthetic Auth ID tokens and collision-checked paths; database state checked via `access_token=owner` `GET` immediately before and after each request.)*

| # | Case | Exact Emulator Endpoint (token redacted) | Database Path | Method | Auth Identity | HTTP Status | Response Body | DB State Changed | Applicable Firebase Rule (`database.rules.json`) | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| Baseline A | Valid query (ISO timestamp) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-iso.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-iso` | `PUT` | Student A (`GVAZSCS991`, `uid=YSIoxWDICTkeUCEI2F8bRlsaCKny`) | `200` | `{"author":"Audit Student A","regNo":"GVAZSCS991","role":"Student","text":"Valid ISO forum query","timestamp":"2026-12-08T19:58:48.224Z"}` | **Yes** (`null` → created) | Line 23 `.write` + Lines 24–29 `.validate` | Allowed as expected |
| Baseline B | Valid answer to existing ISO query | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-iso.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-iso` | `PUT` | Student B (`GVAZSCS992`, `uid=4efUHiFfg9Ye3rFJR3yJ18MHFmDg`) | `200` | `{"author":"Audit Student B","regNo":"GVAZSCS992","role":"Student","text":"Valid ISO answer","timestamp":"2026-12-08T19:58:48.251Z"}` | **Yes** (`null` → created) | Line 32 `.write` + Lines 33–38 `.validate` | Allowed as expected |
| 1 | Unexpected forum query field (with ISO timestamp) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-extra.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-extra` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 42: `$queryId/$other/.validate: "false"` | **Rule secure** (test failed earlier only under old rules / now due to harness `toLocaleString()`) |
| 2a | Invalid query timestamp (object `{forged:true}`) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-badts-obj.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-badts-obj` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 28: `timestamp/.validate` (`newData.isString()` + ISO-8601 regex) | **Rule secure** |
| 2b | Invalid query timestamp (`"not-a-date"`) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-badts-str.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-badts-str` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 28: `timestamp/.validate` ISO-8601 regex | **Rule secure** |
| 2c | Query with `toLocaleString()` timestamp (harness format) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-localets.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-localets` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 28: `timestamp/.validate` ISO-8601 regex | **Confirms `HIGH-01` test harness bug** |
| 3 | Unexpected answer field (under existing ISO query, ISO timestamp) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-extra.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-extra` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 39: `$answerId/$other/.validate: "false"` | **Rule secure** |
| 4a | Invalid answer timestamp (object `{forged:true}`) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-badts-obj.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-badts-obj` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 37: `answers/$answerId/timestamp/.validate` | **Rule secure** |
| 4b | Invalid answer timestamp (`"not-a-date"`) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-badts-str.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-badts-str` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 37: `answers/$answerId/timestamp/.validate` | **Rule secure** |
| 4c | Answer with `toLocaleString()` timestamp (harness format) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-localets.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-iso/answers/audit-77fbcef2-a-localets` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 37: `answers/$answerId/timestamp/.validate` | **Confirms `HIGH-01` test harness bug** |
| 5 | Answer without an existing parent query (ISO timestamp) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-orphan/answers/audit-77fbcef2-a-orphan.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-orphan/answers/audit-77fbcef2-a-orphan` | `PUT` | Student B (`GVAZSCS992`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 32: `root.child('cs_department_forum_queries_global').child($queryId).exists()` + parent field checks | **Rule secure** |
| 6a | Nested answer injection on query creation (valid Student A top-level + ISO ts + forged Admin nested answer) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-nested-forged.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-nested-forged` | `PUT` | Student A (`GVAZSCS991`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 23: `!newData.child('answers').exists()` | **Rule secure (independently verified)** |
| 6b | Nested answer injection on query creation (valid Student A top-level + ISO ts + self Student A nested answer) | `http://127.0.0.1:9000/cs_department_forum_queries_global/audit-77fbcef2-q-nested-self.json?ns=demo-cs-dept-local-default-rtdb&auth=<ID_TOKEN>` | `/cs_department_forum_queries_global/audit-77fbcef2-q-nested-self` | `PUT` | Student A (`GVAZSCS991`) | `401` | `{"error":"Permission denied"}` | **No** (`null` → `null`) | Line 23: `!newData.child('answers').exists()` | **Rule secure (independently verified)** |

---

## 7. Session and Browser Security Findings

- **Firebase Auth Persistence (`security.js`):** No explicit `setPersistence()` call is made; Firebase Auth v9.22.1 compat defaults to `LOCAL` (IndexedDB/`localStorage`), surviving page refreshes and PWA relaunches. `authUsers/<uid>` is re-queried on every `getSessionAsync()` call, so revoked or modified roles take effect on page reload/navigation, while RTDB rules enforce the mapping immediately on every database request.
- **Session & Storage Hygiene:** Legacy `localStorage` keys (`isLoggedIn`, `loggedUserReg`, `cs_session_v2`, etc.) are completely ignored by `security.js`, `cjp-exact.js`, `nav-upgrade.js`, and `dashboard-secure.js`. `sessionStorage` is used only for `cs_firebase_environment` (loopback emulator toggle) and `cs_login_failures` / `cs_login_locked_until` (`login.js` UX friction).
- **Protected-Page Flash Mitigation (`phase4.css:121`, `auth-page-guard.js`):** All 8 protected HTML pages (`c-programs.html`, `dashboard.html`, `events.html`, `forum.html`, `hope.html`, `insights.html`, `my-card.html`, `resources.html`) carry `<html class="auth-pending">` and load `phase4.css` (`html.auth-pending body { visibility: hidden !important; }`) in `<head>`, preventing unauthenticated UI flash prior to `CSAuth.requireAuth()` completion.
- **Static Content vs Server-Enforced Data (`LOW-03`):** `c-programs.html`, `events.html`, `hope.html`, and `resources.html` are static HTML files served directly by Vercel before `auth-page-guard.js` runs, so client-side hiding/redirecting is a UX gate rather than cryptographic confidentiality; private student records (`globalStudentDB`, `authUsers`, `publicStudentInsights`, forum data) are genuinely protected by RTDB rules.
- **Logout (`security.js:192-201`):** Clears `activeSession`, invokes `firebase.auth().signOut()`, logs only `error.code` on failure, and redirects via `window.location.replace('login.html')`.
- **Browser / CSP Runtime Gap (`HIGH-04`):** No automated or interactive headless browser execution was run in this phase; CSP `frame-src` fallback and Firebase Auth/RTDB browser network behavior remain staging prerequisites.

---

## 8. PWA Compatibility Findings

- **Manifest & Identity (`manifest.json`, `tests/pwa.test.cjs`):** `name`, `short_name`, `start_url: "./index.html"`, `scope: "./"`, `display: "standalone"`, `theme_color: "#0F3B2E"`, all 4 PNG icons (`192x192`, `512x512`, `maskable 512x512`, `180x180`), and 5 shortcuts are intact and verified. Existing installed PWAs do **not** require uninstallation or reinstallation.
- **Service Worker (`sw.js` v12):**
  - Precaches only `./offline.html` and 12 public static CSS/manifest/icon assets (`SAFE_PRECACHE`).
  - Excludes all HTML pages, `security.js`, `login.js`, `dashboard-secure.js`, and all Firebase origins (`firebaseio.com`, `firebasedatabase.app`) from caching.
  - Navigation requests (`req.mode === 'navigate'`) are network-only, falling back to `./offline.html` only when offline.
  - `SKIP_WAITING` is invoked only upon receiving `{ type: 'SKIP_WAITING' }` from `pwa-client.js` after the user clicks **"Reload to update"**.
- **Defect (`MED-05` — Medium | Functional Gap):** `my-card.html` omits `pwa-client.js` (as well as `cjp-exact.js` and `final-polish.js`). Users landing on `my-card.html` will not trigger service-worker registration, visibility-based update checks, or the update prompt on that page, and will lack the mobile `.bottom-nav`.
- **Browser / Device Gap:** Real browser/mobile-device installation, standalone launch auth persistence, offline navigation fallback, and live waiting-worker update approval were not executed in this audit.

---

## 9. Test Results

### Local Checks Executed Directly in This Audit

| Command / Check | Scope | Result | Observed Details |
|---|---|---|---|
| `node --test tests/*.test.cjs` | All 7 offline/unit/static test suites | **PASS (65/65)** | 65 passed, 0 failed, 0 skipped, duration 330.6 ms. Covers `auth-login`, `firebase-safety`, `mobile-bottom-nav`, `navbar`, `pwa`, `security-remediation`, `synthetic-admin-fixture`. |
| `node --check` on all `*.js` / `*.cjs` | 26 files (excluding `node_modules`/`.git`) | **PASS (26/26)** | Zero syntax errors. |
| JSON parse validation | 7 JSON files (`database.rules.json`, `firebase.json`, `.firebaserc`, `vercel.json`, `manifest.json`, `package.json`, `package-lock.json`) | **PASS (7/7)** | All valid JSON. |
| `git diff --check` | Working tree | **PASS** | No whitespace errors (Git printed LF/CRLF line-ending warnings only). |
| `firebase emulators:exec --only auth,database --project demo-cs-dept-local "node tests/auth-emulator.integration.cjs"` | Emulator CLI exec wrapper | **FAIL (Exit 1)** | `firebase emulators:exec` injects `FIREBASE_CONFIG`, causing `tests/auth-emulator.integration.cjs` line 31 to abort (`Remove FIREBASE_CONFIG...`). |
| `node tests/auth-emulator.integration.cjs` (against live `firebase emulators:start --only auth,database --project demo-cs-dept-local`) | Checked-in emulator integration suite | **FAIL (Line 273)** | Failed at `authenticated student can create a valid query` (`401 !== 200`) because harness sends `new Date().toLocaleString()` instead of ISO-8601 timestamp (`HIGH-01`). |
| Synthetic Diagnostic Probes (`audit-emulator-probe.cjs` & `audit-emulator-probe2.cjs` in scratch dir) | Live local Auth (`127.0.0.1:9099`) & RTDB (`127.0.0.1:9000`, `demo-cs-dept-local-default-rtdb`) | **PASS (All 37 probes observed)** | Verified student/teacher/admin Auth & RTDB rules, unauthenticated denials, cross-student isolation, privilege escalation denial, unlisted paths, and all 6 forum cases with clean fixture teardown. |
| Live Browser / Device & `npm audit` | Real Chrome/Edge/Mobile + npm registry | **BLOCKED / NOT RUN** | No browser automation run in this phase; dependency advisory status of `@vercel/analytics@2.0.1` unverified offline. |

---

## 10. Critical and High-Priority Blockers

1. **`CRIT-01` — Production Configuration & Data Readiness Unverified / Host Mismatch:** `PRODUCTION_HOSTS` blocks `gvc-cs.vercel.app` and `csdept2026.vercel.app`; working-tree Auth code is uncommitted vs `HEAD`; production Firebase Auth provider, authorized domains, and `authUsers/<uid>` mappings in `cs-database-42dd0` remain unverified.
2. **`HIGH-01` — Broken Emulator Integration Harness (`tests/auth-emulator.integration.cjs`):** Fails immediately at line 273 (`401 !== 200`) due to stale `toLocaleString()` forum timestamps, does not isolate nested-answer injection independently, and fails under `firebase emulators:exec` due to `FIREBASE_CONFIG`.
3. **`HIGH-02` — No Server-Side Login Brute-Force / Abuse Enforcement:** `login.js` throttling is `sessionStorage`-only; Identity Toolkit project quotas / Email Enumeration Protection / abuse policy are not yet configured and verified.
4. **`HIGH-03` — No Forum Posting Volume Quota & Broad `regNo` Disclosure:** Authenticated students can spam unlimited forum records and read all participants' `regNo` fields from `cs_department_forum_queries_global`.
5. **`HIGH-04` — Unverified Production CSP (`vercel.json`) in Real Browser:** `frame-src` defaults to `'self'` and `script-src` excludes `*.firebasedatabase.app`, which has not been browser-tested for Auth helper iframes or RTDB long-polling fallback.

---

## 11. Recommended Remediation Sequence

1. **Fix `tests/auth-emulator.integration.cjs` (`HIGH-01`):** Update `forumQuery()` / `forumAnswer()` to use `new Date().toISOString()`, isolate the nested-answer test with valid top-level ISO fields, add synthetic admin Auth + RTDB assertions (`ADMIN` and `GVAZSCS###`), and optionally support `firebase emulators:exec` cleanly or document two-terminal `emulators:start` execution (`LOW-02`).
2. **Fix Client/Rule Consistency & Robustness (`MED-01`, `MED-03`, `MED-04`, `MED-05`, `MED-06`, `LOW-01`):**
   - Align `security.js` / `forum.js` `author` max length (80 chars) with `database.rules.json` (or update rules to 100).
   - Add `.catch()` error handling to `dashboard-secure.js` task transactions and fail-safe guard in `insights-secure.js` before publishing `semester1`.
   - Deduplicate concurrent `getSessionAsync()` calls in `security.js`, fix `waitForAuthState` synchronous-callback unsubscribe, remove obsolete `script.js`, duplicate `normalizeLayout()` in `cjp-exact.js`, and `student-data.js` from `dashboard.html`.
   - Add `pwa-client.js` (and `cjp-exact.js` / `final-polish.js` if unified nav/bottom-nav is desired) to `my-card.html`.
   - Update `scripts/migrate-auth.cjs` `roleFor()` to preserve `'teacher'` roles.
3. **Harden Database Schema Validation & Forum Architecture (`MED-02`, `HIGH-03`):**
   - Add `.validate` rules on `authUsers/$uid`, `globalStudentDB/$regNo`, and `publicStudentInsights` (and tighten `exists()` checks to verify valid `role`).
   - Decide on a trusted backend/Cloud Function write path if per-user forum rate limits and `regNo` scrubbing are required; inspect sanitized legacy forum data before running admin edits.
4. **Resolve Login Abuse Controls & CSP (`HIGH-02`, `HIGH-04`):**
   - Configure Identity Toolkit quotas & email enumeration protection in Firebase/GCP; decide on Identity Platform upgrade / blocking function policy.
   - Run full browser CSP verification in staging (including WebSocket-disabled RTDB fallback check).
5. **Execute Production Cutover Prerequisites (`CRIT-01`):**
   - Confirm canonical Vercel domain ownership (`gvc-cs.vercel.app` vs `csdept2026.vercel.app` vs `computer-science-main.vercel.app`), update `PRODUCTION_HOSTS` with exact hostnames only, verify `cs-database-42dd0` Email/Password + Authorized Domains, and execute an approved, backed-up production Auth migration before deploying.

---

## 12. Staging Verification Requirements

Before any production deployment, verify all of the following in a dedicated **staging Firebase project** + **staging Vercel environment** using synthetic accounts only:

1. **CSP & Browser Auth (`HIGH-04`):** Serve with exact `vercel.json` headers; test student, teacher, and admin login, refresh session restoration, logout, and missing/mismatched `authUsers` sign-out while monitoring DevTools Console/Network for any CSP violations (especially `frame-src`, `connect-src`, and RTDB long-polling fallback with WebSockets blocked).
2. **Forum End-to-End & Moderation:** Create ISO-timestamped queries and answers as student/teacher/admin; confirm replies to sanitized legacy-format queries succeed; confirm admin deletion of queries/answers works; verify `author` length edge cases (`MED-01`).
3. **Dashboard, Insights & My Card:** Verify admin task push/toggle/remove error handling, `insights.html` publish preserving Semester 1, and `my-card.html` photo upload/compression and student self-only reads.
4. **PWA Lifecycle (`MED-05`):** Verify install prompt, standalone launch session persistence, offline navigation fallback (`offline.html`), and user-approved `"Reload to update"` flow on both desktop and mobile browsers (including `my-card.html` once `pwa-client.js` is added).
5. **Migration Rehearsal (`MED-06`):** Rehearse `scripts/migrate-auth.cjs` against synthetic staging data including `student`, `teacher`, and `admin` roles, dry-run, `--apply`, conflict checks, and `--remove-legacy-passwords`.

---

## 13. Production Release Readiness Assessment

**Verdict: NOT READY FOR PRODUCTION RELEASE (BLOCKED).**

While the local Firebase Auth + `authUsers/<uid>` design and current `database.rules.json` (including all six previously reported forum protections) now enforce strong isolation in the local emulator, **production deployment must remain blocked** until:
1. `CRIT-01` (canonical Vercel domain verification, `PRODUCTION_HOSTS` update, `cs-database-42dd0` Email/Password + Authorized Domains confirmation, and approved production Auth account/mapping migration) is completed.
2. `HIGH-01` (`tests/auth-emulator.integration.cjs` ISO-8601 timestamp fix + admin emulator coverage) passes cleanly against the live emulators.
3. Staging browser verification confirms zero CSP regressions (`HIGH-04`), PWA compatibility (`MED-05`), and resolved forum/insights/author-length edge cases (`MED-01`, `MED-02`, `MED-03`, `MED-04`).
