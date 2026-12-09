# Phase 6.3.11A.3 — Remaining Production Blocker Remediation Report

**Date:** 2026-12-09  
**Starting Branch & Checkpoint Commit:** `security/phase-6-3-11-remediation` (`27b8fec3c9bbbfe875cf3b8772b9a7b45c2c904e`)  
**Safety Compliance:** Worked exclusively on branch `security/phase-6-3-11-remediation`. Zero switches/modifications to `main`, zero commits/pushes/merges/deployments, zero production Firebase/Vercel/Cloud Run/Functions access, zero production data/account mutations, zero rules/CSP weakening, and preserved PWA identity & student visibility.

---

## 1. Starting Branch and Working-Tree Preflight

- Checked starting state prior to Phase 6.3.11A.3 edits:
  - Branch: `security/phase-6-3-11-remediation`
  - `HEAD`: `27b8fec3c9bbbfe875cf3b8772b9a7b45c2c904e`
  - Untracked working tree contained only the documented Phase 6.3.11A.2 report (`docs/testing/PHASE_6_3_11A_2_GITHUB_CHECKPOINT_REPORT.md`).

---

## 2. Files Inspected and Modified / Created

### Inspected
- `README.md`, `sitemap.xml`, `robots.txt`, `security.js`, `vercel.json`, `firebase.json`, `.firebaserc`, `package.json`
- `backend/*` (`Dockerfile`, `config.cjs`, `crypto-utils.cjs`, `firebase-rest.cjs`, `handlers.cjs`, `provision.cjs`, `rate-limiter.cjs`, `server.js`) and `functions/*` (`index.js`, `package.json`)
- `database.rules.json`, `forum.js`, `scripts/scrub-forum-regno.cjs`, `scripts/migrate-auth.cjs`, `scripts/firebase-env-safety.cjs`
- `tests/security-backend.test.cjs`, `tests/auth-emulator.integration.cjs`

### Modified / Created in Phase 6.3.11A.3
- **Created `api/[...path].js`:** Same-origin Vercel Serverless Function proxy (`/api/health`, `/api/auth/login`, `/api/forum/queries`, `/api/forum/answers`) reading runtime `PORTAL_BACKEND_URL` (HTTPS-required, fail-closed `503` when unset), enforcing route/method allowlists, forwarding `Authorization` and client IP headers cleanly, attaching `X-Portal-Proxy-Secret` when configured, and enforcing `Cache-Control: no-store`.
- **Modified `vercel.json`:** Added explicit `"source": "/api/(.*)"` `Cache-Control: no-store` header rule while preserving strict CSP & security headers untouched.
- **Modified `backend/config.cjs` & `backend/handlers.cjs`:** Added `PORTAL_PROXY_SHARED_SECRET` (`>= 32` chars when set outside emulator mode) verification via `crypto.timingSafeEqual` on `/api/*` requests, plus unauthenticated `GET /healthz` probe endpoint (omitting project metadata).
- **Modified `backend/server.js` & `backend/Dockerfile`:** Added Cloud Run server timeouts (`keepAliveTimeout = 65000`, `headersTimeout = 66000`, `requestTimeout = 30000`), `SIGTERM`/`SIGINT` graceful shutdown (`attachGracefulShutdown`), and non-root `USER node` execution in `backend/Dockerfile`.
- **Modified `scripts/scrub-forum-regno.cjs`:** Upgraded with `?shallow=true` key listing + bounded pagination (`--page-size`, default `50`), atomic `rtdbCasTransaction` (`ETag`/`If-Match`) concurrent-write handling, idempotency verification, `--verify` post-migration pass (`verifyForumMigration`), rollback conflict detection (`deleted_since_backup`, `regno_mismatch`, `content_modified_since_backup`), and post-backup record protection.
- **Created `scripts/provision-broker-accounts.cjs`:** Emulator-safe verifier provisioning and password/lockout recovery CLI (`provisionFromStudentDb`, `resetAccountCredentials`) writing salted `scrypt` hashes strictly into `serverPrivate/authAccounts/<hmac>`.
- **Modified `tests/security-backend.test.cjs`:** Added unit tests for `api/[...path].js`, `PORTAL_PROXY_SHARED_SECRET`, `scripts/provision-broker-accounts.cjs`, and paginated/conflict-aware `scripts/scrub-forum-regno.cjs`.
- **Created `docs/testing/PHASE_6_3_11A_3_BLOCKER_REMEDIATION_REPORT.md`:** This report.

---

## 3. Domain and Vercel Routing Findings (`CRIT-01`)

