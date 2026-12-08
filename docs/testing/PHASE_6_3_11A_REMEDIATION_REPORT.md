# Phase 6.3.11A — Critical and High-Risk Security Remediation Report

**Date:** 2026-12-09  
**Baseline:** Phase 6.3.10 (`docs/testing/PHASE_6_3_10_CONNECTIVITY_CSP_REPORT.md`)  
**Target Emulator Environment:** `demo-cs-dept-local` (Auth `127.0.0.1:9099`, Realtime Database `127.0.0.1:9000`, namespace `demo-cs-dept-local-default-rtdb`, local portal+API server `http://127.0.0.1:5500`)  
**Safety Compliance:** Zero production Firebase or Vercel access, zero production data or account modifications, zero database-rule weakening, zero changes to student name/SGPA/leaderboard visibility, zero PWA identity/manifest/service-worker changes, and zero commits, pushes, merges, or deployments.

---

## 1. Workstream Completion Matrix

| Workstream | Finding | Status | Verification Scope |
|---|---|---|---|
| **1. Production Domain & Auth Compatibility** | `CRIT-01` | **IMPLEMENTED LOCALLY — PRODUCTION ACTIVATION PENDING** | Verified locally via VM/unit tests (`computer-science-main.vercel.app` HTTPS + exact host match; `gvc-cs.vercel.app` & `csdept2026.vercel.app` blocked). Production Vercel assignment & Firebase Console readiness remain pending. |
| **2. Server-Side Login Abuse Protection** | `HIGH-02` | **IMPLEMENTED LOCALLY — PRODUCTION ACTIVATION PENDING** | Implemented non-bypassable Custom Token Auth Broker + `scrypt` verifiers + HMAC rate limits + atomic RTDB CAS. Verified via offline tests (`tests/security-backend.test.cjs`), live Firebase Emulator (`tests/auth-emulator.integration.cjs`), and local dev server HTTP check. Interactive Chrome check blocked (`DevToolsActivePort` unavailable); Cloud Run / Functions v2 deployment & disabling Email/Password direct client sign-in remain pending. |
| **3. Forum Privacy & Posting Quotas** | `HIGH-03` | **IMPLEMENTED & VERIFIED IN LOCAL EMULATOR — PRODUCTION ACTIVATION PENDING** | Direct student/teacher RTDB writes disabled in `database.rules.json`; trusted backend enforces ID token verification, trusted `authUsers/<uid>` resolution, sanitized 4-field public records (omitting `regNo`), admin-only `cs_department_forum_audit`, and atomic quotas. Verified in offline unit tests, live Emulator integration, and local dev server HTTP check; historical scrub + rollback script tested cleanly in unit suite. |
| **4. RTDB CSP Fallback & Transport Reliability** | `HIGH-04` | **IMPLEMENTED LOCALLY — STAGING VERIFICATION PENDING** | Preserved zero-wildcard exact-origin CSP in `vercel.json` and added `securitypolicyviolation` / bounded-timeout authenticated RTDB REST `fetch` fallback (`CSAuth.restGet` / `readTrustedMapping`) so `auth-pending` never hangs if `.lp` fallback is blocked. Dynamic production RTDB shard behavior (`s-*.firebasedatabase.app`) requires HTTPS staging verification. |

---

## 2. Findings Before Remediation & Root Causes

1. **`CRIT-01` (Production Hostname & Auth Cutover):**
   - *Before:* Three hostnames appeared across project history (`computer-science-main.vercel.app`, `gvc-cs.vercel.app`, `csdept2026.vercel.app`). Checked-in source enforced host allowlisting, while `PRODUCTION_HOSTS` did not explicitly enforce HTTPS on production origins, and the Firebase Auth implementation remained uncommitted relative to `HEAD` (which still had legacy plaintext RTDB password reads).
   - *Root Cause:* Repository evidence (`README.md`, `sitemap.xml`, `robots.txt`, `security.js`) establishes **`computer-science-main.vercel.app`** as the sole verified canonical host, whereas `gvc-cs.vercel.app` (`PENDING_PRODUCTION_HOST`) and `csdept2026.vercel.app` lack external Vercel ownership/redirect verification.
