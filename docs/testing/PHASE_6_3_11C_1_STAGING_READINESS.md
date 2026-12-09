# Phase 6.3.11C.1 — Hosted Staging Security & Readiness Audit

**Date:** 2026-12-09  
**Branch:** `security/phase-6-3-11-remediation`  
**Assessment Scope:** Full review of `api/[...path].js`, `login.js`, `security.js`, `scripts/prepare-staging-client.cjs`, `backend/*`, `vercel.json`, `database.rules.json`, `firebase.json`, `.firebaserc`, and staging documentation.

---

## 1. Security Control Verification

| Control Area | Verification Result | Technical Basis |
|---|---|---|
| **WIF Trust & STS / IAM Credentials** | **PASS (Proxy + Docs); BLOCKED (Live GCP)** | `api/[...path].js` enforces `WIF_PROVIDER_RE`, `SERVICE_ACCOUNT_EMAIL_RE`, 3-part OIDC JWT regex (`<= 8192` chars), `sts.googleapis.com/v1/token` exchange, and `iamcredentials.googleapis.com/...:generateIdToken` with `audience: backendOrigin`. `PHASE_6_3_11B_STAGING_SETUP.md` mandates Vercel OIDC `issuer_uri`, `allowed_audiences`, project/environment `attribute_condition`, and `principalSet://.../attribute.project_id/<staging-vercel-project-id>`. |
| **Least-Privilege Service Account Permissions** | **PASS (Docs); BLOCKED (Live GCP)** | Dedicated Vercel Invoker SA holds `roles/run.invoker` only on `portal-auth-broker-staging` + `roles/iam.workloadIdentityUser` & `roles/iam.serviceAccountOpenIdTokenCreator` (narrower than `TokenCreator`; omits `signJwt`/`signBlob`). Cloud Run runtime SA is isolated to `<staging-firebase-project-id>`. |
| **Cloud Run Audience, Expiry & Caching** | **PASS** | `validateAndParseIdTokenExpiry()` rejects malformed, expired (`<= now + 5s`), or wrong-`aud` (`!== backendOrigin`) tokens. `ID_TOKEN_CACHE` keys include mode + `backendOrigin` + provider/SA, evict `60s` prior to `exp`, and `INFLIGHT_TOKEN_PROMISES` prevents cold-start stampedes. |
| **Header & Route Isolation** | **PASS** | Cloud Run OIDC ID token goes only in `X-Serverless-Authorization`. Client `Authorization` (Firebase ID token) forwards **only** on `FORUM_AUTH_ROUTES` (`/api/forum/queries`, `/api/forum/answers`), stripped from `/api/health` and `/api/auth/login`. Upstream non-JSON HTML (`401`/`403`/`502`) is sanitized to JSON. |
| **Proxy Trust & Rate Limiting (`backend/*`)** | **PASS** | `api/[...path].js` passes a single client IP in `X-Forwarded-For`; Cloud Run LB appends Vercel egress IP (`2` rightmost hops). `TRUST_PROXY_MODE=hops` + `TRUST_PROXY_HOPS=2` in `resolveClientIp()` extracts the real client IP while preventing arbitrary client spoofing. `handleLogin` runs CAS HMAC-keyed limits pre-`scrypt` and enforces `disabled` status identically in login & forum calls. |
| **Client & Database Rule Separation** | **PASS** | `database.rules.json` keeps `serverPrivate` locked (`false`/`false`), `cs_department_forum_audit` admin-read-only, direct student forum writes disabled, and `publicStudentInsights` visibility unchanged. `security.js` production config (`csdept2026.vercel.app`, `cs-database-42dd0`) is unmodified; `prepare-staging-client.cjs` rejects production hosts/project, pins exact staging RTDB origin in `vercel.json` CSP (`script-src` & `frame-src`), and keeps `api/[...path].js` in `dist-staging/`. |
| **PWA & Secret Hygiene** | **PASS** | `manifest.json`, icons, `sw.js` caching, offline fallback, and user-approved updates are untouched. Zero secrets exist in repository files; all staging secrets live in Secret Manager / encrypted Vercel env vars. |

