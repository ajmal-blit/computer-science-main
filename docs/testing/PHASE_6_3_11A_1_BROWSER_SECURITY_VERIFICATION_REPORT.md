# Phase 6.3.11A.1 — Browser E2E and Security Verification Report

**Date:** 2026-12-09  
**Baseline:** Phase 6.3.11A (`docs/testing/PHASE_6_3_11A_REMEDIATION_REPORT.md`)  
**Target Emulator Environment:** `demo-cs-dept-local` (`127.0.0.1:9099` Auth Emulator, `127.0.0.1:9000` RTDB Emulator, namespace `demo-cs-dept-local-default-rtdb`, local HTTP + `/api` server `http://127.0.0.1:5500`)  
**Browser Engine:** Google Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) launched with an isolated temporary test profile (`--user-data-dir`, `--headless=new`, `--remote-debugging-port=9229`) driven over Chrome DevTools Protocol (CDP). The user's normal Chrome profile was never accessed or modified.  
**Safety Compliance:** Zero production Firebase/Vercel access, zero real accounts or credentials, zero Cloud Run / Cloud Functions / rules / hosting deployments, and zero commits, pushes, or merges.

---

## 1. Browser Test Matrix (Live Dedicated-Profile Chrome CDP)

Executed end-to-end against `http://127.0.0.1:5500` and live Firebase Emulators using ephemeral synthetic student (`GVAZSCS998`) and admin (`GVAZSCS997`) accounts:

| Check | Status | Observed Browser Network / DOM / Console Evidence |
|---|---|---|
| Protected-page redirect (`dashboard.html`, `forum.html` unauthenticated) | **PASS** | Immediately redirected to `/login.html?reason=login-required` rendering `"Please sign in to access this page."`. |
| Invalid password & unknown account (`GVAZSCS989`) handling | **PASS** | Both submitted `POST /api/auth/login` returning HTTP **`401`** (observed count: `3` `401` responses including burst prep) with identical generic `"Invalid Registration Number or Password."` UI message (anti-enumeration). |
| Server-side rate-limit handling (`429`) & recovery after expiry | **PASS** | Repeated failures triggered HTTP **`429`** on `POST /api/auth/login` (`1` observed) with UI `"Too many failed attempts. Please wait a few minutes and try again."`; login succeeded cleanly after `4000ms` window expiration. |
| Student login via `/api/auth/login` + `signInWithCustomToken` | **PASS** | `POST /api/auth/login` -> HTTP **`200`**, `accounts:signInWithCustomToken` -> HTTP **`200`**, redirected to `index.html`. |
| Zero direct legacy/password Firebase Auth requests | **PASS** | **`0`** requests to `accounts:signInWithPassword` across entire session; **`0`** RTDB password-field reads. |
| Student dashboard rendering, access controls & refresh persistence | **PASS** | `dashboard.html` rendered `"Synthetic Browser Student"`, SGPA `8.75`, Attendance `94`, `#admin-section` hidden (`display: none`), direct SDK reads to `cs_department_forum_audit` & `serverPrivate` denied, and session persisted cleanly across `Page.reload`. |
| Student forum question & answer via trusted backend (`POST /api/forum/queries`, `/answers`) | **PASS** | `#author-name` read-only; no Student Delete moderation buttons; query (`201`) and answer (`201`) rendered live in `#queries-list`; **`GVAZSCS998` did not appear anywhere in `document.body.innerText`**. |
| Logout & post-logout protected-page guard | **PASS** | Logout redirected to `/login.html`; subsequent visit to `/dashboard.html?firebaseEnv=emulator` redirected back to `/login.html?reason=login-required`. |
| Admin login, shallow reads, offline queued task & reconnection | **PASS** | `GVAZSCS997` redirected to `dashboard.html`; `#student-select` hydrated via `?shallow=true`; offline emulation showed `"You are offline"`, pushing `"Chrome E2E Offline Task"` entered `data-tx-state="waiting_for_connection"` (`push-task-btn.disabled = true`, `#task-input` preserved), and going online committed cleanly (`data-tx-state="committed"`, task deleted cleanly afterward). |
| Admin forum moderation | **PASS** | Admin opened `forum.html`, clicked **Delete** (dialog accepted), and removed the test question cleanly. |
| Console errors, unhandled rejections & CSP violations | **PASS** | **`0` CSP violations**, **`0` blocked requests**, **`0` unhandled promise rejections**, **`0` `console.error` events**. |

---

## 2. Authentication Broker Security Findings & Remediations