2. **`HIGH-02` (Client-Only Login Throttling & Direct Identity Toolkit Bypass):**
   - *Before:* `login.js` tracked failures only in browser `sessionStorage`. `security.js` called `firebase.auth().signInWithEmailAndPassword()` directly against Google Identity Toolkit (`identitytoolkit.googleapis.com`) using the public Web API key.
   - *Root Cause:* Putting a HTTP proxy in front of `signInWithPassword` is trivially bypassed by calling Identity Toolkit directly with the public Firebase Web API key, and Identity Platform `beforeSignIn` blocking functions execute only *after* successful credential verification (never counting failed password guesses).
3. **`HIGH-03` (Direct Student Forum Writes & Public `regNo` Exposure):**
   - *Before:* `forum.js` pushed directly to `cs_department_forum_queries_global` via RTDB SDK including every poster's `regNo` in public readable records, and RTDB rules could not enforce per-user posting quotas across arbitrary `push()` keys or scrub `regNo` into an admin-only audit trail.
   - *Root Cause:* Direct client writes coupled public discussion storage with registration-number accountability and lacked a trusted rate-limited backend write gateway.
4. **`HIGH-04` (RTDB `/.lp` CSP Fallback & Shard Uncertainty):**
   - *Before:* Phase 6.3.10 added the exact production RTDB origin to `script-src` and `frame-src` in `vercel.json`, eliminating local CSP violations. However, if production RTDB redirects `/.lp` long-polling packets to dynamic regional shard hosts (`s-*.asia-southeast1.firebasedatabase.app`), strict non-wildcard `script-src`/`frame-src` would block the shard and leave `database.ref('authUsers/' + uid).once('value')` stalled in `html.auth-pending`.

---

## 3. Architecture Decisions & Security Trade-offs

### Workstream 1 — Canonical Hostname & HTTPS Enforcement
- Kept `PRODUCTION_HOSTS = new Set(['computer-science-main.vercel.app'])` in `security.js` based strictly on repository evidence (`README.md`, `sitemap.xml`, `robots.txt`), keeping `gvc-cs.vercel.app` (`PENDING_PRODUCTION_HOST`) and `csdept2026.vercel.app` blocked fail-closed.
- Added explicit HTTPS (`protocol !== 'https:'`) and standard port enforcement on production hosts in `CSAuth.resolveFirebaseEnvironment()`.
- Exposed `CSAuth.getEmailAlias()` cleanly alongside existing `normalizeRegNo()` and `isValidRegNo()`.

### Workstream 2 — Non-Bypassable Auth Broker (`HIGH-02`)
- **Decision:** Replaced client-side `auth.signInWithEmailAndPassword()` in `security.js` with a trusted backend broker (`POST /api/auth/login`) backed by salted `crypto.scrypt` verifiers (`N=16384, r=8, p=1, keylen=64`) stored strictly under `serverPrivate/authAccounts/<hmac>` (`.read: false, .write: false` in `database.rules.json`), returning short-lived **Firebase Custom Tokens** (`createCustomToken(uid)`) exchanged by the browser via `auth.signInWithCustomToken(customToken)`.
- **Direct Identity Toolkit Bypass Prevention:**
  1. Browser login code contains zero calls to `signInWithEmailAndPassword`.
  2. When accounts are provisioned via `backend/provision.cjs`, Auth accounts do not use user passwords in Firebase Auth (random CSPRNG passwords in emulator, and pending Email/Password sign-in method deactivation in Firebase Console `cs-database-42dd0` once production verifiers are provisioned). Direct calls to `accounts:signInWithPassword` cannot verify user passwords, while `accounts:signInWithCustomToken` continues to operate normally.
- **Abuse Controls & Privacy:**
  - Account and network buckets live under `serverPrivate/rateLimits/{loginAccounts,loginNetworks}/<hmac-sha256>` — raw registration numbers, IPs, passwords, and custom tokens are never stored as rate-limit keys or written to logs.
  - Unknown accounts run constant-work dummy `scrypt` verification, increment failure counters identically to wrong passwords, and return the exact generic `401` (`auth/invalid-login-credentials`) response.
  - Concurrent brute-force requests use per-key async serialization + RTDB REST `X-Firebase-ETag` / `If-Match` Compare-And-Swap (`412` retry loop), preventing TOCTOU races across concurrent requests and multiple Cloud Run instances.
  - `TRUST_PROXY_MODE=rightmost` extracts the edge-appended IP in `X-Forwarded-For` on Cloud Run / GFE rather than trusting attacker-supplied leading header entries.
  - Opportunistic TTL cleanup (`cleanupExpiredBuckets`) prunes expired buckets.
