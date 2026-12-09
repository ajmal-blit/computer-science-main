# Phase 6.3.11B.5 — Cloud Run IAM Proxy Security Audit

**Audit Date:** 2026-12-09  
**Branch:** `security/phase-6-3-11-remediation` (uncommitted local working tree)  
**Scope:** Independent security and reliability audit of `api/[...path].js`, `login.js`, `scripts/prepare-staging-client.cjs`, `PHASE_6_3_11B_STAGING_SETUP.md`, `PHASE_6_3_11B_IMPLEMENTATION_REPORT.md`, and regression suites (`tests/security-backend.test.cjs`, `tests/auth-login.test.cjs`).

---

## 1. Executive Summary & Overall Classification

- **Critical Findings:** `0`
- **High Findings:** `0` remaining (1 unfixed external dependency: live GCP WIF + Cloud Run IAM end-to-end validation is **BLOCKED** pending hosted staging infrastructure)
- **Medium Findings Identified & Remediated During Audit:** `3` (`IAM-MED-01`, `IAM-MED-02`, `IAM-MED-03`) — all fixed and verified in unit tests during this phase
- **Low Findings Identified & Remediated During Audit:** `4` (`IAM-LOW-01`, `IAM-LOW-02`, `IAM-LOW-03`, `IAM-LOW-04`) — all fixed and verified during this phase
- **Verified Passing Controls (`PASS`):** `9` security controls verified against source code and automated tests

---

## 2. Detailed Audit Findings

