# Phase 6.3.6 — Authentication Reliability and Emulator Test Remediation Report

**Date:** 2026-12-09  
**Reference Audit:** `docs/testing/PHASE_6_3_5_FIREBASE_AUTH_HEALTH_AUDIT.md`  
**Scope:** Remediation of `HIGH-01` (`tests/auth-emulator.integration.cjs`), `waitForAuthState` synchronous-callback unsubscribe race, duplicate `getSessionAsync()` calls (`security.js`), and expansion of synthetic student/admin Auth and Realtime Database verification.  
**Safety Compliance:** Local emulator (`demo-cs-dept-local`, `127.0.0.1:9099`, `127.0.0.1:9000`, `demo-cs-dept-local-default-rtdb`) and offline unit/static tests only. Zero production Firebase access, zero real accounts/credentials, zero database-rule changes, zero student name/SGPA visibility changes, zero production hostname allowlist changes, zero Identity Platform upgrades, zero PWA/service-worker changes, and zero commits, pushes, or deployments.

---

## 1. Summary of Changes

| File | Change | Purpose |
|---|---|---|
| `security.js` | Fixed `waitForAuthState()` synchronous-callback unsubscribe race; added in-flight promise coalescing (`pendingSessionPromise`), same-page verified-UID session reuse (`!refresh && activeSession && auth.currentUser && activeSession.uid === auth.currentUser.uid`), and `sessionGeneration` invalidation across `signIn()`/`logout()`. | Eliminates listener leaks when `onAuthStateChanged` fires synchronously and prevents 3× redundant Auth/RTDB `authUsers/<uid>` reads during page initialization without changing caller behavior. |
| `tests/auth-emulator.integration.cjs` | Fixed `forumQuery()` and `forumAnswer()` to emit ISO-8601 UTC timestamps (`new Date().toISOString()`); added non-ISO `toLocaleString()` negative checks; added independent nested-answer injection checks (both forged Admin and self Student nested `answers` with valid ISO top-level fields); added synthetic `ADMIN` (`admin@demo-cs-dept-local.test`) and `GVAZSCS###` admin Auth sign-in, wrong-password/missing-account/unmapped-UID checks, and admin-only RTDB operation checks (`authUsers`, `globalStudentDB`, `publicStudentInsights`, forum moderation) with collision checks and cleanup. | Resolves `HIGH-01` and verifies student, admin, and forum authorization against the live local Firebase emulators. |
| `tests/auth-login.test.cjs` | Updated `loadAuth` mock helper to track `onAuthStateChanged` listeners, unsubscribes, `auth-pending` class removal, and async auth restoration; added tests for registration-number normalization, student/`ADMIN` email alias generation (emulator & production), admin/student session restoration & logout & `requireAuth()`, `waitForAuthState` synchronous unsubscribe, and concurrent/same-page `getSessionAsync()` deduplication. | Verifies `security.js` reliability fixes and auth/session contracts in the offline test suite. |
| `docs/testing/PHASE_6_3_6_AUTH_RELIABILITY_REPORT.md` | Created this verification report. | Records changes, observed test results, remaining gaps, and production blockers. |

---

## 2. Task-by-Task Verification Details

1. **ISO-8601 Forum Timestamps (`HIGH-01`):**
   - `forumQuery()` and `forumAnswer()` in `tests/auth-emulator.integration.cjs` now generate `new Date().toISOString()` matching `database.rules.json` lines 28 and 37 (`/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$/`).
   - Added explicit negative test cases (`queryLocaleTimestamp` and `answerLocaleTimestamp`) verifying that `new Date().toLocaleString()` is rejected (`HTTP 401`/`403`) by `database.rules.json`.

2. **Independent Nested-Answer Injection Tests:**
   - Verified both `queryNestedAnswer` (valid Student A top-level ISO fields + forged nested `Admin` answer) and `queryNestedSelfAnswer` (valid Student A top-level ISO fields + valid Student A nested answer) are independently rejected by `!newData.child('answers').exists()` in `database.rules.json:23`.

3. **Synthetic Admin Firebase Auth Sign-In & Trusted UID Mapping:**
   - Verified both synthetic `GVAZSCS###` admin (`gvazscs###@demo-cs-dept-local.test`, `role: 'admin'`) and synthetic `ADMIN` alias (`admin@demo-cs-dept-local.test`, `role: 'admin'`) sign in via Auth Emulator `accounts:signInWithPassword` (`200`) and map to `authUsers/<uid>` (`200`).
   - Verified wrong password (`400`), missing Auth account (`400`), and unmapped Auth UID (`authUsers/<uid>` = `null`, denied on `publicStudentInsights` and forum reads) behave securely.

4. **Admin-Only Realtime Database Operations (Live Emulator):**
   - Verified synthetic admin (`ADMIN` / `GVAZSCS###` with `role: 'admin'`) succeeds (`200`) on:
     - `GET /authUsers/<studentUid>` and `PUT /authUsers/<tempUid>`
     - `GET /globalStudentDB` root and `PUT /globalStudentDB/<syntheticReg>`
     - `PUT /publicStudentInsights` (when initially `null`, cleaned up in `finally`)
     - `PUT` / `DELETE` on `cs_department_forum_queries_global` queries and answers
   - Verified non-admin student is denied (`401`/`403`) on `GET /globalStudentDB` root, `PATCH /globalStudentDB/<ownReg>`, `PUT /authUsers/<ownUid>` (self role escalation), and `PUT /publicStudentInsights`.