- **Deployment Flexibility (Trade-off):** Implemented the backend (`backend/*.cjs`, `backend/server.js`) with **zero third-party runtime npm dependencies** using Node built-ins (`node:http`, `node:crypto`, `fetch`), deployable directly to **Cloud Run** (`backend/Dockerfile`) or via the **Cloud Functions v2** adapter (`functions/index.js`). Trade-off: Cloud deployment / Vercel `/api/*` rewrite must sit behind same-origin `'self'` (recommended) or exact Cloud Run origin added to `connect-src`.

### Workstream 3 — Trusted Forum Backend & Migration (`HIGH-03`)
- **Decision:** Direct student and teacher RTDB writes on `cs_department_forum_queries_global` are now **disabled** in `database.rules.json` (`.write` restricted strictly to `role === 'admin'` for moderation).
- **Backend Flow (`POST /api/forum/queries`, `POST /api/forum/answers`):**
  1. Verifies Firebase ID token server-side (`verifyIdToken` — Auth Emulator `accounts:lookup` locally; Google RS256 x509 public certs in cloud mode).
  2. Reads `authUsers/<uid>` from RTDB; rejects unmapped or invalid accounts (`403`).
  3. Rejects unexpected or client-forged fields (`regNo`, `role`, `author`, `answers`, `timestamp`) with `400`.
  4. Atomically enforces per-user posting quotas (`serverPrivate/rateLimits/forumPosts/<hmacUid>`, defaults: 5 queries / 15 total posts per hour) via RTDB `ETag` CAS (`429` on exhaustion).
  5. Sanitizes public author display name (capped at 80 chars, resolving `MED-01`, and falling back to `'CS Student'` / `'Department Faculty'` / `'Department Admin'` if blank or equal to `regNo`), writes 4-field public post (`{ author, role, text, timestamp }`, **zero `regNo`**) via RTDB `POST`, and writes audit attribution (`{ uid, regNo, author, role, createdAt }`) into admin-only `cs_department_forum_audit`.
- **Historical Data Preservation:** Historical queries and answers remain untouched in `cs_department_forum_queries_global` and render normally. `forum.js` and `POST /api/forum/answers` continue replying cleanly under historical records (even those with legacy locale timestamps or `legacyExtra` fields). `scripts/scrub-forum-regno.cjs` performs non-destructive attribution migration (`--apply`) and supports lossless reversal (`--rollback`).

### Workstream 4 — CSP & RTDB Fallback Resilience (`HIGH-04`)
- Retained exact-origin `script-src` and `frame-src` in `vercel.json:90` (`https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`, zero wildcards, zero `unsafe-inline` scripts, zero `unsafe-eval`).
- Added `securitypolicyviolation` detection (`CSAuth.isCspFallbackDetected()`) and a bounded-timeout (`4000ms`) authenticated RTDB REST `fetch` fallback (`CSAuth.restGet()` + `readTrustedMapping()`) in `security.js`, ensuring mapped sessions resolve over HTTPS `fetch` (`connect-src`) rather than hanging in `html.auth-pending` even if both WebSockets and dynamic `.lp` shard frames are blocked.

---

## 4. Exact Files Modified and Created in Phase 6.3.11A