| ID | Severity | Component / File | Finding & Root Cause | Status & Evidence |
|---|---|---|---|---|
| **IAM-MED-01** | **MEDIUM -> FIXED** | `api/[...path].js` (`handler`) | Initial IAM revision forwarded `req.headers.authorization` across all `ALLOWED_ROUTES`, including `GET /api/health` and `POST /api/auth/login`. While Cloud Run IAM uses `X-Serverless-Authorization`, forwarding caller `Authorization` headers to login/health violates least-exposure hygiene (Audit Objective 7). | **FIXED:** Restricted `Authorization` forwarding strictly to `FORUM_AUTH_ROUTES` (`POST /api/forum/queries`, `POST /api/forum/answers`) at `api/[...path].js` lines 422–424. Verified in `tests/security-backend.test.cjs`. |
| **IAM-MED-02** | **MEDIUM -> FIXED** | `api/[...path].js` (`fetchIdTokenViaServiceAccount`, `validateAndParseIdTokenExpiry`) | Initial SA JSON path trusted any `https://` `token_uri`, which could exfiltrate a signed JWT assertion to a tampered host if `PORTAL_CLOUD_RUN_INVOKER_SA_JSON` were misconfigured. Initial JWT helper also returned a fallback TTL instead of rejecting expired or wrong-`aud` ID tokens. | **FIXED:** Restricted `token_uri` hostname to `GOOGLE_OAUTH_TOKEN_HOSTS` (`oauth2.googleapis.com`, `www.googleapis.com`) and added `validateAndParseIdTokenExpiry()` enforcing 3-part JWT format, non-expired `exp` (> `now + 5s`), and exact `aud === backendOrigin` verification (`api/[...path].js` lines 16–58, 224–237). Verified in `tests/security-backend.test.cjs`. |
| **IAM-MED-03** | **MEDIUM -> FIXED** | `docs/testing/PHASE_6_3_11B_STAGING_SETUP.md` (Section 5.2 Option A) | Initial WIF setup guidance referenced `roles/iam.serviceAccountTokenCreator` without specifying Vercel OIDC `issuer_uri`, `allowed_audiences`, or `attribute_condition` project scoping on the WIF provider. Without provider attribute conditions and `principalSet://.../attribute.project_id/...`, unrelated Vercel projects in a shared pool could impersonate the invoker SA. | **FIXED:** Tightened setup docs to require exact Vercel OIDC `issuer_uri`, `allowed_audiences`, project/environment `attribute_condition`, `principalSet://.../attribute.project_id/<staging-vercel-project-id>`, and narrower `roles/iam.serviceAccountOpenIdTokenCreator` + `roles/iam.workloadIdentityUser`. **Hosted enforcement remains BLOCKED pending real GCP WIF setup.** |
| **IAM-LOW-01** | **LOW -> FIXED** | `api/[...path].js` (`runCoalescedTokenFetch`, `fetch`) | Concurrent cold-start requests could execute duplicate STS/IAM token exchanges in parallel, and outbound `fetch` calls lacked explicit `AbortSignal.timeout()` bounds. | **FIXED:** Added per-key `INFLIGHT_TOKEN_PROMISES` request coalescing (`runCoalescedTokenFetch`, lines 76–93) and `AbortSignal.timeout(8000)` on STS/IAM/OAuth fetches + `AbortSignal.timeout(15000)` on upstream Cloud Run requests. Verified via concurrent burst test (`stsCount=1`, `iamCount=1`). |
| **IAM-LOW-02** | **LOW -> FIXED** | `api/[...path].js` (`fetchIdTokenViaWif`) | `GCP_WIF_PROVIDER`, `GCP_SERVICE_ACCOUNT_EMAIL`, and Vercel OIDC token (`x-vercel-oidc-token` / `VERCEL_OIDC_TOKEN`) were not syntax-validated before hitting `sts.googleapis.com`. | **FIXED:** Added `WIF_PROVIDER_RE`, `SERVICE_ACCOUNT_EMAIL_RE`, and `JWT_TOKEN_RE` + length checks (`<= 8192`) failing closed with `503` before network egress (`api/[...path].js` lines 118–137). Verified in `tests/security-backend.test.cjs`. |
| **IAM-LOW-03** | **LOW -> FIXED** | `scripts/prepare-staging-client.cjs` | `validateStagingBuildConfig()` allowed ports/malformed host characters or `.csdept2026.vercel.app` subdomains, regex replacements in `patchSecurityForStaging()` did not explicitly assert pattern presence, and `copyDirRecursive()` did not universally filter `.env*` / `*.log` / `*.key` / `*.pem`. | **FIXED:** Enforced strict DNS hostname checks, subdomain rejection (`*.csdept2026.vercel.app`), explicit marker checks in `patchSecurityForStaging()` and `patchVercelForStaging()`, and `shouldSkipStagingEntry()` exclusion filter (`scripts/prepare-staging-client.cjs` lines 31–110). |
| **IAM-LOW-04** | **LOW -> FIXED** | `login.js` | `internal-error` and `proxy/untrusted-origin` codes returned by `CSAuth.signIn()` fell through to generic fallback text rather than the explicit temporary-service-unavailable branch. | **FIXED:** Added `'internal-error'` and `'proxy/untrusted-origin'` to `login.js` line 61. Verified in `tests/auth-login.test.cjs`. |

---

## 3. Audit Objective-by-Objective Verification Matrix

