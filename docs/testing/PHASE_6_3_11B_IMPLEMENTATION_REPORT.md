# Phase 6.3.11B — Implementation & Login Remediation Report

**Status:** `LOCAL REMEDIATION COMPLETE — HOSTED STAGING PENDING`  
**Branch:** `security/phase-6-3-11-remediation` (uncommitted working tree atop `418b1528ebee488c5d3141743efd9bfb6e9e7535`)  
**Safety Compliance:** Zero production Firebase access, zero real student credentials, zero production rules/Cloud Run/Vercel deployments, zero Git commits/pushes/merges.

---

## 1. Layer-by-Layer Login Failure Diagnosis

Investigating the reported production failure on `https://csdept2026.vercel.app/login.html` (`POST /api/auth/login` HTTP 404 followed by `accounts:signInWithPassword` HTTP 400 `auth/invalid-login-credentials`) alongside code and live browser trace findings identified both deployment-state causes and local client/backend defects:

1. **Production Symptom (`404 /api/auth/login` & `400 auth/invalid-login-credentials` on `csdept2026.vercel.app`):**
   - `api/[...path].js` and the Phase 6.3.11A.5 canonical domain alignment (`csdept2026.vercel.app`) exist only in the uncommitted local working tree on `security/phase-6-3-11-remediation`, and no hosted Cloud Run broker URL (`PORTAL_BACKEND_URL`) is configured on Vercel.
   - The separate build live at `csdept2026.vercel.app` fell back to legacy direct `accounts:signInWithPassword` (`gvazscs013@cs-database-42dd0.firebaseapp.com`), which Firebase rejected with `HTTP 400` because no migrated password accounts exist in production Auth.
   - The current local `security.js` (`CSAuth.signIn()`) already enforces non-bypassable broker login (`POST /api/auth/login` -> `signInWithCustomToken()`), never calls `signInWithEmailAndPassword`, and fails closed when `/api/auth/login` is unconfigured (`503` -> `backend-unconfigured`).

2. **Confirmed Local Client Defect — Stale `sessionStorage` Cross-Account Lockout (`login.js`):**
   - Live Desktop Chrome CDP verification (`task-947`) surfaced a concrete bug in `login.js`: legacy `MAX_FAILS = 5` / `LOCK_MS = 5 * 60 * 1000` client-side throttling (`cs_login_failures`, `cs_login_locked_until` in `sessionStorage`) counted every failure across different accounts and locked the entire browser tab for 5 minutes even after server-side rate-limit windows (`LOGIN_ACCOUNT_WINDOW_MS`, `LOGIN_ACCOUNT_LOCK_MS`) had expired and been cleared.
   - `login.js` also lacked explicit UI error mapping for `backend-unconfigured`, `backend-unavailable`, and `auth/broker-error`, falling through to the generic message instead of informing users that authentication service is temporarily unavailable.

3. **Confirmed Local Backend Defect — Disabled Account Gap on Active Tokens (`backend/handlers.cjs`):**
   - `handleLogin()` rejected `credentialRecord.disabled === true`, but `authenticateForumCaller()` (`POST /api/forum/queries`, `POST /api/forum/answers`) did not check `serverPrivate/authAccounts/<hmac>.disabled`, permitting an already-issued Firebase ID token to keep posting until token expiry (~1 hour) after an administrator disabled the account.

4. **Confirmed Staging Tooling Gaps:**
   - Missing synthetic CSPRNG staging/emulator provisioning tool covering `student` (`GVAZSCS998`), `teacher` (`GVAZSCS995`), and `admin` (`GVAZSCS997`) without touching production (`cs-database-42dd0`).
   - Missing isolated static staging client builder (`dist-staging/`) capable of binding a dedicated non-production staging Firebase Web App and staging Vercel hostname without modifying checked-in production `security.js` or `vercel.json`.
   - `scripts/local-emulator-dev-server.cjs` did not explicitly exclude `/api/` and `/node_modules/` from static file serving fallthrough.

---

## 2. Implemented Changes

