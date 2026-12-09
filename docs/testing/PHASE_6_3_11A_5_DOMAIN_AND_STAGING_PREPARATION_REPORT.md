# Phase 6.3.11A.5 — Canonical Domain Alignment and Staging Authentication Preparation Report

**Date:** 2026-12-09  
**Branch:** `security/phase-6-3-11-remediation` (`HEAD` checkpoint `418b1528ebee488c5d3141743efd9bfb6e9e7535`)  
**Safety Compliance:** Zero production Firebase access or configuration changes, zero production account creation or migration, zero production rules/Cloud Run/Functions/Vercel/Secret Manager/Email-Password changes, zero commits/pushes/merges/deployments, preserved PWA identity/service worker, preserved student name/SGPA/public insights visibility, and preserved non-wildcard CSP/database rules.

---

## 1. Confirmed Canonical Domain

- **Official Portal Origin (Confirmed by Owner):** `https://csdept2026.vercel.app` (`csdept2026.vercel.app`)

---

## 2. Files Changed in Phase 6.3.11A.5

- **Modified:**
  - `security.js` — Updated `PRODUCTION_HOSTS` to `Set(['csdept2026.vercel.app'])` (HTTPS port `443` required; `gvc-cs.vercel.app`, `computer-science-main.vercel.app`, and preview domains fail closed).
  - `backend/config.cjs` — Updated `CANONICAL_PRODUCTION_ORIGIN` default to `'https://csdept2026.vercel.app'`.
  - `api/[...path].js` — Rejected loopback `PORTAL_BACKEND_URL` targets (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`) and prioritized Vercel-verified `x-vercel-forwarded-for` / `x-real-ip` over client-supplied `x-forwarded-for` prefixes.
  - `sitemap.xml` — Updated all 8 `<loc>` entries to `https://csdept2026.vercel.app/...`.
  - `robots.txt` — Updated `Sitemap:` directive to `https://csdept2026.vercel.app/sitemap.xml`.
  - `README.md` — Updated documented live website references to `https://csdept2026.vercel.app`.
  - `tests/auth-login.test.cjs`, `tests/firebase-safety.test.cjs`, `tests/security-backend.test.cjs`, `tests/security-remediation.test.cjs` — Updated canonical host allowlist, cloud CORS origin, proxy IP/loopback/error-sanitization checks, and SEO metadata assertions.
- **Created:**
  - `docs/testing/PHASE_6_3_11A_5_DOMAIN_AND_STAGING_PREPARATION_REPORT.md` — This report.

*(Uncommitted pre-existing Phase 6.3.11A.2 / A.3 / A.4 reports in `docs/testing/` were preserved untouched.)*

---

## 3. Hostname Behavior Before and After

| Hostname | Before Phase 6.3.11A.5 | After Phase 6.3.11A.5 |
|---|---|---|
| `https://csdept2026.vercel.app` (port 443) | Blocked (`Firebase is disabled on this host`) in `security.js`; rejected in default backend CORS | **Allowed** as exact canonical production origin; relative `/api/*` resolves to `https://csdept2026.vercel.app/api/*` |
| `http://csdept2026.vercel.app` / non-443 port | Blocked (`Firebase is disabled on this host`) | **Blocked** (`Firebase requires HTTPS on production hosts` / standard port 443) |
| `https://computer-science-main.vercel.app` | Allowed as sole canonical origin in `security.js` & `backend/config.cjs` | **Blocked fail-closed** in `security.js` and excluded from default backend CORS |
| `https://gvc-cs.vercel.app` | Blocked (`PENDING_PRODUCTION_HOST`) | **Remains blocked** (`PENDING_PRODUCTION_HOST`) |
| `https://*.vercel.app` (Vercel Previews) | Blocked fail-closed | **Remains blocked fail-closed** (wildcard prohibited) |
| `http://127.0.0.1` / `localhost` (`?firebaseEnv=emulator`) | Connects strictly to `demo-cs-dept-local` emulators | **Unchanged** (loopback emulator mode only; fails closed without `?firebaseEnv=emulator`) |

---

## 4. Recommended Redirect Strategy for `computer-science-main.vercel.app`

- Do **not** add `computer-science-main.vercel.app` back into `PRODUCTION_HOSTS` and do **not** configure an external redirect automatically without explicit owner action.
- **Recommended Strategy (Owner Vercel Action):** Once `csdept2026.vercel.app` is live and verified on Production, configure a **domain-level HTTP `308` permanent redirect** in the Vercel dashboard (`Settings → Domains`) sending `computer-science-main.vercel.app` -> `https://csdept2026.vercel.app` (preserving paths). Because browser redirects execute before `security.js` runs, users landing on the legacy alias automatically transition to the canonical origin `https://csdept2026.vercel.app` (clean single-origin PWA/cookies/CSP/CORS behavior without keeping two active Firebase login origins).

---

## 5. Vercel API Routing Review (`api/[...path].js` & `vercel.json`)

- **Allowlisted Routes & Methods:**
  - `GET /api/health`
  - `POST /api/auth/login`
  - `POST /api/forum/queries`
  - `POST /api/forum/answers`
  - Unknown `/api/*` routes return `404`; disallowed HTTP methods return `405`.
- **Target Validation (`PORTAL_BACKEND_URL`):** Requires non-empty `https://...` URL without embedded credentials or loopback hostnames (`127.0.0.1`, `localhost`, `::1`, `0.0.0.0`). Missing or invalid configuration returns **`503`** cleanly without exposing secrets or stack traces.
- **Header & Proxy Secret Handling:** Forwards `Authorization`, `Content-Type`, `Origin`, edge-verified `X-Forwarded-For` (preferring `x-vercel-forwarded-for`, then `x-real-ip`, then rightmost `x-forwarded-for`), and attaches `X-Portal-Proxy-Secret` when `PORTAL_PROXY_SHARED_SECRET` is configured. Sets `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` in both `api/[...path].js` and `vercel.json` (`/api/(.*)`).
- **Security Headers & CSP (`vercel.json`):** Preserved intact (`script-src` & `frame-src` pinned strictly to `'self' https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app` plus `'https://www.gstatic.com'` for scripts, zero wildcards).

---

## 6. Isolated Staging Architecture

- Never reuse production `cs-database-42dd0` or `https://csdept2026.vercel.app` for staging tests.
- Deploy a completely isolated **Staging Stack**:
  1. **Dedicated Staging Firebase Project:** e.g., `gvc-cs-dept-staging` (distinct Firebase Web App, Auth, and Realtime Database).
  2. **Dedicated Staging Cloud Run Service:** running `backend/Dockerfile` (`gvc-cs-portal-backend-staging`) wired strictly to the staging RTDB & staging secrets.
  3. **Dedicated Staging Vercel Project (or Preview Build with Isolated Staging Client Config):** Because production `security.js` intentionally rejects any remote host outside `csdept2026.vercel.app` (to keep `cs-database-42dd0` isolated from preview domains), **do not add staging domains to production `PRODUCTION_HOSTS`**. Instead, maintain a staging-only client configuration override in the staging build pipeline (e.g., substituting `productionFirebaseConfig` and `PRODUCTION_HOSTS` for the exact staging Firebase config and exact staging Vercel domain during staging build—keeping `gvc-cs.vercel.app` and wildcard `*.vercel.app` forbidden).

---

## 7. Staging Environment Variable Inventory

| Variable | Location | Staging Value / Constraint |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Cloud Run (Staging) | `<STAGING_FIREBASE_PROJECT_ID>` (never `cs-database-42dd0`) |
| `FIREBASE_DATABASE_URL` | Cloud Run (Staging) | `https://<STAGING_RTDB_URL>` |
| `AUTH_RATE_LIMIT_HMAC_SECRET` | Cloud Run Secret Manager | 32+ char CSPRNG secret dedicated strictly to staging |
| `PORTAL_PROXY_SHARED_SECRET` | Cloud Run Secret Manager + Vercel Staging Env | 32+ char CSPRNG secret shared between Vercel staging proxy and Cloud Run staging |
| `PORTAL_BACKEND_URL` | Vercel Staging Env | `https://<STAGING_CLOUD_RUN_URL>` (never committed or invented) |
| `TRUST_PROXY_MODE` | Cloud Run (Staging) | `hops` |
| `TRUST_PROXY_HOPS` | Cloud Run (Staging) | `2` (client -> Vercel edge -> Cloud Run GFE) |
| `ALLOWED_CORS_ORIGINS` | Cloud Run (Staging) | `https://<EXACT_STAGING_VERCEL_HOST>` |
| `PORTAL_SERVICE_ACCOUNT` | Cloud Run Runtime Identity | Dedicated `portal-backend-staging-sa@<STAGING_PROJECT>.iam.gserviceaccount.com` |

---

## 8. Secret Manager & IAM Requirements

- Store `AUTH_RATE_LIMIT_HMAC_SECRET` and `PORTAL_PROXY_SHARED_SECRET` in Google Secret Manager (staging secrets separate from future production secrets). Never embed secrets in `vercel.json`, `security.js`, Docker images, or git history.
- Minimum IAM roles on `portal-backend-staging-sa`:
  - `roles/iam.serviceAccountTokenCreator` scoped strictly to itself (for `iamcredentials.googleapis.com` `signJwt` Custom Token minting without static JSON keys)
  - `roles/firebasedatabase.admin` on the staging Firebase project (accessing `serverPrivate`, `authUsers`, `cs_department_forum_queries_global`, `cs_department_forum_audit`)
  - `roles/secretmanager.secretAccessor` scoped strictly to the two staging secrets

---

## 9. Staging Firebase Configuration Checklist

*Executed manually by owner on the dedicated staging Firebase project — **distinguish clearly from local Firebase Emulator checks**:*

1. [ ] Create isolated staging Firebase project + Realtime Database instance (`asia-southeast1`).
2. [ ] In Firebase Authentication → **Sign-in method**: enable Email/Password initially only if provisioning synthetic staging accounts, **or** create synthetic UIDs via Admin SDK and leave Email/Password disabled (custom tokens via `signInWithCustomToken` do not depend on the Email/Password toggle; keeping Email/Password disabled prevents direct Identity Toolkit password bypass!).
3. [ ] In Firebase Authentication → **Authorized domains**: add **only** `<EXACT_STAGING_VERCEL_HOST>` (no wildcards).
4. [ ] Deploy `database.rules.json` to staging RTDB: `firebase deploy --only database --project <STAGING_PROJECT>`.
5. [ ] Update staging CSP `script-src` / `frame-src` (in staging Vercel config only) to match the exact `<STAGING_RTDB_URL>` origin so WebSocket fallback testing accurately probes staging RTDB.

---

## 10. Synthetic Account Provisioning Plan (Staging Only)

1. Generate **synthetic-only** student (`GVAZSCS998`), teacher (`GVAZSCS995`), and admin (`GVAZSCS997`, `ADMIN`) accounts in the staging Firebase Auth project with **unguessable 48-byte CSPRNG Auth passwords** (never matching any user-entered test password).
2. Seed `authUsers/<uid>` (`{ regNo, name, role, testFixture: true }`) and synthetic `globalStudentDB/<regNo>` records in staging RTDB.
3. Run salted `crypto.scrypt` provisioning (`provisionCredentialVerifier`) writing synthetic password hashes strictly into `serverPrivate/authAccounts/<hmac>`.
4. Verify client reads/writes to `serverPrivate` fail (`401 Permission denied`) using both student and admin client ID tokens.

---

## 11. Staging Test Matrix (Hosted Staging — Pending Execution)

*(Note: All 18 scenarios have **ALREADY passed locally** against `demo-cs-dept-local` emulators & Chrome CDP in Phases 6.3.11A / 6.3.11A.1; hosted HTTPS staging execution awaits deployment.)*

| # | Scenario | Expected Hosted Staging Outcome | Status |
|---|---|---|---|
| 1 | Student broker login (`POST /api/auth/login`) | `200 { customToken }`, student routes to `index.html` | **PENDING STAGING** |
| 2 | Admin broker login (`POST /api/auth/login`) | `200 { customToken }`, admin routes to `dashboard.html` | **PENDING STAGING** |
| 3 | Wrong password | `401` (`auth/invalid-login-credentials`), generic UI error | **PENDING STAGING** |
| 4 | Unknown account | Identical `401` body & UI error (anti-enumeration) | **PENDING STAGING** |
| 5 | Rate limiting (5 failures) | `429` + `Retry-After` header + UI lockout notice | **PENDING STAGING** |
| 6 | Concurrent login burst (`Promise.all`) | Atomic pre-`scrypt` slot cap blocks >5 guesses with `429` | **PENDING STAGING** |
| 7 | Custom Token sign-in | `accounts:signInWithCustomToken` returns `200` | **PENDING STAGING** |
| 8 | Trusted `authUsers/<uid>` mapping | Unmapped or mismatched UID triggers `signOut()` + error | **PENDING STAGING** |
| 9 | Refresh persistence | Reload on `dashboard.html` / `forum.html` keeps session | **PENDING STAGING** |
| 10 | Logout | Signs out Firebase Auth cleanly & redirects to `login.html` | **PENDING STAGING** |
| 11 | Protected route unauthenticated redirect | Redirects to `login.html?reason=login-required` | **PENDING STAGING** |
| 12 | Student vs Admin RBAC | Student denied `globalStudentDB` root & `cs_department_forum_audit`; Admin allowed | **PENDING STAGING** |
| 13 | Forum question submission | `POST /api/forum/queries` (`201`), sanitized public record without `regNo` | **PENDING STAGING** |
| 14 | Forum answer submission | `POST /api/forum/answers` (`201`), parent validated, no public `regNo` | **PENDING STAGING** |
| 15 | Admin forum moderation | Admin Delete removes post/answer cleanly; student direct write returns `401` | **PENDING STAGING** |
| 16 | Direct Identity Toolkit bypass attempt | Calling `accounts:signInWithPassword` directly fails (`400` / `OPERATION_NOT_ALLOWED`) | **PENDING STAGING** |
| 17 | Backend unavailable (`PORTAL_BACKEND_URL` unset/down) | Proxy returns safe `503` / `502` without secrets/stacks | **PENDING STAGING** |
| 18 | Network interruption, WebSocket block & `.lp`/REST recovery | Offline queued tx recovers on reconnect; observe `.lp` shards & `securitypolicyviolation` REST fallback | **PENDING STAGING** |

---

## 12. Rollback Plan

- **Domain/Client Rollback:** Revert `security.js` / `sitemap.xml` / `robots.txt` / `README.md` / `api/[...path].js` git commit and redeploy previous Vercel deployment from Vercel dashboard Deployments history.
- **API Proxy / Backend Rollback:** Unset or roll back `PORTAL_BACKEND_URL` / Cloud Run revision cleanly via `gcloud run services update-traffic --to-revisions=<PREV>=100`.
- **Database Rules Rollback:** Keep `serverPrivate` closed; if temporary rollback is ever required, deploy previous `database.rules.json` snapshot via `firebase deploy --only database`.

---

## 13. Production Actions Deliberately Not Performed

- No production `cs-database-42dd0` reads, writes, Auth migrations, rules uploads, or Email/Password provider toggles.
- No Cloud Run, Cloud Functions v2, or Vercel deployments executed.
- No production Secret Manager entries created.
- No external `computer-science-main.vercel.app` redirects configured.
- No commits, pushes, merges, or modifications to `main`.

---

## 14. Verification Results Actually Executed in Phase 6.3.11A.5

| Verification Suite | Scope | Executed Result |
|---|---|---|
| **Offline Regression Suite** (`node --test tests/*.test.cjs`) | All 9 suites (including updated `auth-login`, `firebase-safety`, `security-backend`, and new canonical SEO checks) | **PASS — 84 passed, 0 failed, 0 skipped** (`956.04 ms`) |
| **JS/CJS Syntax Validation** (`node --check`) | All 40 `.js` / `.cjs` workspace files | **PASS — 40/40 valid** |
| **JSON Validation** (`ConvertFrom-Json`) | All 7 `.json` files + `.firebaserc` | **PASS — 8/8 valid JSON** |
| **XML Validation** (`[xml]` parse on `sitemap.xml`) | Canonical `<loc>` structure (`8` URLs) | **PASS — valid XML (`8/8` URLs using `https://csdept2026.vercel.app`)** |
| **Diff Check** (`git diff --check`) | Working tree | **PASS — exit code `0`** (LF/CRLF notices only) |
| **Live Firebase Emulator Integration** (`node tests/auth-emulator.integration.cjs`) | `demo-cs-dept-local` (`127.0.0.1:9099` + `127.0.0.1:9000`) | **PASS** (`PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.`) |
| **Hosted HTTPS Staging Execution** | Real hosted staging Cloud Run + Vercel + Firebase | **NOT EXECUTED** (requires owner staging provisioning & deployment) |

---

## 15. Remaining Owner Decisions & Actions

1. Review and manually commit/push these Phase 6.3.11A.5 domain alignment & report changes to `security/phase-6-3-11-remediation`.
2. Decide exact Vercel domain migration timing (`csdept2026.vercel.app` set as Production + optional `308` redirect from `computer-science-main.vercel.app`).
3. Provision the isolated staging Firebase project, Secret Manager secrets, Cloud Run staging service, and Vercel staging `PORTAL_BACKEND_URL` / `PORTAL_PROXY_SHARED_SECRET`, then execute the Section 11 staging matrix.
4. Keep production Firebase `cs-database-42dd0` untouched until staging verification and Phase 6.3.11B Release Readiness Audit pass.
