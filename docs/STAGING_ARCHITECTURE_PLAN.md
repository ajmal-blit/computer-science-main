# Staging Architecture Plan (`staging/new-auth-architecture`)

- **Proposed Base Commit:** `security/phase-6-3-11-remediation` at `3bf9de1`
- **Target Staging Branch:** `staging/new-auth-architecture` *(not yet created; planning only)*
- **Target Firebase Project:** `grace-valley-cs-staging` (`391838713996`)
- **Target Realtime Database URL:** `https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app/`

---

## 1. Environment Isolation Guarantees

1. **Zero Production Footprint:** `staging/new-auth-architecture` must **never** target `cs-database-42dd0`, `https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app`, or `csdept2026.vercel.app`.
2. **Checked-In File Safety:** Keep root `security.js` (`PRODUCTION_HOSTS = Set(['csdept2026.vercel.app'])`) and `.firebaserc` (`default: demo-cs-dept-local`) free of staging secrets. Supply `grace-valley-cs-staging` config either via:
   - [scripts/prepare-staging-client.cjs](file:///c:/Data/computer-science-main/scripts/prepare-staging-client.cjs) outputting isolated gitignored `dist-staging/` bundles (`STAGING_FIREBASE_*` + `STAGING_VERCEL_HOST`), or
   - Explicitly flagged staging-only local env config files matching existing `.gitignore` entries (`firebase-environment.local.js` / `firebase-environment.local.json`).
3. **Database Rules Isolation:** Deploy [database.rules.json](file:///c:/Data/computer-science-main/database.rules.json) exclusively using `--project grace-valley-cs-staging`, keeping `serverPrivate` completely unreadable/unwritable (`false`/`false`), `cs_department_forum_audit` admin-only, and direct student forum writes disabled while the trusted backend owns forum mutations.

---

## 2. Two Staging Verification Tracks (Cost-Flexible)

### Track S1 — Zero-Cost Local Backend + Live `grace-valley-cs-staging` Firebase
*(Use when GCP Cloud Run billing is unavailable; verifies real `grace-valley-cs-staging` Auth + RTDB TLS + Custom Token signing without Cloud Run)*

1. **Browser Frontend:** Served locally over `127.0.0.1:5500` with CSP permitting `https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app`, `https://*.googleapis.com`, and `wss://*.firebasedatabase.app` (no production origins).
2. **Local Trusted Broker (`backend/server.js`):** Bound strictly to `127.0.0.1` (`HOST=127.0.0.1`), configured with:
   - `FIREBASE_PROJECT_ID=grace-valley-cs-staging`
   - `FIREBASE_DATABASE_URL=https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app`
   - `ALLOWED_CORS_ORIGINS=https://<staging-host>` (or loopback test origin strictly in local-staging mode)
   - Dedicated staging `AUTH_RATE_LIMIT_HMAC_SECRET` (>= 32 chars)
   - Approved local GCP credentials for `grace-valley-cs-staging` only (Application Default Credentials via `GOOGLE_APPLICATION_CREDENTIALS` pointing to an untracked key outside the repo, never committed or logged).
3. **What Track S1 Validates Realistically:** Real `grace-valley-cs-staging` `createCustomToken()`, `signInWithCustomToken()`, RTDB `serverPrivate` HMAC rate-limiting & scrypt verification, `authUsers/<uid>` resolution, forum sanitization + `cs_department_forum_audit`, and real `*.firebasedatabase.app` TLS `/.lp` CSP behavior.

### Track S2 — Full Hosted Staging (Vercel Staging + Private Cloud Run + WIF)
*(Use when GCP Cloud Run + Secret Manager + WIF billing/quota are provisioned)*

1. Follow [docs/testing/PHASE_6_3_11C_1_OWNER_CHECKLIST.md](file:///c:/Data/computer-science-main/docs/testing/PHASE_6_3_11C_1_OWNER_CHECKLIST.md) substituting `grace-valley-cs-staging` (`391838713996`) and `https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app`.
2. Build container from repo root (`docker build -f backend/Dockerfile ... .`), deploy Cloud Run with `--no-allow-unauthenticated`, configure WIF (`roles/iam.serviceAccountOpenIdTokenCreator` + `roles/run.invoker` scoped to the exact staging Vercel project ID), and deploy `dist-staging/` as Vercel Project Root (`api/[...path].js` passing `X-Serverless-Authorization`).

---

## 3. Synthetic-Only Account Fixture Policy

Provision **only** the approved synthetic test accounts via [scripts/provision-staging-accounts.cjs](file:///c:/Data/computer-science-main/scripts/provision-staging-accounts.cjs) (never real student data):

| Registration Number | Role | Test Fixture Notes |
|---|---|---|
| `GVAZSCS998` | `student` | Own-record dashboard/card access, cross-student denial verification, student forum writes via `/api/forum/*`. |
| `GVAZSCS995` | `teacher` | Non-admin dashboard/card enforcement (`#adminSection` hidden), teacher forum role badge (`Teacher`). |
| `GVAZSCS997` | `admin` | Shallow student key listing, task transactions, Insights publishing protection, admin forum moderation & audit read. |

- All passwords generated dynamically via `crypto.randomBytes(18)` (`CSPRNG`) in memory only; never written to source, Git, or reports.
- Run `cleanupSyntheticStagingAccounts()` after every test cycle and confirm `testFixture: 'phase-6-3-11b-staging'` records and synthetic Auth UIDs are purged.

---

## 4. Prerequisites Before Branch Experimentation Starts

1. Owner executes `firebase login` locally and confirms access to `grace-valley-cs-staging` (`391838713996`).
2. Owner deploys [database.rules.json](file:///c:/Data/computer-science-main/database.rules.json) to `grace-valley-cs-staging`.
3. Owner supplies an untracked staging Admin credential (`GOOGLE_APPLICATION_CREDENTIALS` outside repo) + Web App config for `grace-valley-cs-staging` (for Track S1) or completes WIF/Cloud Run provisioning (for Track S2).