| File | Change Summary | Purpose |
|---|---|---|
| `api/[...path].js` | Added Google-signed OIDC ID token acquisition (`wif` via Vercel OIDC + GCP STS/IAM or `sa-json` via RS256 JWT exchange) sent in `X-Serverless-Authorization` while keeping `Authorization` intact for Firebase ID tokens; fail closed with `503` if invoker credentials are missing/invalid; sanitized upstream non-JSON Cloud Run HTML errors into structured JSON. | Allow Vercel serverless proxy to invoke private `--no-allow-unauthenticated` Cloud Run without exposing unauthenticated endpoints or leaking HTML error pages. |
| `login.js` | Removed client-side `MAX_FAILS` / `cs_login_locked_until` `sessionStorage` lockout (and clears legacy keys on load); mapped `backend-unconfigured`, `backend-unavailable`, `backend-auth-unavailable`, and `auth/broker-error` to an explicit temporary-unavailable message. | Rely solely on authoritative server rate-limit enforcement without false 5-minute client lockouts across retries; give clear feedback when broker/proxy/IAM auth fails closed. |
| `backend/handlers.cjs` | Updated `authenticateForumCaller()` to fetch `serverPrivate/authAccounts/<hmac>` and reject `credentialRecord.disabled === true` with HTTP `403` (`auth/user-disabled`). | Prevent disabled accounts from submitting forum questions or answers using cached ID tokens. |
| `scripts/local-emulator-dev-server.cjs` | Added `/api/` and `/node_modules/` to `isBlockedStaticPath()`. | Keep static server fallback strictly limited to public frontend assets. |
| `scripts/provision-staging-accounts.cjs` | New synthetic-only provisioning & cleanup helper using `crypto.randomBytes()` CSPRNG passwords in memory only (never logged or saved), strictly rejecting `cs-database-42dd0`. | Provide repeatable provisioning/teardown for synthetic student (`GVAZSCS998`), teacher (`GVAZSCS995`), and admin (`GVAZSCS997`) fixtures. |
| `scripts/prepare-staging-client.cjs` | New isolated staging bundle builder outputting a clean Vercel Project Root in `dist-staging/` (`api/[...path].js`, staging-patched `security.js` + `vercel.json`, static assets; skipping repo dev/firebase config files), strictly rejecting `cs-database-42dd0`, `demo-cs-dept-local`, and production hostnames. | Prepare isolated hosted staging deployments where `api/[...path].js` builds as a serverless function without loosening production `PRODUCTION_HOSTS` or production CSP. |
| `.gitignore` | Added `dist-staging/`. | Prevent generated staging bundles from entering Git history. |
| `tests/auth-login.test.cjs` | Added `login.js` unit test verifying `backend-unconfigured`/`backend-unavailable`/`backend-auth-unavailable`/`auth/broker-error` UX, legacy lockout cleanup, and `auth/too-many-requests` retry recovery. | Prevent regression of client lockout and error handling. |
| `tests/security-backend.test.cjs` | Added backend/broker outage, Cloud Run IAM `X-Serverless-Authorization` (`wif` & `sa-json` + token caching + HTML error sanitization), empty/malformed payload, invalid custom token, teacher role sign-in, disabled-account login & forum rejection, `provision-staging-accounts.cjs` CSPRNG/cleanup, and `prepare-staging-client.cjs` root packaging/isolation tests. | Expand automated coverage across proxy, backend, and client edge cases. |
| `docs/testing/PHASE_6_3_11B_INITIAL_AUDIT.md` | Pre-implementation reconnaissance audit. | Document baseline causes and change scope before edits. |
| `docs/testing/PHASE_6_3_11B_STAGING_SETUP.md` | Isolated hosted staging setup runbook aligned with `--no-allow-unauthenticated` Cloud Run IAM invocation and `dist-staging/` Vercel Project Root packaging. | Enable safe owner setup of separate staging Firebase, Cloud Run, and Vercel projects. |
| `docs/testing/PHASE_6_3_11B_TEST_MATRIX.md` | 20-scenario verification matrix distinguishing offline unit tests, live emulator checks, Chrome CDP desktop/mobile E2E, and pending hosted staging tests. | Track exact execution evidence and remaining external blockers. |

---

## 3. Verification Summary

- **Offline Unit & Security Suite (`node --test tests/*.test.cjs`, run after final code/test edits):** `89/89` PASS (`0` failed, `0` skipped).
- **Syntax & Static Checks (run after final code/test edits):** `node --check` passed on all `42` `.js`/`.cjs` files; JSON parsing passed on `7` `.json` files; `git diff --check` exited `0`.
- **Live Firebase Emulator Integration (`node tests/auth-emulator.integration.cjs` against `demo-cs-dept-local` Auth `127.0.0.1:9099` + RTDB `127.0.0.1:9000`):** PASS (executed prior to the final `api/[...path].js` Cloud Run IAM addition and `backend-auth-unavailable` label update; clean fixture teardown confirmed with RTDB `200 null` and Auth `count: 0`).
- **Live Chrome CDP Desktop & Mobile E2E (`chrome-e2e-6-3-11b.cjs` against local dev server `127.0.0.1:5500` + Firebase Emulators):** PASS across `student(desktop)`, `teacher(mobile)`, and `admin(desktop+mobile)` (`prodHits: 0`, `cspViolations: 0`, `consoleErrors: 0`, `unhandledRejections: 0`, `lp200Count: 5`, `customTokenExchanges: 3`), executed after the `login.js` lockout removal and prior to the `api/[...path].js` Cloud Run IAM follow-up.
- **Hosted HTTPS Staging Execution:** `BLOCKED / NOT RUN` (no separate staging Firebase project, Cloud Run URL, or staging secrets exist in the local environment).

---

## 4. Remaining Risks & Production Blockers

1. **Hosted Staging End-to-End Verification (Owner Infrastructure Required):** TLS hop behavior between Vercel (`api/[...path].js`), Cloud Run (`PORTAL_BACKEND_URL`), Firebase `signInWithCustomToken`, and hosted HTTPS RTDB `/.lp` shard routing has not been verified outside local emulators.
2. **Production Rollout Prerequisites (Explicitly Out of Scope in Phase 6.3.11B):** Production `cs-database-42dd0` and `csdept2026.vercel.app` still lack deployed Cloud Run broker, `PORTAL_BACKEND_URL` + `PORTAL_PROXY_SHARED_SECRET` Vercel env vars, published Phase 6.3.4/6.3.11 database rules, and broker scrypt verifier migration for real portal users.
3. **Auth Domain Enumeration Mitigation Pending Production Migration:** Production Firebase Auth still permits client `signInWithPassword` until Email/Password sign-in or passwordless hardening is completed post-migration in `cs-database-42dd0`.
