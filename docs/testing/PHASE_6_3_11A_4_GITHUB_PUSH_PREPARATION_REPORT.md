# Phase 6.3.11A.4 — GitHub Push Preparation Report (Phase 6.3.11A.3)

**Date:** 2026-12-09  
**Branch:** `security/phase-6-3-11-remediation`  
**Previous Checkpoint Commit:** `27b8fec3c9bbbfe875cf3b8772b9a7b45c2c904e` (`27b8fec security: complete phase 6.3.11A remediation`)  
**Remote:** `origin` -> `https://github.com/ajmal-blit/computer-science-main.git`  
**Execution Boundaries Respected:** Read-only Git inspection only; **zero** `git add`, `git commit`, `git push`, `git merge`, Vercel, Cloud Run, Cloud Functions, or Firebase Rules deployments executed.

---

## 1. Branch and Checkpoint Verification

- `git branch --show-current`: `security/phase-6-3-11-remediation` (tracking `origin/security/phase-6-3-11-remediation`, up to date with `27b8fec`).
- `git rev-parse HEAD`: `27b8fec3c9bbbfe875cf3b8772b9a7b45c2c904e`.
- `main` (`e4d62bf`) and `origin/main` (`a7960b0`): completely untouched; no Phase 6.3.11A.3 edits exist on `main`.
- No unexpected user changes exist in the working tree; all modified and untracked files belong strictly to the Phase 6.3.11A.2 report and Phase 6.3.11A.3 remediation/verification deliverables.

---

## 2. Changed and Untracked Files Review

### Modified Tracked Files (`7`)
1. `backend/Dockerfile` — Switches container execution to unprivileged `USER node` (`--chown=node:node`).
2. `backend/config.cjs` — Adds `PORTAL_PROXY_SHARED_SECRET` validation (`>= 32` chars outside emulator mode).
3. `backend/handlers.cjs` — Enforces `X-Portal-Proxy-Secret` via `crypto.timingSafeEqual` (when configured) and adds unauthenticated `GET /healthz` probe route without exposing project metadata.
4. `backend/server.js` — Adds Cloud Run HTTP server timeouts (`keepAliveTimeout = 65000`, `headersTimeout = 66000`, `requestTimeout = 30000`) and `SIGTERM`/`SIGINT` graceful shutdown (`attachGracefulShutdown`).
5. `scripts/scrub-forum-regno.cjs` — Adds `?shallow=true` pagination (`--page-size`), atomic `rtdbCasTransaction` (`ETag`/`If-Match`) concurrent-write handling, idempotency, `--verify` post-migration verification, rollback conflict detection (`content_modified_since_backup`, `deleted_since_backup`, `regno_mismatch`), and post-backup protection.
6. `tests/security-backend.test.cjs` — Adds automated unit tests covering `api/[...path].js`, `PORTAL_PROXY_SHARED_SECRET`, `scripts/provision-broker-accounts.cjs`, and paginated/conflict-aware `scripts/scrub-forum-regno.cjs`.
7. `vercel.json` — Adds `"source": "/api/(.*)"` `Cache-Control: no-store` header rule while preserving existing CSP and security headers untouched.

### Untracked Files Safe to Commit (`5` including this report)
1. `api/[...path].js` — Same-origin Vercel Serverless Function proxy (`/api/health`, `/api/auth/login`, `/api/forum/queries`, `/api/forum/answers`) routing to HTTPS `PORTAL_BACKEND_URL` (fail-closed `503` when unset), enforcing route/method allowlists, forwarding client IP & `Authorization` headers cleanly, and injecting `X-Portal-Proxy-Secret` from env.
2. `scripts/provision-broker-accounts.cjs` — Emulator-safe verifier provisioning and password/lockout recovery CLI (`--apply --clear-lockout`) strictly guarded by `scripts/firebase-env-safety.cjs`.
3. `docs/testing/PHASE_6_3_11A_2_GITHUB_CHECKPOINT_REPORT.md` — Phase 6.3.11A.2 checkpoint deliverable.
4. `docs/testing/PHASE_6_3_11A_3_BLOCKER_REMEDIATION_REPORT.md` — Phase 6.3.11A.3 remediation deliverable.
5. `docs/testing/PHASE_6_3_11A_4_GITHUB_PUSH_PREPARATION_REPORT.md` — This push-preparation deliverable.