### Observed Live Failure Context (`https://csdept2026.vercel.app/login.html`)
User testing on `https://csdept2026.vercel.app/login.html` produced:
- `POST https://csdept2026.vercel.app/api/auth/login` -> **HTTP `404`** -> `login.js:71 Firebase sign-in failed: auth/broker-error` (UI: `"Unable to reach the department sign-in service..."`).
- Benign Chromium warning: `beforeinstallpromptevent.preventDefault() called...` (normal deferred PWA install prompt UX in `pwa-client.js`; unrelated to login failure).

**Root Cause:**
1. The pushed GitHub checkpoint `27b8fec` updated `security.js` to call same-origin `POST /api/auth/login`, **before** any Vercel `/api/*` proxy existed (`api/[...path].js` was added locally afterward in Phase 6.3.11A.3) and **before** the Cloud Run / Functions v2 backend was deployed or configured via `PORTAL_BACKEND_URL`. Thus Vercel returned `404` for `/api/auth/login`.
2. Repository evidence (`README.md`, `sitemap.xml`, `robots.txt`, `security.js`) identifies **`computer-science-main.vercel.app`** as the only checked-in canonical production hostname, whereas `csdept2026.vercel.app` is currently serving live traffic externally (indicating Vercel custom/alias configuration or a separate modified deployment outside this repository's `PRODUCTION_HOSTS` allowlist).

### Domain and Routing Matrix

| Hostname | Repository Evidence | Current Behavior | Required Vercel Action | Required Firebase Action | Verification Status |
|---|---|---|---|---|---|
| `computer-science-main.vercel.app` | Present in `README.md`, `sitemap.xml`, `robots.txt`, and `security.js` (`PRODUCTION_HOSTS`) | Permitted only over HTTPS port 443; routes `/api/*` relative same-origin | Deploy repo including `api/[...path].js`, set `PORTAL_BACKEND_URL` + `PORTAL_PROXY_SHARED_SECRET`, and confirm whether this host or `csdept2026.vercel.app` is Production | Confirm `cs-database-42dd0` Authorized Domains includes exact chosen production origin | **OWNER ACTION REQUIRED / PREPARED — STAGING VERIFICATION REQUIRED** |
| `csdept2026.vercel.app` | Absent from code/sitemap/README; documented in prior host diagnosis & observed serving `/login.html` in user browser screenshot | Blocked fail-closed by checked-in `security.js` (`PRODUCTION_HOSTS`) | Owner must confirm whether `csdept2026.vercel.app` is the intended canonical domain; if canonical, add via approved PR (or 308 redirect to canonical domain) and update `sitemap.xml`/`robots.txt`/`README.md` | Authorize exact origin in Firebase Auth only if directly serving login | **OWNER ACTION REQUIRED** |
| `gvc-cs.vercel.app` | Listed solely as `PENDING_PRODUCTION_HOST` in `security.js:24` | Fails closed before Firebase init | Confirm ownership verification and removal of any 308 redirect; keep blocked or remove once canonical host is finalized | Authorize only if explicitly promoted | **OWNER ACTION REQUIRED (BLOCKED)** |
| `*.vercel.app` (Previews) | Excluded by `PRODUCTION_HOSTS` & tested in `auth-login.test.cjs` | Fails closed (`Firebase is disabled on this host`) | Keep fail-closed (`connect-src` / `PRODUCTION_HOSTS` unchanged) | Never add `*.vercel.app` to Authorized Domains | **FIXED AND TESTED LOCALLY** |
| `127.0.0.1` / `localhost` | Loopback emulator mode (`?firebaseEnv=emulator`) | Connects strictly to `127.0.0.1:9099` / `9000` and `/api/*` dev server | **NOT APPLICABLE** | Uses `demo-cs-dept-local` only | **FIXED AND TESTED LOCALLY** |

---

## 4. Backend Staging Deployment Readiness (`HIGH-02`)

### Verification Checklist
- **Health Checks & Startup/Shutdown:** Added `/healthz` alongside `/api/health`; configured `65s` keep-alive / `30s` request timeouts and `SIGTERM`/`SIGINT` graceful shutdown; `backend/Dockerfile` runs under unprivileged `USER node`. (**FIXED AND TESTED LOCALLY**)
- **Request Limits & CORS:** JSON payloads capped at `16 KB` (`req.destroy()` abort); CORS permits exact HTTPS origin allowlist only (`CANONICAL_PRODUCTION_ORIGIN` default, no wildcards); same-origin `api/[...path].js` keeps browser requests on `'self'`. (**FIXED AND TESTED LOCALLY**)
- **Proxy Shared Secret & IP Trust:** `api/[...path].js` attaches `X-Portal-Proxy-Secret` (`PORTAL_PROXY_SHARED_SECRET`), validated via `crypto.timingSafeEqual` in `backend/handlers.cjs` so attackers cannot call Cloud Run directly bypassing Vercel to spoof `X-Forwarded-For` hops (`TRUST_PROXY_MODE=hops`, `TRUST_PROXY_HOPS=2`). (**FIXED AND TESTED LOCALLY**)
- **Rate-Limit Atomicity & Non-Logging:** Atomic pre-`scrypt` slot reservation + RTDB `X-Firebase-ETag` CAS; structured logs emit timestamp, event code, and HTTP status only. (**FIXED AND TESTED LOCALLY**)

### Runtime Environment Variable Inventory
| Variable | Service | Required? | Purpose / Constraint |
|---|---|---|---|
| `FIREBASE_PROJECT_ID` | Cloud Run / Functions v2 | Yes | Staging project ID (e.g. staging project; production `cs-database-42dd0` only in prod) |
| `FIREBASE_DATABASE_URL` | Cloud Run / Functions v2 | Yes | Exact `https://...firebasedatabase.app` staging/prod RTDB URL |
| `AUTH_RATE_LIMIT_HMAC_SECRET` | Cloud Run / Functions v2 (Secret Manager) | Yes | Random >= 32-char secret for HMAC-keyed rate limits & `authAccounts` keys |
| `PORTAL_PROXY_SHARED_SECRET` | Vercel + Cloud Run (Secret Manager) | Recommended (`hops` mode) | Random >= 32-char shared secret verified on `X-Portal-Proxy-Secret` |
| `TRUST_PROXY_MODE` / `TRUST_PROXY_HOPS` | Cloud Run | Yes | Behind Vercel `api/[...path].js`: `hops` and `2` |
| `ALLOWED_CORS_ORIGINS` | Cloud Run | Yes | Exact canonical `https://...` portal origin (no wildcards) |
| `AUTH_SCRYPT_N` / `R` / `P` / `KEYLEN` | Cloud Run | Optional | Defaults `16384` / `8` / `1` / `64` (enforced safe minimums) |
| `PORTAL_BACKEND_URL` | Vercel Project Env | Yes | Exact deployed `https://...` URL of Cloud Run or Functions v2 (`api/[...path].js` target) |

### Cloud Run Deployment Instructions (Staging)
```bash
# 1. Create secrets (do not commit values)
gcloud secrets create portal-hmac-secret --replication-policy="automatic"
gcloud secrets create portal-proxy-secret --replication-policy="automatic"

# 2. Deploy Cloud Run service from repository root using backend/Dockerfile
gcloud run deploy gvc-cs-portal-backend \
  --source . \
  --dockerfile backend/Dockerfile \
  --region asia-southeast1 \
  --service-account portal-backend-sa@<STAGING_PROJECT>.iam.gserviceaccount.com \
  --allow-unauthenticated \
  --set-env-vars "FIREBASE_PROJECT_ID=<STAGING_PROJECT>,FIREBASE_DATABASE_URL=<STAGING_RTDB_URL>,TRUST_PROXY_MODE=hops,TRUST_PROXY_HOPS=2,ALLOWED_CORS_ORIGINS=https://<STAGING_VERCEL_HOST>" \
  --set-secrets "AUTH_RATE_LIMIT_HMAC_SECRET=portal-hmac-secret:latest,PORTAL_PROXY_SHARED_SECRET=portal-proxy-secret:latest"
```
*(Alternative Cloud Functions v2: deploy `exports.portalApi` from `functions/` via `firebase deploy --only functions:portalApi --project <STAGING_PROJECT>` setting the same Secret Manager/env configuration, noting `api/[...path].js` expects origin-root `/api/*` routing or matching function base rewrite.)*

### Least-Privilege IAM Permission Matrix
- Runtime Service Account (`portal-backend-sa`):
  - `roles/iam.serviceAccountTokenCreator` **scoped strictly to itself** (for IAM `signJwt` Custom Token minting without exported JSON key files)
  - `roles/firebasedatabase.admin` (or RTDB custom role granting server read/write for `serverPrivate`, `authUsers`, `cs_department_forum_queries_global`, `cs_department_forum_audit`)
  - `roles/secretmanager.secretAccessor` scoped strictly to `portal-hmac-secret` and `portal-proxy-secret`

### Staging Smoke-Test & Rollback Procedure
- **Smoke Test:**
  1. `GET https://<CLOUD_RUN_URL>/healthz` -> `200 {"ok":true,"mode":"cloud"}`.
  2. Direct `POST https://<CLOUD_RUN_URL>/api/auth/login` without `X-Portal-Proxy-Secret` -> `403`.
  3. `GET https://<STAGING_VERCEL_HOST>/api/health` -> `200 {"ok":true,"mode":"cloud"}`.
  4. Sign in via `<STAGING_VERCEL_HOST>/login.html` with synthetic account -> verify `200 /api/auth/login` -> `signInWithCustomToken` -> `authUsers/<uid>` load -> `POST /api/forum/queries` (`201`) & `serverPrivate` client denial (`401`).
- **Rollback:** Revert Vercel deployment / `PORTAL_BACKEND_URL`, and keep Firebase Console `Email/Password` provider enabled during staging cutover until verified; never disable `Email/Password` until production `serverPrivate/authAccounts` provisioning is 100% verified.

---

## 5. Authentication Provisioning & Forum Migration Readiness (`HIGH-02` / `HIGH-03`)

### Provisioning Readiness (`scripts/provision-broker-accounts.cjs`)
- **Capability:** `provisionFromStudentDb` dry-run/apply provisions salted `scrypt` verifiers into `serverPrivate/authAccounts/<hmac>` from existing `authUsers/<uid>` mappings; `resetAccountCredentials` resets credentials and clears `loginAccounts/<hmac>` lockouts without leaking credentials.
- **Status:** **FIXED AND TESTED LOCALLY** (offline tests + live emulator CLI dry-run & apply). Production cutover provisioning plan remains **OWNER ACTION REQUIRED / PREPARED — STAGING VERIFICATION REQUIRED**.

### Forum Migration & Rollback Runbook (`scripts/scrub-forum-regno.cjs`)
- **Capability Verified:**
  1. Complete paginated backup (`createForumBackup`, `--backup-out`) via `?shallow=true` batches (`--page-size`).
  2. Idempotent dry-run (`queriesWithRegNo`, `answersWithRegNo`).
  3. Concurrent-safe `rtdbCasTransaction` (`ETag`/`If-Match`) scrub copying attribution to admin-only `cs_department_forum_audit` and deleting only `regNo` publicly.
  4. Automated post-migration check (`--verify`: confirms `remainingPublicRegNoQueries: 0`, `remainingPublicRegNoAnswers: 0`).
  5. Conflict-aware rollback (`--rollback --backup-in`) detecting `deleted_since_backup`, `regno_mismatch`, and `content_modified_since_backup` and skipping all post-backup records (`skippedPostBackup`).
- **Status:** **FIXED AND TESTED LOCALLY** (`tests/security-backend.test.cjs` + live emulator CLI verification). Production execution remains **OWNER ACTION REQUIRED (PENDING DEPLOYMENT OF `database.rules.json` + BACKEND)**.

---

## 6. CSP and HTTPS Staging Plan (`HIGH-04`)

### Status: **PREPARED — STAGING VERIFICATION REQUIRED**
`vercel.json` retains exact `script-src` and `frame-src` (`https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`, zero wildcards/unsafe directives). `security.js` includes `securitypolicyviolation` tracking and `restGet()` authenticated RTDB REST fallback (`4000ms` bounded race in `readTrustedMapping()`).

### Required HTTPS Staging Infrastructure & Procedure
- **Infrastructure Needed:** Staging Vercel URL + dedicated Staging Firebase RTDB (`*.firebasedatabase.app` over HTTPS) + deployed staging backend + synthetic accounts.
- **Exact Staging Verification Steps:**
  1. Open staging `login.html`, inspect Network & Console -> confirm `POST /api/auth/login` (`200`), `signInWithCustomToken`, `wss://*.firebasedatabase.app/.ws`, `dashboard.html` reads/writes, and `0` CSP violations.
  2. Block WebSocket connections (`wss://*` blocked in DevTools Network Request Blocking / firewall), reload `login.html` / `dashboard.html` / `my-card.html?manage=1`:
     - Capture exact `/.lp` request hostnames: confirm whether RTDB redirects to shard subdomains (`s-*.firebasedatabase.app`).
     - Verify whether `security.js` `securitypolicyviolation` + REST `fetch` fallback (`connect-src`) prevents `auth-pending` deadlock.
     - Refresh session & simulate offline -> online task transaction recovery.
  3. **Rule:** If staging RTDB redirects `/.lp` scripts/frames to regional shards (`s-*.firebasedatabase.app`), keep `vercel.json` non-wildcard and replace RTDB SDK listeners on affected pages with authenticated REST polling/API endpoints rather than opening wildcard `script-src`.

---

## 7. Exact Test Results (Phase 6.3.11A.3)

### Executed and Passed Locally
| Check | Command / Scope | Result |
|---|---|---|
| **Offline Regression Suite** | `node --test tests/*.test.cjs` (all 9 suites, including new `api/[...path].js`, `PORTAL_PROXY_SHARED_SECRET`, `provision-broker-accounts.cjs`, and paginated/conflict-aware `scrub-forum-regno.cjs` tests) | **PASS — 83/83 passed** (`0` failed, `0` skipped, `979.26 ms`) |
| **Syntax Checks** | `node --check` on all `.js`/`.cjs` workspace files | **PASS** (zero syntax errors) |
| **JSON Validation** | Parse check on all `.json` files + `.firebaserc` | **PASS** (all valid JSON) |
| **Git Diff Check** | `git diff --check` | **PASS** (exit `0`, LF/CRLF notices only) |
| **Live Emulator Integration** | `node tests/auth-emulator.integration.cjs` against `demo-cs-dept-local` (`127.0.0.1:9099` / `9000`) | **PASS** (`PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.`) |
| **Live Provisioning CLI** | `scripts/provision-broker-accounts.cjs` dry-run & `--apply --clear-lockout` on emulator | **PASS** (`eligible: 1, provisioned: 1`) |
| **Live Paginated Forum Scrub/Verify/Rollback CLI** | `scripts/scrub-forum-regno.cjs` (`--page-size=2`, `--backup-out`, `--apply`, `--verify`, post-backup edit/delete/create, `--rollback --backup-in`) | **PASS** (`clean: true`, `restoredQueries: 1`, `skippedPostBackup: 1`, `conflictCount: 2` detected safely, `CLEANUP_ROOT: null`) |

### External / Not Run in Phase 6.3.11A.3
- **Live HTTPS Staging & Production Tests:** **PREPARED — STAGING VERIFICATION REQUIRED** / **OWNER ACTION REQUIRED** (cannot execute without deploying staging Cloud Run + Vercel + HTTPS RTDB).

---

## 8. External Actions Requiring the Owner

1. **Confirm Canonical Domain (`csdept2026.vercel.app` vs `computer-science-main.vercel.app`):** Decide which exact hostname serves Production, approve any `PRODUCTION_HOSTS` update if switching from `computer-science-main.vercel.app` to `csdept2026.vercel.app`, and align `sitemap.xml`/`robots.txt`/`README.md`.
2. **Review & Push Phase 6.3.11A.3 Changes:** Commit/merge reviewed changes (including `api/[...path].js` so `/api/auth/login` no longer returns `404`).
3. **Provision Secrets & Deploy Staging Backend:** Create Secret Manager secrets (`AUTH_RATE_LIMIT_HMAC_SECRET`, `PORTAL_PROXY_SHARED_SECRET`), deploy Cloud Run (`backend/Dockerfile`), set `PORTAL_BACKEND_URL` & `PORTAL_PROXY_SHARED_SECRET` on Vercel, and execute the staging smoke test + HTTPS WebSocket-blocked CSP check.
4. **Provision Production Accounts & Activate Rules:** Run approved `serverPrivate/authAccounts` provisioning, backup + run `scrub-forum-regno.cjs`, publish `database.rules.json`, verify custom-token login live, and **then** disable public Email/Password provider in Firebase Console `cs-database-42dd0`.

---

## 9. Remaining Blockers & Recommended Next Phase

- **Production Readiness Verdict:** **NOT READY FOR PRODUCTION DEPLOYMENT (BLOCKED)** — Local codebase blockers are **FIXED AND TESTED LOCALLY**; production remains blocked on Owner domain decision (`csdept2026.vercel.app` vs `computer-science-main.vercel.app`), staging deployment (`api/[...path].js` + `PORTAL_BACKEND_URL` Cloud Run), HTTPS `.lp` shard verification, account provisioning, rules publish, and disabling Email/Password direct sign-in.
- **Recommended Next Step:** Owner deploys Phase 6.3.11A.3 to an **isolated HTTPS staging** environment using the runbook above to resolve `api/auth/login 404` and confirm `.lp` shard behavior, then proceed to **Phase 6.3.11B Independent Production Release Readiness Audit**.
