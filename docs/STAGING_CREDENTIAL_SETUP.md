# Local Staging Credential Setup Guide (`grace-valley-cs-staging`)

- **Target Project:** `grace-valley-cs-staging` (`391838713996`)
- **Target Database:** `https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app`
- **Branch:** `staging/new-auth-architecture`
- **Zero GCP Cloud Billing Required:** Runs locally on `127.0.0.1` against the Firebase Spark staging project.

---

## 1. Create a Narrowly Scoped Staging Service Account Credential

1. Open Google Cloud / Firebase Console **only for `grace-valley-cs-staging`** (`cs-database-42dd0` must never be selected).
2. In **IAM & Admin -> Service Accounts**, create a dedicated staging-only service account (for example `local-staging-broker@grace-valley-cs-staging.iam.gserviceaccount.com`) rather than granting broad `Owner` or `Editor` permissions.
3. Grant **only** these project-scoped IAM roles on `grace-valley-cs-staging`:
   - `roles/firebaseauth.admin` — allows Identity Toolkit user creation/lookup/deletion for synthetic accounts (`GVAZSCS998`, `GVAZSCS995`, `GVAZSCS997`).
   - `roles/firebasedatabase.admin` — allows Realtime Database read/write access to `authUsers`, `globalStudentDB`, `serverPrivate`, `cs_department_forum_queries_global`, and `cs_department_forum_audit`.
   *(Firebase Custom Tokens are signed locally using the service account's RS256 private key inside `backend/firebase-rest.cjs`, so Cloud Run / IAM API `signJwt` permissions are not required locally.)*
4. Generate one JSON key for this staging service account and save it **outside** the repository at:
   ```text
   %APPDATA%\GraceValleyStaging\service-account.json
   ```
5. Verify the Firebase Console Authentication prerequisites for `grace-valley-cs-staging`:
   - Initialize **Firebase Authentication** under **Build -> Authentication -> Get started** (no paid Identity Platform upgrade required).
   - Under **Authentication -> Settings -> Authorized domains**, confirm `127.0.0.1` and `localhost` are present.
   - Do **not** deploy rules or credentials to `cs-database-42dd0`.

---

## 2. Verify Credential & Launch Local Staging Login

Open PowerShell in `c:\Data\computer-science-main` (never commit the HMAC secret or credential path):

```powershell
# Verify the credential file sits outside the repository and targets grace-valley-cs-staging
Test-Path "$env:APPDATA\GraceValleyStaging\service-account.json"

$env:LOCAL_STAGING_MODE = 'true'
$env:FIREBASE_PROJECT_ID = 'grace-valley-cs-staging'
$env:FIREBASE_DATABASE_URL = 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app'
$env:GOOGLE_APPLICATION_CREDENTIALS = "$env:APPDATA\GraceValleyStaging\service-account.json"
$env:AUTH_RATE_LIMIT_HMAC_SECRET = '<generate-at-least-32-char-random-secret>'
$env:HOST = '127.0.0.1'
$env:ALLOWED_CORS_ORIGINS = 'http://127.0.0.1:5500'

# 1. Automated end-to-end verification (provisions GVAZSCS998/995/997, logs in, checks signInWithCustomToken & authUsers/<uid>, cleans up):
node scripts/staging-smoke.cjs

# 2. Interactive portal at http://127.0.0.1:5500/login.html?firebaseEnv=staging:
node scripts/local-staging-dev-server.cjs
```

---

## 3. Minimum Permission Verification Checklist

- [ ] `node scripts/staging-smoke.cjs` returns `{"status":"PASS","projectId":"grace-valley-cs-staging",...}`.
- [ ] `backend/config.cjs` rejects `cs-database-42dd0`, non-`service_account` files, and paths inside the Git repository.
- [ ] `GET http://127.0.0.1:5500/api/health` returns `{"ok":true,"mode":"local-staging"}`; requests with a non-`127.0.0.1` `Host` header return `403 host/invalid-host`.
- [ ] After manual testing, `node scripts/provision-staging-accounts.cjs cleanup` confirms synthetic fixtures are deleted (`testFixture: 'phase-6-3-11b-staging'`).