5. **Session Restoration, Logout & Protected-Page Authorization:**
   - Verified in `tests/auth-login.test.cjs`:
     - `CSAuth.requireAuth()` redirects unauthenticated users to `login.html?reason=login-required` and removes `auth-pending`.
     - `CSAuth.requireAuth()` restores trusted student and admin sessions (`ADMIN` and `GVAZSCS###`), preserves access without redirect, and removes `auth-pending`.
     - `CSAuth.logout(true)` clears `activeSession`, invokes `firebase.auth().signOut()`, and redirects to `login.html`.

6. **Registration-Number Normalization & Email Alias Generation:**
   - Verified `CSAuth.normalizeRegNo` and `CSAuth.isValidRegNo` for whitespace/case normalization (`" gvazs cs 001 "` → `"GVAZSCS001"`, `" admin "` → `"ADMIN"`), rejection of malformed IDs, and alias generation in both emulator (`@demo-cs-dept-local.test`) and production (`@cs-database-42dd0.firebaseapp.com`) modes.

7. **`waitForAuthState` Synchronous Callback Unsubscribe Race (`security.js`):**
   - Replaced the pre-return `let unsubscribe = () => {}` pattern with a `settled` flag + `returnedUnsub` post-check: if `auth.onAuthStateChanged(...)` invokes its callback synchronously before returning the unsubscribe function, `returnedUnsub()` is invoked immediately upon return. Verified by a dedicated unit test in `tests/auth-login.test.cjs`.

8. **Duplicate `getSessionAsync()` Calls (`security.js`):**
   - Added `pendingSessionPromise` coalescing for concurrent callers, `activeSession` reuse when `auth.currentUser.uid` matches and `options.refresh` is not set, and `sessionGeneration` tracking incremented on `signIn()`/`logout()` so stale in-flight lookups cannot overwrite new sessions. Verified by unit tests confirming 3 concurrent `getSessionAsync()` calls trigger 1 Auth listener and 1 `authUsers/<uid>` read, sequential same-user calls reuse the verified session, and `{ refresh: true }` or post-`logout` calls re-query cleanly.

---

## 3. Actual Test Results

All checks below were run after the final code/test edits:

| Check | Scope / Target | Result | Observed Output / Notes |
|---|---|---|---|
| `node --test tests/*.test.cjs` | All 7 offline unit & static test suites | **PASS (69/69)** | `tests 69, pass 69, fail 0, cancelled 0, skipped 0, duration_ms 285.6621`. |
| `node tests/auth-emulator.integration.cjs` | Live local Firebase Emulators (`demo-cs-dept-local`, `127.0.0.1:9099`, `127.0.0.1:9000`, `demo-cs-dept-local-default-rtdb`) | **PASS** | `PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.` |
| `node --check` on all `*.js` / `*.cjs` | All 26 repository JS/CJS files | **PASS (26/26)** | Zero syntax errors. |
| JSON parse validation | 7 JSON files (`database.rules.json`, `firebase.json`, `.firebaserc`, `vercel.json`, `manifest.json`, `package.json`, `package-lock.json`) | **PASS (7/7)** | All valid JSON. |
| `git diff --check` | Working tree | **PASS** | Zero whitespace errors (Git printed LF/CRLF line-ending warnings only). |

*Note on emulator invocation:* As documented in `PHASE_6_3_5_FIREBASE_AUTH_HEALTH_AUDIT.md`, `tests/auth-emulator.integration.cjs` requires running `firebase emulators:start --only auth,database --project demo-cs-dept-local` separately from `node tests/auth-emulator.integration.cjs` because `firebase emulators:exec` injects `FIREBASE_CONFIG`, which the harness's safety guard rejects. All synthetic Auth accounts and Realtime Database records created during the emulator test were cleaned up in `finally`, and the emulator daemon was stopped after verification.

---

## 4. Remaining Gaps and Production Blockers

The following items from `PHASE_6_3_5_FIREBASE_AUTH_HEALTH_AUDIT.md` remain **out of scope of Phase 6.3.6** and still block production deployment:

1. **`CRIT-01` — Production Domain & Firebase Console Readiness:** `PRODUCTION_HOSTS` in `security.js` permits only `computer-science-main.vercel.app` (`gvc-cs.vercel.app` and `csdept2026.vercel.app` remain blocked); working-tree Auth changes are uncommitted relative to `HEAD`; and production `cs-database-42dd0` Email/Password provider enablement, Authorized Domains, and `authUsers/<uid>` account migration remain unverified.
2. **`HIGH-02` — Server-Side Login Brute-Force Protection:** `login.js` throttling remains `sessionStorage` UX friction only; Identity Toolkit project quotas / email enumeration protection / blocking policy decisions are pending.
3. **`HIGH-03` — Forum Rate Limits & `regNo` Privacy:** `database.rules.json` enforces schema/ownership but has no per-user posting quota, and forum root reads expose author `regNo` fields to all mapped users.
4. **`HIGH-04` — Real Browser & Staging CSP Verification:** No live browser/device test was run in this phase; `vercel.json` CSP (`frame-src` fallback, RTDB long-polling fallback on WebSocket-blocked networks) and interactive login/PWA update flows must be verified in staging.
5. **Remaining Medium/Low Audit Items:** `MED-01` (100-char `session.name` vs 80-char forum `author` limit), `MED-02` (missing `.validate` on `authUsers`/`globalStudentDB`/`publicStudentInsights`), `MED-03` (admin bulk `globalStudentDB` photo reads, unhandled task transaction errors, `insights-secure.js` `semester1` fallback risk), `MED-04` (redundant `script.js` / duplicate `normalizeLayout` in `cjp-exact.js` / `student-data.js` include), `MED-05` (`my-card.html` missing `pwa-client.js`), and `MED-06` (`scripts/migrate-auth.cjs` dropping `teacher` role).
