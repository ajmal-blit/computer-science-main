# Phase 6.3.11C.1 — Hosted Staging Owner Setup & Execution Checklist

> **Strict Guardrails:** Perform every step **only** against your brand-new dedicated staging projects (`<staging-firebase-project-id>`, `<staging-vercel-project>`). Never target `cs-database-42dd0` or `csdept2026.vercel.app`. Do not merge to `main`.

---

## Phase A — Manual Git Checkpoint (Branch `security/phase-6-3-11-remediation`)

1. Verify branch and staged review cleanly before committing:
   ```powershell
   git branch --show-current
   git status
   git add .gitignore README.md api/[...path].js backend/config.cjs backend/handlers.cjs login.js robots.txt scripts/local-emulator-dev-server.cjs scripts/prepare-staging-client.cjs scripts/provision-staging-accounts.cjs security.js sitemap.xml tests/auth-login.test.cjs tests/firebase-safety.test.cjs tests/security-backend.test.cjs tests/security-remediation.test.cjs docs/testing/
   git diff --cached --check
   git status
   git commit -m "security: finalize phase 6.3.11B IAM proxy and staging readiness"
   git push -u origin security/phase-6-3-11-remediation
   ```

---

## Phase B — Dedicated Staging Firebase Project & Rules

- [ ] **1. Create Project:** In Firebase Console, create an isolated project (e.g., `<staging-firebase-project-id>`).
- [ ] **2. Enable Auth & RTDB:** Enable **Authentication** (Custom Token support works out-of-the-box; keep Email/Password disabled or restricted if only testing broker custom tokens, or enable Email/Password only if testing staging migration parity) and create a Realtime Database instance (`https://<staging-db>.firebasedatabase.app`).
- [ ] **3. Add Web App:** Register a Web App in `<staging-firebase-project-id>` and record `apiKey`, `authDomain`, `databaseURL`, `projectId`, `storageBucket`, `messagingSenderId`, and `appId`.
- [ ] **4. Restrict Authorized Domains:** In **Authentication -> Settings -> Authorized domains**, keep ONLY `<staging-vercel-host>` (plus `localhost` if needed); do **not** add `csdept2026.vercel.app`.
- [ ] **5. Deploy Rules to Staging ONLY:**
  ```powershell
  npx firebase-tools deploy --only database --project <staging-firebase-project-id>
  ```

---

## Phase C — Secrets, Least-Privilege Service Accounts & WIF Setup