| Objective | Requirement | Verification Status | Code & Evidence Reference |
|---|---|---|---|
| **1** | WIF token exchange matches Google STS (`https://sts.googleapis.com/v1/token`) & IAM Credentials (`projects/-/serviceAccounts/<email>:generateIdToken`) | **PASS (Code + Mocked Unit Tests); BLOCKED (Live GCP)** | `api/[...path].js` lines 139–196 (`audience: //iam.googleapis.com/...`, `grantType: token-exchange`, `requestedTokenType: access_token`, `includeEmail: true`). Real GCP STS/IAM endpoints blocked without hosted staging infrastructure. |
| **2** | SA JSON RS256 JWT assertion signing, `aud`, `token_uri`, target_audience, and expiry handling | **PASS** | `api/[...path].js` lines 199–278; Google OAuth token hosts enforced (`oauth2.googleapis.com`, `www.googleapis.com`), `iat`/`exp = +3600s`, `aud = parsedTokenUri.href`, `target_audience = backendOrigin`. Tested with real 2048-bit RSA keypair in `tests/security-backend.test.cjs`. |
| **3** | Cloud Run audience matches deployed backend URL origin (`PORTAL_BACKEND_URL`) exactly | **PASS** | `backendOrigin = resolveTargetBackendUrl(...)` passes `parsed.origin` directly as `audience` (WIF) / `target_audience` (SA JSON) and verifies `payload.aud === expectedAudience` (`api/[...path].js` lines 53–55, 175, 250). |
| **4** | Intended Vercel OIDC identity restricted to GCP WIF provider & SA | **PASS (Docs); BLOCKED (Hosted IAM)** | `PHASE_6_3_11B_STAGING_SETUP.md` specifies team `issuer_uri`, `allowed_audiences`, project/environment `attribute_condition`, and `principalSet://.../attribute.project_id/...`. Actual GCP pool/provider policy cannot be verified offline. |
| **5** | Service account holds only `roles/run.invoker` + narrow token generation (`roles/iam.serviceAccountOpenIdTokenCreator`) | **PASS (Docs); BLOCKED (Hosted IAM)** | `PHASE_6_3_11B_STAGING_SETUP.md` Section 4 & Section 5.2 restrict runtime SA to `roles/run.invoker` on `portal-auth-broker-staging` only; zero Firebase/RTDB/Secret permissions. |
| **6** | Cloud Run ID token uses `X-Serverless-Authorization` without overwriting Firebase `Authorization` | **PASS** | `api/[...path].js` lines 422–425 sets `X-Serverless-Authorization: Bearer <cloudRunIdToken>` independently of `Authorization`. Tested with `tests/security-backend.test.cjs` lines 788–789. |
| **7** | Firebase ID tokens forwarded only to approved forum routes & never treated as Cloud Run invoker credentials | **PASS** | `FORUM_AUTH_ROUTES` restricts `Authorization` header forwarding solely to `/api/forum/queries` and `/api/forum/answers` (`api/[...path].js` lines 12–15, 422–424). Stripping verified on `/api/health` and `/api/auth/login`. |
| **8** | Missing creds, malformed OIDC, failed STS/IAM, expired tokens, concurrent requests, cold starts, 401/403/502, non-JSON upstream | **PASS** | All failure, malformed, concurrency, and upstream HTML sanitization scenarios tested in `tests/security-backend.test.cjs` lines 715–1001. |
| **9** | Cached tokens refresh safely `<60s` before expiry & cannot cross backend audiences | **PASS** | Cache key includes `backendOrigin` + `wifProvider`/`sa.client_email`; `getCachedIdToken()` evicts within `60_000ms` of `exp`. Tested across 30s TTL -> refresh and `service-a.run.app` -> `service-b.run.app` in `tests/security-backend.test.cjs`. |
| **10** | `dist-staging/` contains `api/[...path].js` + runtime assets, excludes sensitive dev files, cannot deploy as production root | **PASS** | Verified by unit test + direct CLI packager check: `hasApiProxy=true`, `hasVercelJson=true`, `hasBackend=false`, `hasRules=false`, `hasPkgJson=false`; `.env*`/`*.log`/`*.key`/`*.pem` skipped; production hosts rejected. |
| **11** | Staging configuration cannot enter checked-in production bundle | **PASS** | `prepareStagingClient()` writes exclusively to gitignored `dist-staging/` leaving root `security.js` (`csdept2026.vercel.app`, `cs-database-42dd0`) and root `vercel.json` untouched; `validateStagingBuildConfig` forbids `cs-database-42dd0`. |
| **12** | Login error handling covers every documented broker/proxy/IAM failure without lockout leaks | **PASS** | `login.js` handles `backend-unconfigured`, `backend-unavailable`, `backend-auth-unavailable`, `internal-error`, `proxy/untrusted-origin`, `auth/broker-error`, `auth/too-many-requests`, `auth/invalid-login-credentials`, `auth/user-mapping-missing`, `PERMISSION_DENIED`, and `auth/network-request-failed`. |

---

## 4. Hosted Blockers (Explicitly Outside Local Verification)

1. **Hosted GCP Workload Identity Federation & Private Cloud Run IAM Invocation (`BLOCKED`):** Requires real Vercel OIDC token issuance from Vercel Serverless Runtime, live GCP Workload Identity Pool/Provider policy enforcement, `roles/run.invoker` IAM check on Cloud Run `--no-allow-unauthenticated`, and TLS `https://` reachability between staging Vercel and Cloud Run.
