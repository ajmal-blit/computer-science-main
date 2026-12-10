# Production Authentication Recovery Plan (Phase 6.3.15)

- **Status:** Planning & Audit Only (Zero source/production edits executed)
- **Target Production Domain:** `https://csdept2026.vercel.app`
- **Target Production Firebase Project:** `cs-database-42dd0`
- **Prior Gate Status:** Phase 6.3.13 stopped at **NO-GO** (Task 2 feasibility unverified)

---

## 1. Current Production Blocker Summary

1. **`origin/main` (`a7960b0`) & local `main` (`e4d62bf`) still execute legacy plaintext login:** `security.js` reads `globalStudentDB/<regNo>` unauthenticated, compares `record.password === password` in browser JavaScript, writes client-side `localStorage`/`sessionStorage`, and restricts `PRODUCTION_HOSTS` to `computer-science-main.vercel.app`. Meanwhile `database.rules.json` on `origin/main` already requires `auth != null`, causing legacy logins to fail with `PERMISSION_DENIED`.
2. **Unverified Production Auth State (`cs-database-42dd0`):**
   - Previously observed browser network logs on `https://csdept2026.vercel.app/login.html` (`GVAZSCS013`) showed `POST /api/auth/login` returning `404` and fallback `accounts:signInWithPassword` returning `400` (`auth/invalid-login-credentials`).
   - Production Email/Password accounts (`<regno.toLowerCase()>@cs-database-42dd0.firebaseapp.com`, `admin@cs-database-42dd0.firebaseapp.com`), legacy password length compatibility (`>= 6` characters required by Firebase Auth), Firebase Auth Authorized Domains, and trusted `authUsers/<uid>` mappings (`student`, `teacher`, `admin`) have **not** been audited or provisioned with owner approval.
   - Local environment has zero authorized Firebase CLI sessions (`firebase login:list` -> no authorized accounts), zero Application Default Credentials, and no `gcloud` CLI.

---

## 2. Evaluation of Production Recovery Options

### Option A — Direct Firebase Email/Password + Trusted `authUsers/<uid>` Mapping (Recommended Interim Production Candidate)

Browser calls `firebase.auth().signInWithEmailAndPassword(aliasEmail, password)` -> reads `authUsers/<uid>` -> validates `regNo === reg` and `role` in `{'student', 'teacher', 'admin'}` -> enforces authorization through `database.rules.json`.

| Dimension | Evaluation |
|---|---|
| **Required Infrastructure** | Vercel static hosting + Firebase Spark tier (Authentication + Realtime Database). **Zero Cloud Run / GCP billing required.** Note: Removing `/api/forum/*` Cloud Run dependency requires retaining authenticated direct-write forum rules (Phase 6.3.4 style schema + `timestamp` + `!newData.child('answers').exists()` + role/regNo equality checks) inside `database.rules.json`, because Phase 6.3.11's `database.rules.json` sets `$queryId/.write` to admin-only assuming `/api/forum/*` exists. |
| **Required Account Provisioning** | Owner-approved Firebase Admin script against `cs-database-42dd0` to: (1) enable Email/Password provider, (2) add `csdept2026.vercel.app` to Authorized Domains, (3) create Auth users with `<reg>@cs-database-42dd0.firebaseapp.com` / `admin@cs-database-42dd0.firebaseapp.com`, and (4) create `authUsers/<uid>` (`regNo`, `name`, `role`). |
| **Password Compatibility** | Firebase Auth enforces a hard **6-character minimum**. Legacy `globalStudentDB` passwords shorter than 6 characters or absent (`scripts/migrate-auth.cjs` skips them) **cannot** authenticate directly without issuing temporary admin-reset passcodes or forced password resets. |
| **Trusted UID Mapping** | Mandatory `authUsers/<uid>` node containing server/admin-provisioned `regNo`, `name`, `role` (`student`, `teacher`, `admin`). Client must sign out immediately if missing or mismatched. |
| **Cost & Operational Constraints** | **\$0/month** on Firebase Spark + Vercel free tier. Lower operational complexity (no Cloud Run containers, WIF pools, or Secret Manager rotation). |
| **Security Risks** | (1) Client hits Google Identity Toolkit directly, so server-side HMAC rate-limit CAS buckets from `backend/` do not run; must enable Firebase **Email Enumeration Protection** and rely on Firebase IP throttling. (2) Without a forum backend, public student forum reads include rule-enforced author attribution unless forum privacy is scoped carefully. (3) Cannot support disabled-account instant revocation on active `<1h` ID tokens beyond Firebase Auth refresh revocation (`revokeRefreshTokens` / wait for token expiry). |
| **Migration & Rollback** | Take encrypted offline RTDB backup first -> dry-run migration inventory -> create Auth UIDs + `authUsers/<uid>` while leaving legacy `globalStudentDB` academic data intact -> verify synthetic + pilot accounts -> remove plaintext `globalStudentDB/*/password` only after verified cutover. Rollback: keep `authUsers/<uid>` intact; client code revert requires no DB data loss if passwords aren't purged until post-verification. |