- [ ] **1. Generate High-Entropy Staging Secrets (locally, never commit):**
  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  ```
  Run twice to create `STAGING_HMAC_SECRET` and `STAGING_PROXY_SECRET` (`>= 32` chars each).

- [ ] **2. Store Secrets in Secret Manager (`<staging-firebase-project-id>`):**
  ```powershell
  # Pipe values securely from stdin or create in GCP Console -> Secret Manager
  gcloud secrets create STAGING_HMAC_SECRET --replication-policy="automatic" --project=<staging-firebase-project-id>
  gcloud secrets create STAGING_PROXY_SECRET --replication-policy="automatic" --project=<staging-firebase-project-id>
  ```

- [ ] **3. Create Cloud Run Runtime Service Account & Bind Permissions:**
  ```powershell
  gcloud iam service-accounts create portal-broker-runtime --project=<staging-firebase-project-id> --display-name="Staging Portal Broker Runtime"
  gcloud projects add-iam-policy-binding <staging-firebase-project-id> --member="serviceAccount:portal-broker-runtime@<staging-firebase-project-id>.iam.gserviceaccount.com" --role="roles/iam.serviceAccountTokenCreator"
  gcloud projects add-iam-policy-binding <staging-firebase-project-id> --member="serviceAccount:portal-broker-runtime@<staging-firebase-project-id>.iam.gserviceaccount.com" --role="roles/firebasedatabase.admin"
  gcloud secrets add-iam-policy-binding STAGING_HMAC_SECRET --project=<staging-firebase-project-id> --member="serviceAccount:portal-broker-runtime@<staging-firebase-project-id>.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
  gcloud secrets add-iam-policy-binding STAGING_PROXY_SECRET --project=<staging-firebase-project-id> --member="serviceAccount:portal-broker-runtime@<staging-firebase-project-id>.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
  ```

- [ ] **4. Build & Push Container from Repo Root (uses `backend/Dockerfile` with `.` context):**
  ```powershell
  gcloud artifacts repositories create staging-portal --repository-format=docker --location=asia-south1 --project=<staging-firebase-project-id>
  gcloud auth configure-docker asia-south1-docker.pkg.dev
  docker build -f backend/Dockerfile -t asia-south1-docker.pkg.dev/<staging-firebase-project-id>/staging-portal/auth-broker:staging .
  docker push asia-south1-docker.pkg.dev/<staging-firebase-project-id>/staging-portal/auth-broker:staging
  ```

- [ ] **5. Deploy Private Cloud Run Service (`--no-allow-unauthenticated`):**
  ```powershell
  gcloud run deploy portal-auth-broker-staging `
    --image asia-south1-docker.pkg.dev/<staging-firebase-project-id>/staging-portal/auth-broker:staging `
    --project <staging-firebase-project-id> `
    --region asia-south1 `
    --service-account portal-broker-runtime@<staging-firebase-project-id>.iam.gserviceaccount.com `
    --no-allow-unauthenticated `
    --ingress all `
    --set-env-vars "FIREBASE_PROJECT_ID=<staging-firebase-project-id>,FIREBASE_DATABASE_URL=https://<staging-db>.firebasedatabase.app,ALLOWED_CORS_ORIGINS=https://<staging-vercel-host>,TRUST_PROXY_MODE=hops,TRUST_PROXY_HOPS=2" `
    --set-secrets "AUTH_RATE_LIMIT_HMAC_SECRET=STAGING_HMAC_SECRET:latest,PORTAL_PROXY_SHARED_SECRET=STAGING_PROXY_SECRET:latest"
  ```
  Record the deployed `https://portal-auth-broker-staging-<hash>-el.a.run.app` URL (`<staging-cloud-run-url>`).

- [ ] **6. Create Restricted Vercel Invoker SA & Bind `roles/run.invoker` Only:**
  ```powershell
  gcloud iam service-accounts create vercel-cloudrun-invoker --project=<staging-firebase-project-id> --display-name="Vercel Cloud Run Staging Invoker"
  gcloud run services add-iam-policy-binding portal-auth-broker-staging `
    --project <staging-firebase-project-id> `
    --region asia-south1 `
    --member "serviceAccount:vercel-cloudrun-invoker@<staging-firebase-project-id>.iam.gserviceaccount.com" `
    --role "roles/run.invoker"
  ```

- [ ] **7. Configure GCP Workload Identity Federation (Preferred Over SA JSON):**
  ```powershell
  gcloud iam workload-identity-pools create vercel-staging-pool --project=<staging-firebase-project-id> --location="global" --display-name="Vercel Staging Pool"
  gcloud iam workload-identity-pools providers create-oidc vercel-oidc `
    --project=<staging-firebase-project-id> `
    --location="global" `
    --workload-identity-pool="vercel-staging-pool" `
    --display-name="Vercel OIDC Staging" `
    --issuer-uri="https://oidc.vercel.com/<vercel-team-slug>" `
    --allowed-audiences="https://vercel.com/<vercel-team-slug>" `
    --attribute-mapping="google.subject=assertion.sub,attribute.project_id=assertion.project_id,attribute.environment=assertion.environment" `
    --attribute-condition="assertion.project_id=='<staging-vercel-project-id>'"

  # Grant ONLY WIF impersonation + narrow OpenID Token minting (not broader TokenCreator):
  gcloud iam service-accounts add-iam-policy-binding vercel-cloudrun-invoker@<staging-firebase-project-id>.iam.gserviceaccount.com `
    --project=<staging-firebase-project-id> `
    --role="roles/iam.workloadIdentityUser" `
    --member="principalSet://iam.googleapis.com/projects/<staging-project-number>/locations/global/workloadIdentityPools/vercel-staging-pool/attribute.project_id/<staging-vercel-project-id>"
  gcloud iam service-accounts add-iam-policy-binding vercel-cloudrun-invoker@<staging-firebase-project-id>.iam.gserviceaccount.com `
    --project=<staging-firebase-project-id> `
    --role="roles/iam.serviceAccountOpenIdTokenCreator" `
    --member="principalSet://iam.googleapis.com/projects/<staging-project-number>/locations/global/workloadIdentityPools/vercel-staging-pool/attribute.project_id/<staging-vercel-project-id>"
  ```
  *(Note: Vercel Team/Pro/Enterprise OIDC Federation must be enabled in Vercel Project Settings -> Security / OIDC Federation. If Vercel OIDC Federation is unavailable on your Vercel tier, use `PORTAL_CLOUD_RUN_INVOKER_MODE=sa-json` with a dedicated key solely for `vercel-cloudrun-invoker` holding `roles/run.invoker`.)*

