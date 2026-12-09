# Phase 6.3.7 — Backend Security and Data Access Hardening Report

**Date:** 2026-12-09  
**Baseline Audits:** `docs/testing/PHASE_6_3_5_FIREBASE_AUTH_HEALTH_AUDIT.md`, `docs/testing/PHASE_6_3_6_AUTH_RELIABILITY_REPORT.md` *(Note: `PHASE_6_3_4_FORUM_RULE_REMEDIATION_REPORT.md` is not present in the repository; the checked-in `database.rules.json` forum rules verified in Phase 6.3.5 and 6.3.6 served as the forum baseline.)*  
**Scope:** Realtime Database authorization & schema validation (`MED-02`), student data-access efficiency (`MED-03`), dashboard task transaction reliability, `publicStudentInsights` overwrite protection, `scripts/migrate-auth.cjs` multi-role support (`MED-06`), and live local Firebase Emulator verification.  
**Safety Compliance:** Local emulator (`demo-cs-dept-local`, `127.0.0.1:9099`, `127.0.0.1:9000`, `demo-cs-dept-local-default-rtdb`) and offline tests only. Zero production Firebase/Vercel access, zero real accounts/credentials, zero changes to student name/SGPA visibility, zero PWA/service-worker changes, and zero commits, pushes, or deployments.

---

## 1. Findings and Root Causes

1. **`MED-02` (Database validation & mapping completeness):** `authUsers`, `globalStudentDB`, and `publicStudentInsights` had `.write` restricted to mapped admins, so students could not escalate roles or alter grades, **but lacked `.validate` schemas**. Additionally, `publicStudentInsights/.read`, `cs_department_forum_queries_global/.read`, and forum `.write` checked `authUsers/<uid>.exists()` rather than verifying a valid `regNo` string and supported `role` (`student` | `teacher` | `admin`).
2. **`MED-03` (Full-tree `globalStudentDB` downloads with base64 photos):** Admin consumers (`dashboard-secure.js`, `insights-secure.js`, `my-card.js`) read `globalStudentDB` at root via `.once('value')` or `.on('value')`, downloading every student's inline `photoData` (up to 500 KB base64 per student) even when rendering only names, SGPAs, or tasks. On student `dashboard-secure.js`, `dbRef.child(regNo).on('value')` also downloaded `photoData` unnecessarily.
3. **Dashboard transaction reliability (`dashboard-secure.js`):** `pushTask`, `toggleStatus`, and `removeTask` lacked `.catch()` error handlers, had no in-flight mutation lock against double-clicks, wrote back unmodified arrays instead of aborting invalid-index transactions, erased `taskInput` only on `.then` (leaving failures silent), and restarted overlapping `startCounters()` timers across `.on('value')` updates.
4. **Insights data-integrity flaw (`insights-secure.js`):** `db.ref('publicStudentInsights').once('value').catch(() => null)` masked transient read failures as an empty `{}` object, causing a subsequent **Publish / Update Results** click to overwrite published `semester1` SGPAs with `null` (`Pending`).
5. **Migration role gap (`MED-06`, `scripts/migrate-auth.cjs`):** `roleFor()` mapped all non-admin records to `'student'`, discarding `'teacher'` roles and silently downgrading unrecognized roles. `runMigration` also re-wrote existing `authUsers/<uid>` mappings via `.set()` instead of skipping/protecting existing mappings.

---

## 2. Database Authorization Changes (`database.rules.json`)

Implemented without weakening any existing `.read`/`.write` restriction or altering student name/SGPA visibility:

- **`authUsers/$uid`:** Added closed schema `.validate` requiring `regNo` (`ADMIN` or `^GVAZSCS[0-9]{3}$`), `name` (1–100 chars), `role` (`student` | `teacher` | `admin`), optional `testFixture`, and `"$other": { ".validate": "false" }`.
- **`globalStudentDB/$regNo`:** Retained admin-only root `.read`/`.write` and admin-or-matching-`regNo` child `.read`. Added `$regNo` key format validation (`ADMIN` or `^GVAZSCS[0-9]{3}$`) plus field-level `.validate` bounds for `name`, `role`, `age` (1–120), `semester` (1–12), `sgpa` (0–10), `attendance` (0–100), `programme`, `additionalDetails`, `photoData` (≤ 550,000 chars), `tasks/$taskIdx` (closed schema `{text, status}` with `pending` | `submitted`), and `testFixture` (no `$other: false` on `$regNo` so existing legacy student fields remain compatible).
- **`publicStudentInsights`:** Preserved exact mapped-user `.read` and admin-only `.write`; tightened `.read` from `.exists()` to require `regNo.isString()` and `role` in `['student', 'teacher', 'admin']`; added closed validation on `semester1/$idx` and `semester2/$idx` (`name` 1–100 chars, optional numeric `sgpa` 0–10) and `"$other": { ".validate": "false" }`.
- **`cs_department_forum_queries_global`:** Tightened `.read` and query/answer `.write` mapping checks from `.exists()` to require valid `regNo` string and `role` in `['student', 'teacher', 'admin']`, while preserving all Phase 6.3.4 forum rules (`!newData.child('answers').exists()`, ISO-8601 `timestamp`, `$other: false`, parent existence & field checks on `$answerId`, author/regNo/role binding, 1,000-char text limit, admin moderation).
- **Unlisted paths (`attendance`, `results`, `resources`, `announcements`):** Verified default-deny (`401 Permission denied`).