### Created
- `backend/config.cjs` — Strict emulator vs cloud environment validation and security configuration
- `backend/crypto-utils.cjs` — Salted `scrypt` verification (constant-work dummy branch), HMAC-SHA256 key derivation, IPv4/IPv6 & proxy-safe IP normalization
- `backend/firebase-rest.cjs` — Zero-dependency Firebase Auth (`verifyIdToken`, `createCustomToken`) and atomic RTDB REST (`X-Firebase-ETag` / `If-Match` CAS) client
- `backend/rate-limiter.cjs` — Shared atomic rate-limit / forum quota engine + TTL bucket cleanup
- `backend/handlers.cjs` — Route handlers (`/api/auth/login`, `/api/forum/queries`, `/api/forum/answers`, `/api/health`)
- `backend/server.js` — Cloud Run / loopback HTTP server entrypoint
- `backend/provision.cjs` — Server-side `scrypt` credential verifier provisioning helper
- `backend/Dockerfile` — Cloud Run container definition
- `functions/index.js` & `functions/package.json` — Cloud Functions v2 HTTP entrypoint adapter
- `scripts/scrub-forum-regno.cjs` — Historical forum `regNo` scrub & rollback migration utility
- `scripts/local-emulator-dev-server.cjs` — Local emulator HTTP + `/api` dev server enforcing `vercel.json`-aligned CSP
- `tests/security-backend.test.cjs` — Comprehensive backend unit & concurrent rate-limit / forum quota / migration test suite
- `docs/testing/PHASE_6_3_11A_REMEDIATION_REPORT.md` — This report

### Modified
- `security.js` — HTTPS production guard, Custom Token Auth broker client (`signIn` without `signInWithEmailAndPassword`), `authorizedPost`, `restGet`, `securitypolicyviolation` detection & REST mapping fallback
- `login.js` — Added explicit handling for server `429` (`auth/too-many-requests`)
- `forum.js` — Routed query and answer submissions through `CSAuth.authorizedPost('/forum/queries' | '/forum/answers')` while preserving `renderQueries` and admin moderation
- `database.rules.json` — Added `.read: false, .write: false` `serverPrivate`, admin-readable `.write: false` `cs_department_forum_audit`, disabled direct student/teacher forum writes, and updated closed `.validate` schemas to stop requiring `regNo` publicly
- `tests/auth-login.test.cjs` — Updated for Custom Token Auth broker flow and added HTTPS, CSP REST fallback, and updated DB rule assertions
- `tests/auth-emulator.integration.cjs` — Added live emulator tests for non-bypassable broker login, direct `signInWithPassword` failure, concurrent RTDB `ETag` CAS throttling & recovery, `serverPrivate` & `cs_department_forum_audit` ACLs, denied direct student forum writes, backend sanitized forum writes, concurrent forum quotas, and legacy query replies

*(Preserved untouched: `manifest.json`, `sw.js`, `offline.html`, `pwa-client.js`, icons, `vercel.json` CSP/security headers, `insights-secure.js`, `my-card.js`, `dashboard-secure.js`, student/SGPA visibility.)*

---

## 5. Tests and Execution Status

### A. Tests Actually Executed & Passed

1. **Full Offline Regression Suite (`node --test tests/*.test.cjs`):**
   - **Result:** **PASS — 81 passed, 0 failed, 0 skipped** (`762.13 ms`).
   - Covers `auth-login.test.cjs`, `backend-hardening.test.cjs`, `firebase-safety.test.cjs`, `mobile-bottom-nav.test.cjs`, `navbar.test.cjs`, `pwa.test.cjs`, **`security-backend.test.cjs`**, `security-remediation.test.cjs`, and `synthetic-admin-fixture.test.cjs`.
2. **JS/CJS Syntax Validation (`node --check` across all 38 `.js`/`.cjs` files):**
   - **Result:** **PASS — 38/38 valid**.
3. **JSON Validation (7 `.json` files including `database.rules.json`, `vercel.json`, `functions/package.json` + `.firebaserc`):**
   - **Result:** **PASS — all valid JSON**.
4. **Git Working-Tree Whitespace Check (`git diff --check`):**
   - **Result:** **PASS — exit code `0`** (Git printed LF/CRLF conversion notices only).
5. **Live Local Firebase Emulator Integration Suite (`node tests/auth-emulator.integration.cjs` against `demo-cs-dept-local` `127.0.0.1:9099` + `127.0.0.1:9000`):**
   - **Result:** **PASS** — `PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.`
   - Live verified: `serverPrivate` admin/student denial, direct `accounts:signInWithPassword` failure against broker-provisioned account, `/api/auth/login` + `signInWithCustomToken`, concurrent brute-force `429` & post-window `200` recovery, direct student forum write denials (`401`), forged backend payload rejection (`400`), unauthenticated/unmapped backend rejection (`401`/`403`), sanitized public forum posts (no `regNo`), `cs_department_forum_audit` student denial + admin read (`200`), concurrent forum quota `429`, legacy non-ISO query backend reply (`201`), and admin moderation deletes (`200`).