### Files Excluded Automatically or Requiring Manual Review
- **Automatically excluded by `.gitignore` (never commit):** `database-debug.log`, `firebase-debug.log` (confirmed via `git status --ignored --short` -> `!!`).
- **Manual review note before push:** Review `api/[...path].js` and `vercel.json` together with your Vercel project domain decision (`csdept2026.vercel.app` vs `computer-science-main.vercel.app`): deploying this branch enables `/api/*` routing via `PORTAL_BACKEND_URL`, and login will continue returning `503` (`PORTAL_BACKEND_URL is not configured`) until Cloud Run / Functions v2 is deployed and `PORTAL_BACKEND_URL` is configured in Vercel Environment Variables.

---

## 3. Secret-Scan Findings

- Scanned repository files and Phase 6.3.11A.3 additions for `BEGIN ... PRIVATE KEY`, `service_account`, `client_email`, `firebase-adminsdk`, `.env`, `PORTAL_PROXY_SHARED_SECRET`, `AUTH_RATE_LIMIT_HMAC_SECRET`, password hashes/verifiers, production exports, emulator dumps, and temporary Chrome profiles.
- **Result: PASS — Zero secrets or sensitive artifacts present.**
  - `AUTH_RATE_LIMIT_HMAC_SECRET` and `PORTAL_PROXY_SHARED_SECRET` are injected strictly via runtime environment variables / Secret Manager (`backend/config.cjs`, `api/[...path].js`).
  - No `.env`, `service-account*.json`, `firebase-adminsdk*.json`, password verifiers, real student credentials, production exports, or temp browser profiles exist in the workspace.

---

## 4. Verification Results Actually Executed Against Current Working Tree

| Check | Command | Executed Result |
|---|---|---|
| **Offline Regression Suite** | `node --test tests/*.test.cjs` | **PASS — 83 passed, 0 failed, 0 skipped** (`1073.71 ms`) |
| **JS/CJS Syntax Check** | `node --check` on all workspace `.js` / `.cjs` files | **PASS — 40/40 valid** |
| **JSON Validation** | PowerShell `ConvertFrom-Json` on `.json` files + `.firebaserc` | **PASS — 7/7 `.json` + `.firebaserc` valid** |
| **Git Diff Whitespace Check** | `git diff --check` | **PASS — exit code `0`** (LF/CRLF notices only) |
| **Live Emulator Integration** | `node tests/auth-emulator.integration.cjs` against `demo-cs-dept-local` (`127.0.0.1:9099` / `9000`) | **PASS** (`PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.`) |
| **Live Provisioning CLI** | `node scripts/provision-broker-accounts.cjs --apply --confirm-emulator-project=demo-cs-dept-local --clear-lockout` | **PASS** (`eligible: 1, provisioned: 1`) |
| **Live Paginated Forum Scrub / Verify / Rollback CLI** | `node scripts/scrub-forum-regno.cjs` (`--page-size=1` backup -> apply -> verify -> rollback + cleanup) | **PASS** (`clean: true`, `pagesProcessed: 2`, `restoredQueries: 2`, `EMULATOR_ROOT_AFTER_CLEANUP: null`) |

*(All emulator processes and temporary scratch backups were cleaned up after testing; zero background tasks remain.)*

---

## 5. Exact Manual Git Commands for Owner Review & Push

Run these commands locally from `C:\Data\computer-science-main` (on branch `security/phase-6-3-11-remediation`):

```powershell
git add .
git status
git diff --cached
git diff --cached --check
git commit -m "security: prepare phase 6.3.11A.3 backend routing and migration safeguards"
git push -u origin security/phase-6-3-11-remediation
```

*(Note: After running `git add .`, verify `git status` shows only the 7 modified files and 5 untracked files listed in Section 2—and zero `.log`, `.env`, or credential files—before committing and pushing.)*

---

## 6. Deployment Impact Warning

- Pushing `security/phase-6-3-11-remediation` **will not** modify `main` or trigger a Vercel **Production** deployment unless `security/phase-6-3-11-remediation` was explicitly bound to Production in Vercel.
- However, **if the GitHub repository is connected to Vercel with Preview Deployments enabled**, pushing this branch **may automatically trigger a Vercel Preview Deployment** (`*.vercel.app`) that builds `api/[...path].js`:
  - `security.js` fails closed on unknown/preview Vercel hostnames before initializing Firebase.
  - `api/[...path].js` fails closed (`503`) unless `PORTAL_BACKEND_URL` is configured on Preview scope.
- Neither Cloud Run, Cloud Functions v2, nor `database.rules.json` is deployed by this push.