---

## 3. Data-Access Improvements (`security.js`, `dashboard-secure.js`, `insights-secure.js`, `my-card.js`, `dashboard.html`)

- Added `CSAuth.getShallowKeys(pathName)` in `security.js` using Firebase RTDB REST `?shallow=true&auth=<idToken>` (preserving `?ns=...` in emulator mode) to list top-level keys without downloading child payloads or base64 photos.
- **`dashboard-secure.js`:**
  - Admin mode calls `CSAuth.getShallowKeys('globalStudentDB')`, fetches each student's `name` once, and subscribes `.on('value')` **only** to `globalStudentDB/<studentID>/tasks`. Zero `photoData` downloaded.
  - Student mode subscribes only to `name`, `sgpa`, `attendance`, `grades`, and `tasks` under `globalStudentDB/<regNo>`, avoiding downloading `photoData` on the dashboard.
  - Removed dead `getLocalUser()` / `getLocalDB()` stubs and removed the unused `<script src="student-data.js">` include from `dashboard.html`.
- **`insights-secure.js`:** Admin mode calls `CSAuth.getShallowKeys('globalStudentDB')` and fetches only `name` and `sgpa` per student. Student mode continues reading only `publicStudentInsights`.
- **`my-card.js`:** Admin mode calls `CSAuth.getShallowKeys('globalStudentDB')` and fetches only `name` per student to populate `#card-student-select`, then fetches the full record (`photoData` included) **only** for the single selected student in `loadSelected()`.

---

## 4. Dashboard Reliability Fixes (`dashboard-secure.js`)

- Added `runTaskTransaction()` wrapper used by `pushTask`, `toggleStatus`, and `removeTask` with:
  - `taskMutationInFlight` lock and trigger button `disabled` toggling to prevent duplicate/concurrent writes.
  - Registration number validation (`CSAuth.isValidRegNo(safeID) && safeID !== 'ADMIN'`) and array bounds checks (returning `undefined` to abort invalid transactions cleanly).
  - `try / catch / finally` error handling, checking `result.committed`, preserving `taskInput.value` on `pushTask` failure, and displaying errors in a dedicated `#dashboard-notice` node outside `#task-container` so `renderTasks()` does not wipe status notices.
- Updated `startCounters()` to clear any previous `counterTimer` before starting a new animation pass.

---

## 5. Insights Data-Integrity Fixes (`insights-secure.js`)

- Replaced `.catch(() => null)` on `db.ref('publicStudentInsights').once('value')` with an explicit `{ ok, value, error }` check (`publishedStateVerified`).
- Distinguishes a genuinely absent record (`ok: true, value: null`) from a failed read (`ok: false`).
- When `publishedStateVerified === false`, disables **Publish / Update Results**, refuses to overwrite `publicStudentInsights` or fabricate `semester1`, and displays an explicit error banner instructing the admin to reload and retry.
- When `publishedStateVerified === true`, preserves existing `semester1` SGPA values while keeping `publicStudentInsights` visibility unchanged.

---

## 6. Migration Compatibility (`scripts/migrate-auth.cjs`)

- Updated `roleFor(regNo, record)` to preserve `'student'`, `'teacher'`, and `'admin'` roles (defaulting blank non-`ADMIN` legacy records to `'student'`, and throwing an explicit error on unsupported roles like `'moderator'` or `'principal'`—never silently downgrading or discarding).
- Updated `runMigration()` to avoid overwriting existing `authUsers/<uid>` mappings when re-run, and to fail explicitly if an existing mapping's `regNo` or `role` conflicts with the source record.
- Kept all `scripts/firebase-env-safety.cjs` local-emulator-only guards intact (rejects `cs-database-42dd0`, requires `APP_ENV=local`, `FIREBASE_EMULATOR_MODE=true`, and loopback endpoints).

---

## 7. Actual Emulator Test Results (Live Local Emulators)

Executed `node tests/auth-emulator.integration.cjs` against `firebase emulators:start --only auth,database --project demo-cs-dept-local` (`127.0.0.1:9099`, `127.0.0.1:9000`, `demo-cs-dept-local-default-rtdb`) after all edits:

- **Result:** **PASS** — `PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.`
- **Verified live against the emulator:**
  - Student (`GVAZSCS###`), `ADMIN`, and `GVAZSCS###` admin Auth sign-in; wrong password (`400`) & missing account (`400`); unmapped Auth UID (`authUsers/<uid>` = `null`, denied on Insights & forum).
  - Admin `shallow=true` key listing on `globalStudentDB` (`200`) and student denial (`401`/`403`); student single-field read (`globalStudentDB/<regNo>/name`, `200`).
  - `authUsers` validation: invalid role (`superadmin`), invalid `regNo` (`BADREG`), and unexpected fields denied (`401`/`403`); valid `teacher` mapping allowed (`200`); incomplete `authUsers/<uid>` mapping denied Insights & forum reads (`401`/`403`).
  - `globalStudentDB` validation: out-of-range `sgpa` (`15`), invalid task status (`bogus`), and invalid key (`INVALID_KEY`) denied (`401`/`403`); valid student record with `photoData` & `tasks` allowed (`200`).
  - `publicStudentInsights` validation: unexpected key (`semester3`) and out-of-range `sgpa` (`12`) denied (`401`/`403`); valid publish allowed (`200`) and mapped student read allowed (`200`).
  - Unlisted paths (`/attendance`, `/results`, `/resources`, `/announcements`) denied (`401`/`403`).
  - All Phase 6.3.4 forum rules preserved: valid query & answer (`200`), valid reply to legacy query (`200`), nested answer injection (forged Admin & self Student, `401`/`403`), orphan answer (`401`/`403`), forged author/role/regNo (`401`/`403`), oversized text (`401`/`403`), unexpected fields (`401`/`403`), invalid/non-ISO timestamps (`401`/`403`), cross-user/author edit/delete denied (`401`/`403`), admin query/answer create & delete (`200`).
  - All synthetic emulator Auth accounts and database records deleted in `finally`, and emulator daemon stopped cleanly.

---

## 8. Offline Test Results (After Final Edits)

| Check | Scope | Result | Notes |
|---|---|---|---|
| `node --test tests/*.test.cjs` | All 8 test files (including new [backend-hardening.test.cjs](file:///c:/Data/computer-science-main/tests/backend-hardening.test.cjs) and expanded [firebase-safety.test.cjs](file:///c:/Data/computer-science-main/tests/firebase-safety.test.cjs)) | **PASS (75/75)** | 75 passed, 0 failed, 0 skipped, 326.48 ms. |
| `node --check` on all `*.js` / `*.cjs` | All 27 JS/CJS files | **PASS (27/27)** | Zero syntax errors. |
| JSON parse validation | All 7 JSON files | **PASS (7/7)** | Valid JSON. |
| `git diff --check` | Working tree | **PASS** | Zero whitespace errors (Git LF/CRLF warnings only). |

---

## 9. Work Status Classification

- **Implemented & Verified in Live Emulator:** `database.rules.json` validation & mapping tightening; `CSAuth.getShallowKeys` `?shallow=true` REST query; Phase 6.3.4 forum rules; unlisted path denials.
- **Implemented & Verified via Offline VM/Unit Tests (Partially Verified — live browser UI not run):** `dashboard-secure.js`, `insights-secure.js`, `my-card.js` targeted field reads & reliability/integrity fixes; `scripts/migrate-auth.cjs` `teacher`/`student`/`admin` role preservation & non-overwrite safeguards.
- **Blocked / Not Run in This Phase:** Interactive browser & staging CSP testing (`HIGH-04`), real mobile device PWA verification (`MED-05`), server-side Auth rate limiting (`HIGH-02`), and server-side forum quota/backend write service (`HIGH-03`).

---

## 10. Remaining Risks & Production Blockers

1. **`CRIT-01` (Production Blocker):** `PRODUCTION_HOSTS` in `security.js` permits only `computer-science-main.vercel.app` (`gvc-cs.vercel.app` and `csdept2026.vercel.app` blocked); working-tree changes remain uncommitted vs `HEAD`; and `cs-database-42dd0` Email/Password provider, Authorized Domains, and production `authUsers/<uid>` mappings remain unverified.
2. **`HIGH-02` & `HIGH-03`:** No server-side per-account login brute-force protection (`login.js` uses `sessionStorage` UX friction) and no server-side forum posting-volume quota or `regNo` scrubbing (requires trusted backend/Cloud Function decision).
3. **`HIGH-04` (Staging Browser Prerequisite):** Staging browser testing with `vercel.json` CSP headers is required to verify `?shallow=true` fetch + Auth + RTDB + `dashboard.html` / `insights.html` / `my-card.html` in a real browser.
4. **Legacy Forum Admin Edits (`MED-02`):** Admin deletion of legacy forum threads works, while admin `PATCH`/`PUT` edits on historical non-ISO queries remain blocked by `$queryId/.validate` until legacy records are normalized/archived.
5. **Remaining Client Hygiene (`MED-01`, `MED-04`, `MED-05`):** 100-char `session.name` vs 80-char forum `author` limit, redundant `cjp-exact.js`/`script.js` cleanup, and `my-card.html` missing `pwa-client.js`.

---

## 11. Exact Files Modified / Created in Phase 6.3.7

- Modified: `database.rules.json`
- Modified: `security.js`
- Modified: `dashboard-secure.js`
- Modified: `dashboard.html`
- Modified: `insights-secure.js`
- Modified: `my-card.js`
- Modified: `scripts/migrate-auth.cjs`
- Modified: `tests/firebase-safety.test.cjs`
- Modified: `tests/auth-emulator.integration.cjs`
- Created: `tests/backend-hardening.test.cjs`
- Created: `docs/testing/PHASE_6_3_7_BACKEND_SECURITY_REPORT.md`