---

## Phase D — Isolated Staging Vercel Project & `dist-staging/` Root Deploy

- [ ] **1. Create Separate Staging Vercel Project** (do not attach `csdept2026.vercel.app` or production env vars). Assign exact domain `<staging-vercel-host>` (`https://<staging-vercel-host>`).
- [ ] **2. Configure Staging Vercel Environment Variables:**
  - `PORTAL_BACKEND_URL` = `<staging-cloud-run-url>` (exact `https://...run.app` origin)
  - `PORTAL_PROXY_SHARED_SECRET` = `<STAGING_PROXY_SECRET>`
  - `PORTAL_CLOUD_RUN_INVOKER_MODE` = `wif`
  - `GCP_WIF_PROVIDER` = `projects/<staging-project-number>/locations/global/workloadIdentityPools/vercel-staging-pool/providers/vercel-oidc`
  - `GCP_SERVICE_ACCOUNT_EMAIL` = `vercel-cloudrun-invoker@<staging-firebase-project-id>.iam.gserviceaccount.com`
- [ ] **3. Generate `dist-staging/` & Deploy as Vercel Project Root (NEVER `outputDirectory`):**
  ```powershell
  $env:STAGING_VERCEL_HOST = '<staging-vercel-host>'
  $env:STAGING_FIREBASE_PROJECT_ID = '<staging-firebase-project-id>'
  $env:STAGING_FIREBASE_DATABASE_URL = 'https://<staging-db>.firebasedatabase.app'
  $env:STAGING_FIREBASE_API_KEY = '<staging-web-api-key>'
  $env:STAGING_FIREBASE_AUTH_DOMAIN = '<staging-firebase-project-id>.firebaseapp.com'
  $env:STAGING_FIREBASE_STORAGE_BUCKET = '<staging-firebase-project-id>.firebasestorage.app'
  $env:STAGING_FIREBASE_MESSAGING_SENDER_ID = '<staging-sender-id>'
  $env:STAGING_FIREBASE_APP_ID = '<staging-app-id>'
  node scripts/prepare-staging-client.cjs

  # Deploy with dist-staging/ as the Vercel Project Root so dist-staging/api/[...path].js builds as a Node function:
  npx vercel deploy --cwd dist-staging --prod
  ```
  - Verify inside `dist-staging/vercel.json` before deploy that `Content-Security-Policy` `script-src` and `frame-src` list `https://<staging-db>.firebasedatabase.app` (never `cs-database-42dd0`) and zero `rewrites` exist.

---

## Phase E — Staging Smoke & Diagnostics Order

1. `GET https://<staging-vercel-host>/api/health` -> Expect `HTTP 200`, `Content-Type: application/json`, body `{"ok":true,"mode":"cloud"}`.
2. Verify direct unauthenticated hit to `<staging-cloud-run-url>/api/health` returns Cloud Run IAM `401`/`403` (confirms `--no-allow-unauthenticated`).
3. Provision synthetic student (`GVAZSCS998`), teacher (`GVAZSCS995`), admin (`GVAZSCS997`) in `<staging-firebase-project-id>` only -> verify login, forum post + audit privacy, TLS RTDB WebSocket & forced `/.lp` CSP fallback -> run `cleanupSyntheticStagingAccounts()`.