6. **Local Dev Server E2E Check (`http://127.0.0.1:5500` running `scripts/local-emulator-dev-server.cjs` + live Emulators):**
   - **Result:** **PASS (`DEV_SERVER_E2E_PASS`)** — Verified CSP/security headers on `/login.html`, `401` on invalid credentials, `200` Custom Token issuance + Auth Emulator exchange, `201` on `/api/forum/queries` & `/api/forum/answers` with `regNo` omitted publicly, and clean teardown (`DB_ROOT: 200 null`, `EMAIL_NOT_FOUND` for synthetic fixtures).

### B. Tests Blocked by Missing Infrastructure (Not Run in Phase 6.3.11A)

- **Live Chrome DevTools Verification (`browser` subagent):**
  - **Status:** **BLOCKED** — Chrome remote debugging was unavailable at execution time (`Could not find DevToolsActivePort for chrome at C:\Users\moham\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`).
  - **Prior Baseline Note:** Phase 6.3.10 previously verified `vercel.json` CSP fallback (`/.lp` HTTP `200`, `0` CSP violations) and `dashboard-secure.js` offline queued task transactions in live Chrome (`Test A/B/C`), **prior to** the Phase 6.3.11A Custom Token broker and backend forum client changes. Those new `login.html` + `forum.html` + REST fallback interactive Chrome flows remain to be re-verified once Chrome remote debugging is open.

### C. Tests Requiring HTTPS Staging (Pending)

- Real HTTPS browser verification against a dedicated staging Firebase project (`staging` RTDB, staging Cloud Run/Cloud Functions v2 `/api/*` rewrite, synthetic accounts) to observe whether production/regional RTDB (`*.asia-southeast1.firebasedatabase.app`) redirects `/.lp?start=t` packets to dynamic shard hostnames (`s-*.firebasedatabase.app`) when WebSockets are blocked.
- End-to-end verification of `security.js` REST fallback (`restGet` / `readTrustedMapping`) when an `.lp` shard is blocked by CSP in a live HTTPS browser.

### D. Tests Requiring Production-Console Configuration (Pending — Never Executed Here)

- Confirming `computer-science-main.vercel.app` vs `gvc-cs.vercel.app` / `csdept2026.vercel.app` Vercel ownership, Production deployment assignment, and redirect rules.
- Verifying `cs-database-42dd0` `authUsers/<uid>` completeness, migrating/provisioning `scrypt` verifiers into `serverPrivate/authAccounts/<hmac>`, and disabling client `Email/Password` provider sign-in after broker activation.

---

## 6. Local Deployment & Future Staging Instructions

### Local Emulator Full-Stack Run (Two Terminals)
1. **Terminal 1 — Start Firebase Auth & Database Emulators:**
   ```powershell
   firebase emulators:start --only auth,database --project demo-cs-dept-local
   ```
2. **Terminal 2 — Start Local Static Portal + Trusted Security Backend (`http://127.0.0.1:5500`):**
   ```powershell
   node scripts/local-emulator-dev-server.cjs
   ```
3. Open `http://127.0.0.1:5500/login.html?firebaseEnv=emulator` in the same browser tab for synthetic testing.

### Future Staging Deployment (Cloud Run + Vercel Same-Origin `/api` Rewrite)
1. Provision a dedicated **staging** Firebase project and RTDB instance (never `cs-database-42dd0`).
2. Deploy `backend/Dockerfile` to Cloud Run (or deploy `functions/portalApi` via Cloud Functions v2) with Secret Manager env vars:
   - `FIREBASE_EMULATOR_MODE=false`
   - `FIREBASE_PROJECT_ID=<staging-project-id>`
   - `FIREBASE_DATABASE_URL=<staging-rtdb-url>`
   - `AUTH_RATE_LIMIT_HMAC_SECRET=<32+ byte high-entropy random secret>`
   - `ALLOWED_CORS_ORIGINS=https://<staging-vercel-host>`
   - `TRUST_PROXY_MODE=rightmost`