---

### Option B — Trusted Backend Auth Broker + Custom Token (`backend/` + `api/[...path].js` + Cloud Run/WIF)

Current `security/phase-6-3-11-remediation` (`3bf9de1`) design: Browser `POST /api/auth/login` -> Vercel Serverless proxy (`X-Serverless-Authorization` WIF ID token + `X-Portal-Proxy-Secret`) -> private Cloud Run (`--no-allow-unauthenticated`) -> `scrypt` check against `serverPrivate/authAccounts/<hmac>` -> `createCustomToken(uid)` -> `signInWithCustomToken()`.

| Dimension | Evaluation |
|---|---|
| **Required Infrastructure** | GCP project with **Blaze billing enabled** (Artifact Registry, Cloud Run, Secret Manager, Workload Identity Federation) + Vercel Serverless Functions + Firebase Auth + RTDB. |
| **Required Account Provisioning** | Must provision Firebase Auth UIDs, `authUsers/<uid>`, **and** salted `scrypt` verifiers in `serverPrivate/authAccounts/<hmac>` (with production `AUTH_RATE_LIMIT_HMAC_SECRET`). |
| **Password Compatibility** | High compatibility: `backend/crypto-utils.cjs` hashes any valid `1..128`-char passcode using `scrypt` (`N=16384, r=8, p=1`), though enforcing `>= 8` chars is recommended. Still requires provisioning verifiers from an approved migration source. |
| **Trusted UID Mapping** | Mandatory `authUsers/<uid>` validated both server-side (during login + `/api/forum/*`) and client-side (`security.js`). |
| **Cost & Operational Constraints** | **Requires paid GCP billing** for Artifact Registry / Cloud Run / Secret Manager beyond free quotas, plus IAM/WIF operational maintenance (`roles/run.invoker`, `roles/iam.serviceAccountOpenIdTokenCreator`, secret rotation). |
| **Security Risks** | Strongest application security when configured correctly (pre-`scrypt` CAS rate limits, generic anti-enumeration, instant disabled-account rejection on login and forum, public `regNo` stripped to admin-only `cs_department_forum_audit`). Misconfigured WIF/proxy secrets or stale container builds cause total login outage (`503`/`403`). |
| **Migration & Rollback** | Must pass full hosted staging verification on `grace-valley-cs-staging` first. Rollback to Option A requires having Auth Email/Password credentials in sync (or resetting passwords), because broker-minted random Auth passwords aren't known to users. |

---

### Option C — Passwordless / SSO Alternatives (Email Link, Google Sign-In, Phone OTP)

| Dimension | Evaluation |
|---|---|
| **Feasibility Verdict** | **NOT SUITABLE as primary replacement.** Students authenticate via issued registration numbers (`GVAZSCS###`) and passcodes without guaranteed institutional Google Workspace SSO or verified external student email inboxes mapped to UIDs. Phone OTP incurs per-SMS billing on Firebase Blaze. **Useful only as a future secondary recovery channel** if student emails are collected into Auth. |

---

## 3. Measurable Production Readiness Criteria (Task 4)

Production cutover under **any** approved option requires **100% PASS** across every criterion below on synthetic staging first and verified pilot accounts post-migration:

