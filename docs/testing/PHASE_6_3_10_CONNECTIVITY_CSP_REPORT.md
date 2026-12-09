# Phase 6.3.10 — Firebase Connectivity Resilience and CSP Remediation Report

**Date:** 2026-12-09  
**Baseline Reports:** `docs/testing/PHASE_6_3_9_BROWSER_VERIFICATION_REPORT.md`, `docs/testing/PHASE_6_3_8_BROWSER_VERIFICATION_REPORT.md`, `docs/testing/PHASE_6_3_7_BACKEND_SECURITY_REPORT.md`  
**Target Environment:** Local Firebase Emulators (`demo-cs-dept-local`, Auth `127.0.0.1:9099`, Database `127.0.0.1:9000`, namespace `demo-cs-dept-local-default-rtdb`) + local static HTTP server (`http://127.0.0.1:5500`).  
**Safety Compliance:** Zero production Firebase/Vercel access, zero real student/admin accounts or credentials, zero database-rule weakening, zero changes to student name/SGPA visibility, zero PWA identity/service-worker changes, and zero commits, pushes, or deployments.

---

## 1. Executive Summary

- **`HIGH-04` (Firebase RTDB `/.lp` Fallback CSP) Resolved & Live-Chrome Verified:** Confirmed in live Chrome that Firebase Realtime Database compat SDK v9.22.1 `BrowserPollConnection` requires **both** `script-src` (for `/.lp?start=t...` and `/.lp?id=...&seg0=...` JSONP scripts) **and** `frame-src` (for `/.lp?dframe=t...` hidden iframe). Updated `vercel.json` CSP with the exact single configured production RTDB origin (`https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`) in `script-src` and `frame-src`—**zero wildcards**, zero `unsafe-inline` in `script-src`, and zero `unsafe-eval`. Live Chrome re-testing against the local emulator (`http://127.0.0.1:9000` in the local server's `script-src` + `frame-src`) confirmed all `/.lp` requests returned **HTTP `200`** with **0 CSP violations**, and `my-card.html?manage=1` and `dashboard.html` loaded authenticated data cleanly without hanging in `auth-pending`.
- **Dashboard Offline/Queued Transaction State Model Implemented & Live-Chrome Verified:** Updated `dashboard-secure.js` with an explicit 5-state model (`idle`, `submitting`, `waiting_for_connection`, `committed`, `failed`) driven by `navigator.onLine`, `online`/`offline` events, Firebase `.info/connected`, and transaction promise resolution. Live Chrome verified that offline `pushTask` transitions to `"Waiting for connection..."`, preserves `#task-input`, disables push/toggle/remove controls (`"WAITING FOR CONNECTION…"`), prevents duplicate submissions, and automatically completes upon reconnect (`"Task assigned successfully."`).
- **Regression Suites:** Offline unit/static suite **PASS (76/76)**, JS/CJS syntax **PASS (27/27)**, JSON validation **PASS (7/7)**, `git diff --check` **PASS**, and live local Firebase Emulator integration `tests/auth-emulator.integration.cjs` **PASS**.

---

## 2. Preflight and Working-Tree Status

- Read `PHASE_6_3_9_BROWSER_VERIFICATION_REPORT.md`, `PHASE_6_3_8_BROWSER_VERIFICATION_REPORT.md`, and `PHASE_6_3_7_BACKEND_SECURITY_REPORT.md`.
- Inspected `vercel.json`, `database.rules.json`, `security.js`, `dashboard-secure.js`, `dashboard.html`, `tests/backend-hardening.test.cjs`, and `tests/security-remediation.test.cjs`.
- Verified working tree preserved all uncommitted Phase 6.1–6.3.9 changes across tracked and untracked files prior to Phase 6.3.10 edits.

---

## 3. Original Firebase Fallback Reproduction Evidence

Captured during Phase 6.3.9 (`conversation://93dfc464-a208-42f1-a2f9-92913cb3bc84`) and reproduced in Phase 6.3.10 (`conversation://b050ea03-b35b-4855-a1de-5b7ded0238dd`):

1. Authenticated session established in Chrome against `127.0.0.1:9099` / `127.0.0.1:9000` (`ws://127.0.0.1:9000/.ws?...`).
2. Controlled WebSocket failure triggered via Chrome `Offline` emulation reload; Firebase RTDB compat SDK v9.22.1 persisted `firebase:previous_websocket_failure` in `localStorage`.
3. On subsequent `Online` navigation to `my-card.html?manage=1` and `dashboard.html`, the SDK bypassed WebSockets and used `BrowserPollConnection`:
   - **Pre-fix `script-src 'self' https://www.gstatic.com` (Phase 6.3.9):** Blocked all 14 `GET http://127.0.0.1:9000/.lp?...` script injections, causing `authUsers/<uid>` lookup to hang and trapping `my-card.html?manage=1` in `html.auth-pending`.
   - **Intermediate check (`script-src` fixed, `frame-src` unset — Phase 6.3.10 Test B initial run):** `/.lp` scripts returned `200` and pages loaded, **but** Chrome logged:
     ```text
     Framing 'http://127.0.0.1:9000/' violates the following Content Security Policy directive: "default-src 'self'". The request has been blocked. Note that 'frame-src' was not explicitly set, so 'default-src' is used as a fallback.
     ```
     specifically triggered by `GET http://127.0.0.1:9000/.lp?dframe=t&id=...&ns=demo-cs-dept-local-default-rtdb`.

---

## 4. Exact CSP Root Cause

1. Firebase Realtime Database JS SDK v9.22.1 (`firebase-database-compat.js`) falls back to `BrowserPollConnection` whenever a WebSocket attempt fails (`firebase:previous_websocket_failure`).
2. `BrowserPollConnection` relies on **both**:
   - Dynamically injected `<script src="<databaseURL>/.lp?start=t...">` / `<script src="<databaseURL>/.lp?id=...&seg0=...">` JSONP tags (governed by `script-src`), and
   - A hidden frame request `<databaseURL>/.lp?dframe=t&id=...` (governed by `frame-src`, which previously fell back to `default-src 'self'`).
3. `vercel.json` had `script-src 'self' https://www.gstatic.com` and omitted `frame-src` (defaulting to `'self'`), blocking both the JSONP script and the `dframe=t` frame.

---

## 5. CSP Change and Security Justification (`vercel.json`)

Updated `Content-Security-Policy` in `vercel.json:90`:

- `script-src`: `'self' https://www.gstatic.com https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`
- `frame-src`: `'self' https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`

### Security Justification
- **Zero wildcards:** Permits only the single exact production RTDB host configured in `security.js`, avoiding `https://*.firebasedatabase.app` (which would trust scripts/frames from any third-party Firebase project).
- **No unsafe directives:** No `'unsafe-inline'`, no `'unsafe-eval'`, and no broad `https:` scheme in `script-src` or `frame-src`.
- **Preserved protections:** `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'`, `upgrade-insecure-requests`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy` remain untouched.

---

## 6. Dashboard Transaction State Model (`dashboard-secure.js`)

Implemented a deterministic 5-state lifecycle (`txState` exposed on `#dashboard-notice[data-tx-state]`):

1. **`idle`:** Controls enabled (`PUSH NEW TASK`). Displays an informational offline hint (`"You are offline. Task changes will wait for connection before saving."`) if `navigator.onLine === false` or `.info/connected` is `false`.
2. **`submitting`:** Entered when online and a transaction starts; disables push/toggle/remove buttons (`"SAVING…"`) to prevent concurrent/duplicate writes.
3. **`waiting_for_connection`:** Entered if `navigator.onLine === false` or `.info/connected === false` when starting (or during) a queued Firebase transaction; displays `"Waiting for connection — your task update is queued by Firebase and will commit automatically once reconnected."`, disables push/toggle/remove buttons (`"WAITING FOR CONNECTION…"`), and **preserves `#task-input`**. Automatically transitions to `submitting` (`"Connection restored — completing queued task update…"`) upon `online` / `.info/connected === true` without using arbitrary failure timeouts.
4. **`committed`:** Entered **only** when Firebase transaction resolves with `result && result.committed === true`; clears `#task-input` (for `pushTask`), displays success feedback, and re-enables controls.
5. **`failed`:** Entered on `result.committed === false` (aborted transaction, distinct message) or rejected promise; preserves `#task-input` and restores controls.

*Limitation on queued transactions:* Firebase RTDB JS SDK does not provide a cancellation API for an already-dispatched `transaction()` once queued locally; `dashboard-secure.js` keeps controls locked (`taskMutationInFlight = true`) until the SDK promise settles rather than fabricating a fake timeout failure.

---

## 7. Exact Files Changed

- Modified: `vercel.json` (added exact RTDB origin to `script-src` and `frame-src`)
- Modified: `dashboard-secure.js` (implemented 5-state offline/pending transaction model + `.info/connected` and `online`/`offline` listeners + control locking across `renderTasks()`)
- Modified: `tests/security-remediation.test.cjs` (verified exact `script-src` & `frame-src`, no wildcards/unsafe directives, preserved security headers)
- Modified: `tests/backend-hardening.test.cjs` (added deterministic offline queued transaction, reconnection, duplicate click, and control restoration tests)
- Created: `docs/testing/PHASE_6_3_10_CONNECTIVITY_CSP_REPORT.md` (this report)

---

## 8. New Regression Tests

- **`tests/security-remediation.test.cjs`:** Asserts `script-src` equals `'self' https://www.gstatic.com https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`, `frame-src` equals `'self' https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`, neither contains `*`, `unsafe-inline`, `unsafe-eval`, or standalone `https:`, and `object-src`/`base-uri`/`frame-ancestors`/`form-action`/`connect-src` protections remain intact.
- **`tests/backend-hardening.test.cjs`:** Added deterministic VM test verifying offline pre-submit hint, `waiting_for_connection` state, `#task-input` preservation, `pushTaskBtn` + `.btn-status`/`.btn-remove` locking, duplicate click blocking, `online` transition to `submitting`, and eventual `committed` resolution + control restoration.

---

## 9. Offline Test Results (After Final Edits)

| Check | Scope | Result | Details |
|---|---|---|---|
| `node --test tests/*.test.cjs` | All 8 offline test suites | **PASS (76/76)** | 76 passed, 0 failed, 0 skipped (`279.01 ms`). |
| `node --check` on `*.js` / `*.cjs` | All 27 repository JS/CJS files | **PASS (27/27)** | Zero syntax errors. |
| JSON validation | 7 JSON files (`vercel.json`, `database.rules.json`, `firebase.json`, `.firebaserc`, `manifest.json`, `package.json`, `package-lock.json`) | **PASS (7/7)** | All valid JSON. |
| `git diff --check` | Working tree | **PASS** | Zero whitespace errors (Git LF/CRLF warnings only). |

---

## 10. Live Emulator Results (After Final Edits)

Executed `node tests/auth-emulator.integration.cjs` against `firebase emulators:start --only auth,database --project demo-cs-dept-local` (`127.0.0.1:9099`, `127.0.0.1:9000`, `demo-cs-dept-local-default-rtdb`):

- **Result:** **PASS** — `PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.`
- Confirmed student & admin Auth, trusted UID mapping enforcement, `shallow=true` key listing, schema validation, unlisted path denials, and all Phase 6.3.4/6.3.7 forum rules remain intact.

---

## 11. Live Chrome Results

Executed in isolated Chrome contexts via `browser` subagent (`conversation://b050ea03-b35b-4855-a1de-5b7ded0238dd`) against `http://127.0.0.1:5500` and local Firebase Emulators:

| Test Group | Status | Observed Evidence |
|---|---|---|
| **A. Normal Connection** | **PASS** | Student (`GVAZSCS998`) dashboard (`SYNTHETIC BROWSER STUDENT`, `8.750`, `94%`) and Admin (`GVAZSCS997`) dashboard task create (`"Task assigned successfully."`), toggle (`"Task status updated."`), and delete (`"Task deleted."`) succeeded with **0 CSP errors**. |
| **B. WebSocket Failure & `/.lp` Fallback** | **PASS** (after `frame-src` addition) | After forcing WebSocket failure via `Offline` reload, `my-card.html?manage=1` and `dashboard.html` used `http://127.0.0.1:9000/.lp?...` (including `dframe=t` iframe and `seg0` JSONP requests), **all returned HTTP `200`**, **0 CSP violations** occurred, neither page hung in `auth-pending`, and authenticated student/admin data loaded cleanly. |
| **C. Offline Task Behavior** | **PASS** | Offline transition showed `"You are offline. Task changes will wait for connection before saving."`; pushing `"Phase 6.3.10 Offline Task"` entered `"Waiting for connection — your task update is queued by Firebase and will commit automatically once reconnected."`, disabled push (`"WAITING FOR CONNECTION…"`), disabled `TOGGLE`/`REMOVE` buttons, and preserved `#task-input`. Reconnecting resolved cleanly (`"Task assigned successfully."`), cleared input, restored controls, and created exactly 1 task (subsequently removed & logged out). Screenshot: `C:\Users\moham\.gemini\antigravity\brain\b050ea03-b35b-4855-a1de-5b7ded0238dd\.system_generated\steps\116\media_0.png`. |

---

## 12. Known Limitations

1. **Dynamic RTDB Shard Hosts in Production `.lp` Fallback:** In production, Firebase RTDB `/.lp?start=t` on `https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app` can direct subsequent long-polling packets to dynamic regional shard hostnames (e.g., `s-apse1a-nss-*.asia-southeast1.firebasedatabase.app`). Because wildcard `script-src` / `frame-src` (`*.firebasedatabase.app`) violates the zero-wildcard CSP rule and would trust arbitrary Firebase projects, `vercel.json` permits **only** the configured `databaseURL` origin. If staging reveals shard redirections during WebSocket-blocked fallback, the safer long-term architecture is eliminating JSONP `<script>` transport (e.g., REST `fetch` / Cloud Functions API or WebSocket-enforced transport with explicit offline error fallback).
2. **`dframe=t` `unload` Permissions-Policy Warning:** Firebase RTDB v9.22.1's `dframe=t` iframe attaches a legacy `unload` listener, triggering a benign `Permissions policy violation: unload is not allowed in this document.` console message during `.lp` fallback (not a CSP block; `.lp` still succeeded `200`).
3. **Logout Listener Timing:** Clicking Log out while `dashboard.html` has active `.on('value')` task listeners briefly logs `permission_denied` in Console right before `window.location.replace('login.html')` completes, confirming RTDB rules immediately revoke access on sign-out.
4. **Offline `toggleStatus` / `removeTask` in Chrome:** Live Chrome Group C tested offline `pushTask` + reconnect end-to-end; offline `toggleStatus` / `removeTask` share the identical `runTaskTransaction()` helper (verified in `backend-hardening.test.cjs` and normal Chrome Test A, not separately toggled offline in Chrome).

---

## 13. Remaining `CRIT-01`, `HIGH-02`, and `HIGH-03` Blockers

1. **`CRIT-01` (Production Cutover & Console Readiness):** `PRODUCTION_HOSTS` in `security.js` permits only `computer-science-main.vercel.app` (`gvc-cs.vercel.app` and `csdept2026.vercel.app` remain blocked); working-tree changes remain uncommitted vs `HEAD`; and `cs-database-42dd0` Email/Password provider, Authorized Domains, and production `authUsers/<uid>` mappings remain unverified.
2. **`HIGH-02` (Server-Side Login Brute-Force Protection):** `login.js` throttling remains client-side `sessionStorage` UX only; requires server-side quotas / auth broker in a future phase.
3. **`HIGH-03` (Server-Side Forum Quotas & `regNo` Privacy):** Direct student forum writes lack server-side rate limits and expose `regNo` to mapped users; requires a future trusted backend phase.
4. **Staging CSP Verification:** Must still verify `vercel.json` CSP against a real HTTPS staging Firebase RTDB instance when WebSockets are blocked (to observe whether production RTDB redirects `.lp` to shard subdomains).

---

## 14. Cleanup Confirmation

- Executed `browser-fixtures.cjs cleanup`, deleting all synthetic Auth accounts (`GVAZSCS998`, `GVAZSCS996`, `GVAZSCS997`, `GVAZSCS994`) and RTDB records (`authUsers/*`, `globalStudentDB/*`, `publicStudentInsights`).
- Verified live Database Emulator root returned **`HTTP 200` / `null`** and Auth Emulator `accounts:signInWithPassword` returned **`HTTP 400 EMAIL_NOT_FOUND`** for all four synthetic accounts.
- Stopped both background daemons (local HTTP server on `127.0.0.1:5500` and Firebase Emulators on `127.0.0.1:9099` / `9000`) and confirmed `0` active background tasks remain.

---

## 15. Production Readiness Verdict

**Verdict: NOT READY FOR PRODUCTION RELEASE (BLOCKED).**

Phase 6.3.10 resolved both confirmed local Chrome defects (`HIGH-04` CSP `.lp` fallback in non-wildcard form and dashboard offline/queued transaction state handling), with **76/76** offline tests, live emulator integration, and live Chrome Tests A, B, and C passing. Production deployment remains blocked on `CRIT-01`, `HIGH-02`, `HIGH-03`, and HTTPS staging verification of RTDB `.lp` shard behavior under `vercel.json` CSP.
