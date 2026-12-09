# Phase 6.3.11B.5 — Verification & Test Execution Report

**Date:** 2026-12-09  
**Branch:** `security/phase-6-3-11-remediation`  
**Execution Policy:** All checks below were executed after the final Phase 6.3.11B.5 edits to `api/[...path].js`, `login.js`, `scripts/prepare-staging-client.cjs`, `PHASE_6_3_11B_STAGING_SETUP.md`, `tests/security-backend.test.cjs`, and `tests/auth-login.test.cjs`.

---

## 1. Executed Test Suites Summary

| Verification Suite | Command / Runner | Outcome | Scope & Key Metrics |
|---|---|---|---|
| **Offline Unit & Security Suite** | `node --test tests/*.test.cjs` | **PASS (90/90)** | `90` passed, `0` failed, `0` skipped (`1719.5ms`). Includes new WIF/SA-JSON IAM, `X-Serverless-Authorization`, token coalescing, pre-expiry refresh, cross-audience cache isolation, non-JSON error sanitization, staging packager, and `login.js` outage tests. |
| **JavaScript / CommonJS Syntax Check** | `node --check` across workspace `.js`/`.cjs` | **PASS (42/42)** | All `42` `.js` and `.cjs` source/test/script files passed `node --check`. |
| **JSON Schema / Syntax Check** | `JSON.parse` across workspace `.json` | **PASS (7/7)** | All `7` `.json` files parsed validly (`vercel.json`, `database.rules.json`, `firebase.json`, `.firebaserc`, `manifest.json`, `package.json`, `functions/package.json`). |
| **Staging Packaging Verification** | Direct Node execution of `prepareStagingClient()` to temp dir | **PASS** | Confirmed `api/[...path].js`, `vercel.json` (zero `rewrites`), and staging `security.js` present; `backend/`, `database.rules.json`, `package.json`, and production config excluded; temp output removed cleanly. |
| **Live Firebase Emulator Integration** | `node tests/auth-emulator.integration.cjs` (`demo-cs-dept-local`) | **PASS** | Executed against local Auth Emulator (`127.0.0.1:9099`) & RTDB Emulator (`127.0.0.1:9000`): broker login, account 429 lockout & lock expiry recovery, forum quotas, cross-student denial, admin moderation, clean fixture deletion. |
| **Desktop & Mobile Chrome CDP E2E** | `chrome-e2e-6-3-11b.cjs` (`127.0.0.1:5500` + emulators) | **PASS** | Executed against live local emulators & portal server: `student(desktop)`, `teacher(mobile)`, `admin(desktop+mobile)` all verified (`prodHits: 0`, `cspViolations: 0`, `consoleErrors: 0`, `unhandledRejections: 0`, `lp200Count: 5`, `customTokenExchanges: 3`). |
| **Emulator & Process Cleanliness** | RTDB root (`Bearer owner`), Auth `accounts:query`, `manage_task list` | **PASS** | RTDB root returned `200 null`; Auth emulator account count `0`; emulator and dev server background tasks terminated (`No background tasks are currently running`). |
| **Git Diff Whitespace Check** | `git diff --check` | **PASS** | Exited `0` with zero whitespace errors. |
| **Hosted WIF + Private Cloud Run E2E** | Live Vercel OIDC -> GCP STS/IAM -> Cloud Run `--no-allow-unauthenticated` | **BLOCKED / NOT RUN** | No hosted GCP staging project, WIF pool, or Vercel staging deployment exists in the local environment. |

---

## 2. Specific IAM Proxy Edge Cases Verified (Unit Suite)

1. **Missing & Invalid Configuration Fail-Closed (`503 backend-unconfigured`):**
   - Missing `GCP_WIF_PROVIDER` / `GCP_SERVICE_ACCOUNT_EMAIL` / `VERCEL_OIDC_TOKEN` under `PORTAL_CLOUD_RUN_INVOKER_MODE=wif`.
   - Malformed WIF provider resource path (`invalid/../provider`) fails closed before network egress.
   - Non-Google `token_uri` (`https://evil.example.invalid/token`) inside `PORTAL_CLOUD_RUN_INVOKER_SA_JSON` fails closed before signing JWT assertion.
2. **Malformed OIDC & Token Failure Modes (`503 backend-auth-unavailable`):**
   - Non-JWT OIDC string (`not-a-jwt`) fails closed prior to calling `sts.googleapis.com`.
   - Failed STS token exchange (`400 invalid_grant`) and failed IAM `generateIdToken` (`403 PERMISSION_DENIED`) fail closed without reaching Cloud Run.
   - Expired Cloud Run ID token (`exp < now`) and wrong-audience ID token (`aud !== PORTAL_BACKEND_URL`) are rejected without forwarding or caching.
3. **Concurrency, Caching, Pre-Expiry Refresh & Audience Isolation:**
   - 3 simultaneous cold-start requests execute `1` STS call and `1` IAM `generateIdToken` call (`Promise` coalescing).
   - Tokens with `<60s` remaining TTL (`30s`) are bypassed and refreshed cleanly on the next serial call; valid long-TTL tokens hit cache (`iamCount` unchanged).
   - Changing `PORTAL_BACKEND_URL` from `https://service-a.run.app` to `https://service-b.run.app` isolates cache keys and mints a fresh audience-specific token.
4. **Header Separation & Upstream HTML Sanitization:**
   - `X-Serverless-Authorization` carries `Bearer <cloudRunIdToken>`, leaving client `Authorization` (`Bearer firebase-student-id-token`) untouched on `POST /api/forum/queries` and `POST /api/forum/answers`.
   - Caller-supplied `Authorization` headers are stripped on `GET /api/health` and `POST /api/auth/login`.
   - Client-spoofed `X-Serverless-Authorization` headers are discarded.
   - Non-JSON upstream HTML error responses (`403` Cloud Run IAM HTML) are normalized into sanitized JSON (`{ error: { code: 'backend-auth-unavailable' } }`) with `Cache-Control: no-store`.

---

## 3. Conclusion

Local Cloud Run IAM proxy security (`api/[...path].js`), login failure mapping (`login.js`), staging root packaging (`scripts/prepare-staging-client.cjs`), and staging setup documentation (`PHASE_6_3_11B_STAGING_SETUP.md`) pass all local unit, packaging, emulator integration, and Desktop/Mobile Chrome CDP checks. Hosted WIF and live `--no-allow-unauthenticated` Cloud Run IAM verification remain **BLOCKED** pending isolated staging deployment approval.