---

## 2. Deployment Packaging Catch Identified During Audit (`backend/Dockerfile`)

- **Finding (`STAGING-CFG-01`, Low Operational Blocker if using `--source ./backend`):**
  - [backend/Dockerfile](file:///c:/Data/computer-science-main/backend/Dockerfile#L3) declares `COPY --chown=node:node backend/ ./backend/`, which requires Docker build context at the **repository root** (`.`), NOT `./backend`.
  - Running `gcloud run deploy --source ./backend` would pass `./backend` as the Docker build context and fail on `COPY backend/ ./backend/`. Likewise, running `gcloud run deploy --source .` looks for a root `Dockerfile` rather than `backend/Dockerfile`.
  - **Resolution (Zero Code Changes Needed):** Build/push the image explicitly using `docker build -f backend/Dockerfile` from repository root (`.`) to Artifact Registry (`gcloud builds submit` with an inline tag or local Docker build) and deploy via `gcloud run deploy --image ...`, as detailed in [PHASE_6_3_11C_1_OWNER_CHECKLIST.md](file:///c:/Data/computer-science-main/docs/testing/PHASE_6_3_11C_1_OWNER_CHECKLIST.md).

---

## 3. Local Verification Baseline

As established in [PHASE_6_3_11B_5_TEST_REPORT.md](file:///c:/Data/computer-science-main/docs/testing/PHASE_6_3_11B_5_TEST_REPORT.md) (executed after all code and test edits, with `git diff --check` re-verified cleanly after adding Phase 6.3.11C.1 reports):
- Offline Unit & Security Suite (`node --test tests/*.test.cjs`): `90/90` PASS
- JS/CJS Syntax (`42/42`) & JSON Validation (`7/7`): PASS
- Staging Packager (`prepareStagingClient()`): PASS
- Firebase Emulator Integration (`node tests/auth-emulator.integration.cjs` against `demo-cs-dept-local`): PASS
- Desktop & Mobile Chrome CDP E2E (`chrome-e2e-6-3-11b.cjs`): PASS (`0` prod hits, `0` CSP violations, `0` console errors)
- Hosted WIF + `--no-allow-unauthenticated` Cloud Run + hosted RTDB `/.lp` CSP: **BLOCKED / PENDING HOSTED STAGING**

---

## 4. Final GO / NO-GO Recommendations

1. **Manual Git Checkpoint (`security/phase-6-3-11-remediation`):** **GO**  
   - Working tree is clean of secrets, emulator data, and `main` drift. Keep `main` untouched and treat this branch push purely as a source checkpoint (note: if Vercel Git integration builds branch previews automatically, remember preview hostnames remain intentionally blocked by `security.js` — hosted staging must deploy from the separate staging Vercel project + `dist-staging/`).
2. **Isolated Hosted Staging Preparation (Using Dedicated Staging Firebase + Cloud Run + Vercel):** **GO (WITH OWNER INFRASTRUCTURE EXECUTION)**  
   - Follow [PHASE_6_3_11C_1_OWNER_CHECKLIST.md](file:///c:/Data/computer-science-main/docs/testing/PHASE_6_3_11C_1_OWNER_CHECKLIST.md) step by step using the repository-root Docker build (`-f backend/Dockerfile`), private Cloud Run (`--no-allow-unauthenticated`), WIF (`roles/iam.serviceAccountOpenIdTokenCreator` + `roles/run.invoker`), and `dist-staging/` as Vercel Project Root.
3. **Production Deployment (`csdept2026.vercel.app` / `cs-database-42dd0`):** **NO-GO (HOLD)**  
   - Production remains explicitly blocked until hosted staging validates `/api/health`, WIF + Cloud Run IAM invocation, synthetic student/teacher/admin logins, forum writes, and TLS `/.lp` RTDB fallback CSP end-to-end.