Inspected all backend authentication files (`backend/server.js`, `backend/handlers.cjs`, `backend/rate-limiter.cjs`, `backend/firebase-rest.cjs`, `backend/crypto-utils.cjs`, `backend/config.cjs`, `backend/provision.cjs`, `backend/Dockerfile`, `functions/index.js`).

### Findings Remediated During Phase 6.3.11A.1 Review
1. **Concurrent Pre-`scrypt` Burst Window Fixed (`reserveAttemptSlot`):**
   - *Finding:* Previously, `handleLogin` checked `isRateLimited()` before `verifyPasswordScrypt()` and incremented `failures` only *after* `scrypt` finished. Multiple simultaneous wrong-password requests sent at `count === 0` could all pass `isRateLimited()` together before the first failure recorded.
   - *Fix:* Added atomic pre-`scrypt` slot reservation (`reserveAttemptSlot` tracking active leased `pending` slots alongside `count` via RTDB `X-Firebase-ETag` CAS in `backend/rate-limiter.cjs`) plus `releasePendingSlot` / `recordFailureAttempt` cleanup in `backend/handlers.cjs`. Verified in `tests/security-backend.test.cjs`: sending 8 simultaneous requests when `accountMaxFailures=3` blocks excess requests immediately with `429` before `scrypt` executes.
2. **Configurable `scrypt` Cost Parameters (`resolveScryptConfig`):**
   - *Finding:* `SCRYPT_PARAMS` (`N=16384, r=8, p=1, keylen=64`) was hardcoded in `backend/crypto-utils.cjs`.
   - *Fix:* Added `AUTH_SCRYPT_N`, `AUTH_SCRYPT_R`, `AUTH_SCRYPT_P`, and `AUTH_SCRYPT_KEYLEN` configuration in `backend/config.cjs` with enforced safe minimums (`N >= 16384` power-of-two, `r >= 8`, `p >= 1`, `keylen >= 32`) passed through `backend/provision.cjs` and `backend/handlers.cjs`.
3. **Request Body Size Guard (`readJsonBody`):**
   - Added immediate stream teardown (`req.destroy()`) and `settled` guard on oversized JSON payloads (`> 16 KB`).

### Verification of Controls
- **No plaintext passwords:** `serverPrivate/authAccounts/<hmac>` stores `{ uid, algorithm: 'scrypt', N, r, p, keylen, salt, hash, disabled, updatedAt }`. Verified absent of raw passwords in unit and integration tests.
- **Client isolation of verifiers & rate limits:** `database.rules.json` sets `"serverPrivate": { ".read": false, ".write": false }`. Live emulator tests confirmed BOTH student and admin client ID tokens receive `401 Permission denied` on `serverPrivate`.
- **HMAC privacy & anti-enumeration:** Account, network, and forum-quota keys are HMAC-SHA256 digests (`config.hmacSecret`, `>= 32` chars required outside emulator mode). Logs contain only timestamp, event code, and HTTP status (zero passwords, raw `regNo`, IPs, or tokens).
- **Direct Identity Toolkit bypass protection:** Browser code no longer calls `signInWithEmailAndPassword`. Broker-provisioned accounts use unguessable CSPRNG Auth passwords locally (`signInWithPassword` fails `400` in live emulator), and production activation must disable the Email/Password sign-in provider in Firebase Console once verifiers are migrated.

---

## 3. Proxy Trust Assessment (`backend/crypto-utils.cjs`, `backend/config.cjs`)

Evaluated three deployment topologies for `resolveClientIp(req, trustProxyMode, trustProxyHops)`:
- **Local Emulator (`TRUST_PROXY_MODE=none`, default locally):** Uses `req.socket.remoteAddress` strictly, ignoring any client-supplied `X-Forwarded-For` header.
- **Direct Cloud Run / Cloud Functions v2 (`TRUST_PROXY_MODE=rightmost`):** Google Front End (GFE) appends the verified TCP peer IP as the **rightmost** entry in `X-Forwarded-For`. Reading `parts[parts.length - 1]` defeats client-spoofed prefix headers (`X-Forwarded-For: 203.0.113.x`).
- **Vercel `/api/*` Rewrite -> Cloud Run Multi-Hop (`TRUST_PROXY_MODE=hops`, `TRUST_PROXY_HOPS=2`):** When Vercel edge proxies `/api/*` to Cloud Run, the chain becomes `<client>, <vercel-edge>, <gfe-hop>` (`rightmost` would collapse all users onto `<vercel-edge>` and cause shared-IP lockout!). `TRUST_PROXY_MODE=hops` with `TRUST_PROXY_HOPS=2` selects the Vercel-appended client IP (`parts[parts.length - 2]`).
  - *Required Cloud Run Deployment Safeguard:* If deploying behind Vercel `/api/*` rewrites, configure Cloud Run ingress / IAM or verify an edge shared secret so attackers cannot hit the `*.run.app` origin directly with a spoofed two-hop `X-Forwarded-For` header.

