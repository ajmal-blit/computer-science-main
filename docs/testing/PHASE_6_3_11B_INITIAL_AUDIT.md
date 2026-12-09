# Phase 6.3.11B — Initial Reconnaissance Audit

**Date:** 2026-12-09  
**Repository:** `c:\Data\computer-science-main`  
**Git Branch & HEAD:** `security/phase-6-3-11-remediation` at `418b1528ebee488c5d3141743efd9bfb6e9e7535` (`security: prepare phase 6.3.11A.3 backend routing and migration safeguards`), with uncommitted Phase 6.3.11A.5 canonical domain alignment edits (`csdept2026.vercel.app`).  
**Scope:** Read-only pre-implementation audit comparing checked-in code, working tree, Phase 6.3.11A.3–A.5 reports, and observed live `csdept2026.vercel.app` browser errors.

---

## 1. Confirmed Working Components (Code & Local Verification Evidence)

1. **Client Authentication Core (`security.js`, `auth-page-guard.js`, `login.js`):**
   - Exact canonical host guard (`PRODUCTION_HOSTS = Set(['csdept2026.vercel.app'])`) requiring HTTPS port 443; rejects `gvc-cs.vercel.app`, `computer-science-main.vercel.app`, unknown previews, and unflagged loopback hosts.
   - `CSAuth.signIn()` normalizes `regNo`, calls `POST /api/auth/login`, exchanges returned `customToken` via `auth.signInWithCustomToken()`, reads trusted `authUsers/<uid>`, validates `session.regNo === reg` and supported `role` (`student`, `teacher`, `admin`), and signs out cleanly on missing/mismatched mapping.
   - `getSessionAsync()` deduplicates concurrent calls, `waitForAuthState()` safely unsubscribes synchronous callbacks, and `readTrustedMapping()` / `CSAuth.restGet()` provide authenticated HTTPS `fetch` fallback on `.lp` CSP blocks.
2. **Vercel Same-Origin Proxy (`api/[...path].js`, `vercel.json`):**
   - Enforces route allowlist (`GET /api/health`, `POST /api/auth/login`, `/api/forum/queries`, `/api/forum/answers`), rejects HTTP or loopback `PORTAL_BACKEND_URL` (`503`), prioritizes `x-vercel-forwarded-for` / `x-real-ip`, attaches `X-Portal-Proxy-Secret`, and enforces `Cache-Control: no-store`.
3. **Backend Security Broker & Forum Gateway (`backend/*`):**
   - Verifies salted `scrypt` password verifiers in `serverPrivate/authAccounts/<hmac>`, enforces atomic pre-`scrypt` slot reservation + RTDB `ETag` CAS rate limits, returns non-enumerating `401` responses, verifies `X-Portal-Proxy-Secret` when configured, mints Firebase Custom Tokens, verifies ID tokens, enforces forum quotas, omits `regNo` publicly, writes admin-only `cs_department_forum_audit`, and supports graceful `SIGTERM`/`SIGINT` shutdown.
4. **Realtime Database Rules & Authorizations (`database.rules.json`, `dashboard-secure.js`, `insights-secure.js`, `my-card.js`):**
   - `serverPrivate` locked `.read: false, .write: false`; `cs_department_forum_audit` readable only by admins; direct student forum writes disabled; student own-record access and non-admin teacher restrictions enforced; PWA manifest/service worker preserved.

---

## 2. Incomplete Components & Gaps Identified

1. **Hosted Staging Environment & Isolated Client Build Mechanism Missing:**
   - No staging Firebase project, staging Cloud Run URL, or staging secrets exist locally.
   - `security.js` intentionally rejects any non-loopback domain outside `csdept2026.vercel.app` (`cs-database-42dd0`). There is not yet an isolated staging client build helper (`scripts/prepare-staging-client.cjs`) outputting to a gitignored staging directory (`dist-staging/`) so staging can test an isolated staging Firebase project without weakening production `PRODUCTION_HOSTS`.
2. **Synthetic Account Provisioning Tooling (`scripts/provision-staging-accounts.cjs`) Gap:**
   - Existing `scripts/provision-broker-accounts.cjs` expects pre-populated `globalStudentDB/<regNo>/password` records rather than generating CSPRNG credentials and creating complete synthetic Auth + `authUsers/<uid>` + `globalStudentDB` + `serverPrivate/authAccounts/<hmac>` fixtures for the required `GVAZSCS998` (student), `GVAZSCS995` (teacher), and `GVAZSCS997` (admin) matrix.