1. **Student Login (`GVAZSCS###`):** Sign-in succeeds cleanly (`200`), trusted `authUsers/<uid>` returns `role: 'student'`, navbar shows `Log out`, student redirects to `index.html`, and `dashboard.html` loads only own record (`globalStudentDB/<regNo>`) without `photoData` over-fetching.
2. **Teacher Login (`GVAZSCS###` with `role: 'teacher'`):** Sign-in succeeds, `authUsers/<uid>` preserves `role: 'teacher'`, `dashboard.html` and `my-card.html` deny admin directories (`admin-only` hidden), and forum displays teacher attribution accurately.
3. **Admin Login (`ADMIN` or `GVAZSCS###` with `role: 'admin'`):** Sign-in succeeds, routes to `dashboard.html`, shallow key fetch (`?shallow=true`) succeeds without full-tree download, and Insights publishing preserves existing `semester1` data and blocks publishing on read failures.
4. **Wrong Passwords & Unknown Registration Numbers:** Returns generic `Invalid Registration Number or Password.` with zero RTDB reads prior to authentication and zero account-existence leakage; repeated attempts follow deterministic throttling recovery without stuck client `sessionStorage` locks.
5. **Disabled Accounts:** Auth `disabled: true` (or `serverPrivate/authAccounts` `disabled: true`) denies login and blocks protected DB/forum access.
6. **Session Refresh:** Browser reload (`F5`) on `dashboard.html`, `insights.html`, `my-card.html`, and `forum.html` preserves authenticated session and re-validates `authUsers/<uid>`.
7. **Logout:** Clicking `Log out` calls `firebase.auth().signOut()`, clears active session state, and navigating to any protected page redirects immediately to `login.html?reason=login-required`.
8. **Database Authorization:** Unauthenticated reads/writes return `401 Permission denied` across all protected paths (`authUsers`, `globalStudentDB`, `publicStudentInsights`, `cs_department_forum_queries_global`, `serverPrivate`, `cs_department_forum_audit`); cross-student reads/writes return `401`.
9. **Forum Access:** Valid queries/answers succeed with ISO-8601 UTC timestamps; nested answer injection, orphan answers, forged `author`/`role`/`regNo`, and unexpected fields are rejected; admin moderation works; existing `publicStudentInsights` name/SGPA leaderboard visibility remains unchanged.
10. **PWA Behaviour:** `manifest.json` identity, icons, `start_url`, `scope`, `sw.js` precache list, network-only HTML navigation, `offline.html` fallback, and user-approved `"Reload to update"` prompt remain intact across desktop and mobile without requiring reinstallation.
11. **Production Account Provisioning:** Pre-migration RTDB snapshot archived offline; 100% of active student, teacher, and admin accounts have verified Firebase Auth UIDs + valid `authUsers/<uid>` mappings (`student`/`teacher`/`admin`); zero `< 6`-char legacy passwords left unresolved; zero plaintext `password` fields left exposed post-cutover.

---

## 4. Final GO / NO-GO Decisions

| Workstream | Decision | Explicit Blockers & Missing Permissions |
|---|---|---|
| **Production Recovery Implementation (modifying `main` for Option A or B)** | **NO-GO** | (1) Owner has not approved production Auth migration or credential reset policy for legacy `<6`-char/missing passwords; (2) no authorized Firebase CLI session or Admin credentials exist for `cs-database-42dd0`; (3) Email/Password provider state, Authorized Domains (`csdept2026.vercel.app`), and `authUsers/<uid>` completeness in `cs-database-42dd0` are unverified; (4) Option choice between Option A (`$0` direct Email/Password + Phase 6.3.4 forum rules) vs Option B (Cloud Run/Blaze broker) requires explicit owner architectural sign-off. |
| **Staging Architecture Experimentation (`staging/new-auth-architecture` on `grace-valley-cs-staging`)** | **GO** | Ready to branch from `security/phase-6-3-11-remediation` (`3bf9de1`) and execute strictly with synthetic fixtures on `grace-valley-cs-staging` once the owner signs into Firebase CLI (`firebase login`) / grants staging Admin access (`GOOGLE_APPLICATION_CREDENTIALS` or ADC for staging only). |
| **Production Deployment (`csdept2026.vercel.app` / `cs-database-42dd0`)** | **NO-GO** | Blocked until production provisioning completes, every Task 4 acceptance criterion passes in staging, `main` receives a clean audited merge/cherry-pick, and release owner explicitly approves cutover. |