---

## 4. Service Account and Secret Handling Assessment

- **No embedded secrets in source:** Cloud mode requires runtime env / Secret Manager injection (`AUTH_RATE_LIMIT_HMAC_SECRET` >= 32 chars, refusing startup with default emulator secret or missing config).
- **Custom token signing without static key files:** On Cloud Run / Cloud Functions v2, `backend/firebase-rest.cjs` resolves default service account identity from GCE metadata and calls IAM `projects/-/serviceAccounts/<email>:signJwt` (`roles/iam.serviceAccountTokenCreator` required on its runtime service account) plus OAuth2 metadata tokens (`https://www.googleapis.com/auth/firebase.database`)—no checked-in JSON private keys required.
- **Least privilege:** Only `roles/iam.serviceAccountTokenCreator` (self-signing) and RTDB access on the specific project are needed by the backend service account; client SDKs remain governed strictly by `database.rules.json`.

---

## 5. Forum Security & Migration / Rollback Evidence

### Forum Backend Security (Verified in Unit Tests, Live Emulator & Chrome)
- Verified valid student question/answer (`201`), sanitized public record (`{ author, role, text, timestamp }`, **zero `regNo`**), admin-only `cs_department_forum_audit` write + student read denial (`401`) + admin read (`200`), forged `regNo`/`role`/`author`/`answers` rejection (`400`), invalid/missing/unmapped token rejection (`401`/`403`), direct student RTDB query/answer/nested-injection denial (`401`), concurrent quota `429` enforcement, historical legacy query reply (`201`), and admin delete moderation (`200`).

### Historical Scrub & Non-Overwriting Rollback Fix (`scripts/scrub-forum-regno.cjs`)
- **Gap caught during inspection:** Original `--rollback` iterated all audit records and would have written `regNo` back onto brand-new posts (`source: 'trusted-backend'`) created *after* the backup.
- **Fix:** Added `createForumBackup(rtdb)` / `--backup-out=<file>` and updated rollback (`--rollback` / `--backup-in=<file>`) to restore `regNo` **only** onto pre-backup / `source === 'historical-migration'` records and skip any post-backup records.
- **Live Emulator CLI Evidence (disposable synthetic fixtures, then deleted):**
  - Backup created: `{"mode":"backup","createdAt":"2026-12-08T22:17:03.241Z","totalQueries":1}`
  - Dry run: `{"mode":"scrub","apply":false,"totalQueries":1,"queriesWithRegNo":1,"answersWithRegNo":1}`
  - Apply scrub: `{"mode":"scrub","apply":true,"totalQueries":1,"queriesWithRegNo":1,"answersWithRegNo":1}` (`regNo` removed from public `qHistTest` & `aHistTest`, stored in `cs_department_forum_audit`)
  - Created post-backup record (`qPostTest` with `source: 'trusted-backend'`)
  - Rollback with backup: `{"mode":"rollback","apply":true,"restoredQueries":1,"restoredAnswers":1,"skippedPostBackup":1}` (`qHistTest`/`aHistTest` restored; `qPostTest` remained untouched with `regNo === undefined`) -> **`FORUM_SCRUB_AND_ROLLBACK_LIVE_EMULATOR_PASS`**.

---

## 6. CSP and Fallback Verification Results

- **Normal WebSocket Operation (Chrome CDP):** Observed `9` loopback WebSocket creations (`ws://127.0.0.1:9000/.ws`), live updates on `dashboard.html` and `forum.html`, and **`0` CSP violations**.
- **Network Interruption & Reconnect (Chrome CDP):** Offline emulation triggered `.info/connected` / `offline` notice, queued `"Chrome E2E Offline Task"` (`waiting_for_connection`), disabled controls safely, and auto-committed (`committed`) cleanly upon reconnection.
- **Forced WebSocket Failure -> `/.lp` JSONP & iframe Fallback (Chrome CDP):** With `firebase:previous_websocket_failure = 'true'`, `my-card.html?manage=1` loaded authenticated data cleanly via `http://127.0.0.1:9000/.lp?...` (both `dframe=t` iframe and JSONP script requests returned **HTTP `200`**, `lpFallbackCount200: 5`), `html.auth-pending` cleared cleanly, and **`0` CSP violations** occurred.
- **Simulated `.lp` CSP Block -> Authenticated REST Fallback (Chrome CDP):** Dispatching `securitypolicyviolation` for `/.lp?start=t` triggered `CSAuth.isCspFallbackDetected() === true`, and `CSAuth.getSessionAsync({ refresh: true })` + `CSAuth.restGet()` resolved the trusted `GVAZSCS997` session via `fetch` (`connect-src`) cleanly without hanging.
- **Production Behavior Explicitly Still Unverified:** Whether `https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app/.lp?start=t` redirects subsequent fallback packets to dynamic regional shard hosts (`s-*.firebasedatabase.app`) cannot be tested without hitting production or an HTTPS staging RTDB instance and remains **PENDING HTTPS STAGING VERIFICATION**.