3. Attach the Cloud Run service IAM role (`roles/iam.serviceAccountTokenCreator` on its own service account for `iam:signJwt` custom tokens + Firebase Realtime Database Admin access).
4. Configure staging `vercel.json` `rewrites` so `/api/:path*` proxies cleanly on `'self'` to `<staging-backend-url>/api/:path*`.
5. Run the **HTTPS Staging WebSocket-Blocked Procedure**: block `wss://` in DevTools or network filter, sign in via staging broker, monitor Network/Console for `/.lp` shard redirects (`s-*.firebasedatabase.app`), verify zero `auth-pending` deadlock, and verify `/api/forum/queries` & `/api/forum/answers` quota/audit behavior.

---

## 7. Migration and Rollback Strategy

### A. Historical Forum Privacy Migration (`scripts/scrub-forum-regno.cjs`)
1. **Backup:** Export encrypted backup of `cs_department_forum_queries_global` before running any migration.
2. **Audit/Dry-Run:** Inspect legacy counts without mutating data (`apply: false`).
3. **Apply (`--apply`):** For every historical query or nested answer carrying `regNo`, copy attribution (`uid`, `regNo`, `author`, `role`, `createdAt`) into `cs_department_forum_audit` (readable only by admins) and delete only the `regNo` field from `cs_department_forum_queries_global` — preserving all historical discussion text, timestamps, and threads.
4. **Rollback (`--apply --rollback`):** Re-populates removed `regNo` fields from `cs_department_forum_audit` if a revert to the legacy client shape is ever required.
5. **Rules Rollback:** If backend forum service must be temporarily bypassed in an emergency, `database.rules.json` `cs_department_forum_queries_global` rules can be reverted to Phase 6.3.7 student direct-write rules while keeping `serverPrivate` closed.

### B. Auth Broker Cutover & Rollback
1. **Cutover Sequence:** Deploy backend (`POST /api/auth/login`) -> provision `serverPrivate/authAccounts/<hmac>` `scrypt` verifiers (or operator-approved first-login / password-reset onboarding) -> verify custom token login in staging -> deploy client `security.js` -> disable public `Email/Password` sign-in provider in Firebase Console (so Identity Toolkit direct brute-force fails closed).
2. **Rollback:** Re-enabling `Email/Password` provider in Firebase Console and rolling back the Vercel deployment immediately restores direct Auth sign-in if the backend experiences an outage (with temporary loss of server-side per-account rate limiting).

---

## 8. Production-Only Configuration Steps Still Pending

1. **Vercel Canonical Domain Cutover (`CRIT-01`):** Owner verification of `gvc-cs.vercel.app`, confirmation/removal of any 308 redirect to `csdept2026.vercel.app`, confirmation of whether `computer-science-main.vercel.app` remains sole canonical origin or receives explicit approved cutover PR + Firebase Authorized Domain entry.
2. **Firebase Console Provider & Auth Hardening (`CRIT-01` & `HIGH-02`):** Verify/provision `cs-database-42dd0` `authUsers/<uid>` mappings, populate `serverPrivate/authAccounts` `scrypt` verifiers via approved admin migration, add exact canonical hostname(s) to **Authorized domains**, deploy Cloud Run / Cloud Functions v2 backend + Vercel `/api/*` rewrite, and **disable public Email/Password client provider** once custom-token broker login is active.
3. **Production Rules & Forum Migration (`HIGH-03`):** Deploy updated `database.rules.json` paired with the live forum backend, then run backup + `regNo` scrub migration into `cs_department_forum_audit`.
4. **HTTPS Staging CSP Shard Verification (`HIGH-04`):** Execute the WebSocket-blocked `.lp` check against HTTPS staging RTDB.
5. **Git Release & Verification (`Phase 6.3.11B`):** Re-run live Chrome verification with remote debugging enabled, commit reviewed changes cleanly, and perform final independent Phase 6.3.11B Release Readiness Audit.

---

## 9. Cleanup Verification

- Executed synthetic cleanup across Auth Emulator and RTDB Emulator: confirmed `GET http://127.0.0.1:9000/.json?ns=demo-cs-dept-local-default-rtdb&access_token=owner` returned **`HTTP 200` / `null`** and `accounts:signInWithPassword` returned **`HTTP 400 EMAIL_NOT_FOUND`** for `gvazscs998@demo-cs-dept-local.test` and `gvazscs997@demo-cs-dept-local.test`.
- Stopped both background daemons (Firebase Emulators and local HTTP dev server) and confirmed zero background tasks remain active.