3. **Disabled Account Enforcement During Active Forum Calls (`backend/handlers.cjs`):**
   - `handleLogin` rejects `credentialRecord.disabled === true`, **but** `authenticateForumCaller()` (`POST /api/forum/queries`, `POST /api/forum/answers`) in cloud mode does not check `serverPrivate/authAccounts/<hmac>.disabled`, so an already-authenticated token issued before an account is disabled could still post until ID token expiry (`~1h`).
4. **Backend-Unavailable UI Clarity (`login.js`):**
   - When `/api/auth/login` fails closed with `503` (`backend-unconfigured`) or `502` (`backend-unavailable`), `login.js` falls into the generic fallback error rather than surfacing a clear service-unavailable message (`auth/broker-error`, `backend-unconfigured`, `backend-unavailable`).
5. **Local Dev Server Hygiene (`scripts/local-emulator-dev-server.cjs`):**
   - Static path exclusion blocks `/backend/`, `/functions/`, `/scripts/`, `/tests/`, and dotfiles, but should also explicitly block `/api/` and `/node_modules/` if present.

---

## 3. Root Causes of Observed Login Failures (Code & Console Evidence)

1. **`POST https://csdept2026.vercel.app/api/auth/login` -> `HTTP 404`:**
   - Phase 6.3.11A.3 (`api/[...path].js`) and Phase 6.3.11A.5 (`csdept2026.vercel.app` alignment) are uncommitted in the local working tree (`418b152` precedes A.5; `csdept2026.vercel.app` live site was not deployed from this tree with `api/[...path].js` + `PORTAL_BACKEND_URL` Cloud Run backend). Without `api/[...path].js` and a live `PORTAL_BACKEND_URL`, `/api/auth/login` returns `404`.
2. **`accounts:signInWithPassword` -> `HTTP 400` (`auth/invalid-login-credentials`):**
   - The separate build running at `csdept2026.vercel.app` fell back to direct Firebase Auth password sign-in after the `404`. Firebase returned `400 INVALID_LOGIN_CREDENTIALS` because production Firebase Auth accounts (`gvazscs013@cs-database-42dd0.firebaseapp.com`) have not been migrated/provisioned in `cs-database-42dd0` (and legacy `scripts/migrate-auth.cjs` has never been run against production).

---

## 4. Unknowns Requiring Hosted Staging Access

- Actual end-to-end TLS connectivity from Vercel serverless (`api/[...path].js`) to Cloud Run (`PORTAL_BACKEND_URL` + `PORTAL_PROXY_SHARED_SECRET` + `TRUST_PROXY_MODE=hops`, `TRUST_PROXY_HOPS=2`).
- Whether hosted regional Firebase RTDB (`https://<staging-rtdb>.firebasedatabase.app`) redirects `/.lp` long-polling packets to dynamic shard hostnames (`s-*.firebasedatabase.app`) when WebSockets are blocked over HTTPS.
- Mobile Chrome viewport / real-network reconnection telemetry on hosted HTTPS staging.

---

## 5. Exact Files Planned for Phase 6.3.11B Changes

1. `.gitignore` — Add `dist-staging/`.
2. `backend/handlers.cjs` — Reject `disabled` accounts inside `authenticateForumCaller()` in addition to `handleLogin()`.
3. `login.js` — Surface explicit unavailable notice for `backend-unconfigured`, `backend-unavailable`, and `auth/broker-error`.
4. `scripts/local-emulator-dev-server.cjs` — Exclude `/node_modules/` and `/api/` from static file serving fallthrough.
5. `scripts/provision-staging-accounts.cjs` — Create synthetic-only CSPRNG provisioning & cleanup utility supporting `GVAZSCS998` (student), `GVAZSCS995` (teacher), and `GVAZSCS997` (admin) without printing or persisting passwords.
6. `scripts/prepare-staging-client.cjs` — Build isolated staging static bundle (`dist-staging/`) targeting dedicated staging Firebase + exact staging host without altering production `security.js` or `vercel.json`.
7. `tests/auth-login.test.cjs`, `tests/security-backend.test.cjs`, `tests/auth-emulator.integration.cjs` — Cover all 20 matrix scenarios (including teacher login/restrictions, disabled accounts, empty/malformed payloads, invalid custom tokens, `503`/`502` backend errors, invalid proxy secrets, staging bundle isolation, and synthetic provisioning).
8. Deliverables in `docs/testing/`: `PHASE_6_3_11B_INITIAL_AUDIT.md`, `PHASE_6_3_11B_IMPLEMENTATION_REPORT.md`, `PHASE_6_3_11B_STAGING_SETUP.md`, `PHASE_6_3_11B_TEST_MATRIX.md`.