---

## 7. Complete Verification Results (After Final Code Edits)

| Verification Command / Suite | Scope | Result | Details |
|---|---|---|---|
| `node --test tests/*.test.cjs` | All 9 offline test files (including hardened `security-backend.test.cjs` and `auth-login.test.cjs`) | **PASS (81/81)** | 81 passed, 0 failed, 0 skipped (`723.73 ms`–`875.12 ms`). |
| `node --check` on `*.js` / `*.cjs` | All 38 workspace JS/CJS source & test files | **PASS (38/38)** | Zero syntax errors. |
| JSON parse check | All 7 `.json` files + `.firebaserc` | **PASS (8/8)** | All valid JSON. |
| `node tests/auth-emulator.integration.cjs` | Live local Auth (`127.0.0.1:9099`) & RTDB (`127.0.0.1:9000`) Emulators | **PASS** | `PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.` |
| Live Forum Scrub + Rollback CLI | Disposable emulator data (`scripts/scrub-forum-regno.cjs`) | **PASS** | `FORUM_SCRUB_AND_ROLLBACK_LIVE_EMULATOR_PASS` (`skippedPostBackup: 1`). |
| Headless Chrome CDP E2E (dedicated profile) | `http://127.0.0.1:5500` + live Emulators (`GVAZSCS998` & `GVAZSCS997`) | **PASS** | `0` CSP violations, `0` console errors, `0` unhandled rejections, `0` `signInWithPassword` calls; temp profile & fixtures deleted (`DB_ROOT: 200 null`). |
| `git diff --check` | Working tree | **PASS** | Exit code `0` (LF/CRLF normalization notices only). |

---

## 8. Remaining Production-Only Verification & Updated Release Blockers

1. **Vercel Canonical Host & Rewrite Cutover (`CRIT-01`):** Verify Vercel ownership/assignment for `gvc-cs.vercel.app`, confirm/remove any redirect to `csdept2026.vercel.app`, confirm whether `computer-science-main.vercel.app` remains sole canonical origin, and configure Vercel `/api/:path*` rewrite to Cloud Run / Functions v2 (setting `TRUST_PROXY_MODE=hops` & `TRUST_PROXY_HOPS=2` plus proxy edge verification if behind Vercel).
2. **Backend Deployment & Auth Cutover (`HIGH-02`):** Deploy Cloud Run (`backend/Dockerfile`) or Cloud Functions v2 (`functions/index.js`) with Secret Manager `AUTH_RATE_LIMIT_HMAC_SECRET`, `roles/iam.serviceAccountTokenCreator`, and `cs-database-42dd0` RTDB access; provision `serverPrivate/authAccounts` `scrypt` verifiers via approved migration; add exact canonical host(s) to Firebase Auth **Authorized domains**; and **disable public Email/Password client provider** once broker custom-token login is verified live.
3. **Database Rules & Forum Migration (`HIGH-03`):** Publish updated `database.rules.json` paired with the live forum backend, take a protected backup of production `cs_department_forum_queries_global`, and run historical `regNo` scrub migration into `cs_department_forum_audit`.
4. **HTTPS Staging CSP Shard Verification (`HIGH-04`):** Execute the WebSocket-blocked `/.lp` test on a dedicated HTTPS staging RTDB instance to observe whether regional shard redirection occurs under `vercel.json` CSP.
5. **Clean Git Release Commit:** Commit and audit the uncommitted working-tree changes vs `HEAD` (since `HEAD` still reflects pre-Phase 6 legacy code).

---

## 9. Recommendation for Entering Phase 6.3.11B

**YES — Ready to enter Phase 6.3.11B (Independent Production Release Readiness Audit).**  
All Phase 6.3.11A code paths, offline suites (`81/81`), live Firebase Emulator integrations, historical forum backup/scrub/rollback safeguards, and dedicated-profile live Chrome CDP E2E tests have passed with clean teardown. Note that **the portal itself remains BLOCKED from immediate production deployment** until the pending staging/production-console activation steps listed in Section 8 are explicitly authorized and completed.
