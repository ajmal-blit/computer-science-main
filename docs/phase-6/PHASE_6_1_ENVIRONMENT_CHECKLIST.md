# Phase 6.1 — Environment Checklist

**Status:** Planning checklist. No environments, projects, credentials, or accounts have been created.

## Existing repository facts

- [ ] Record that `.firebaserc` currently defaults to production project `cs-database-42dd0`; do not use it as a local target.
- [ ] Record that `security.js` hardcodes production Firebase config and `initFirebase()` does not connect to emulators.
- [ ] Record that `scripts/migrate-auth.cjs` hardcodes production Auth/Database identifiers and reads the database even without `--apply`; do not invoke it.
- [ ] Record that `firebase.json` has database rules only and no emulator configuration.
- [ ] Record that `package.json` has no build/test scripts or Firebase tooling dependencies.
- [x] Confirm `.env` and `.env.*` are ignored by `.gitignore`; this does not make generated public client config secret.

## Local emulator environment — administrator/package approval before implementation

- [ ] Approve adding pinned Firebase CLI and emulator test dependencies, plus lockfile changes.
- [ ] Configure Realtime Database emulator with `database.rules.json`, Auth emulator, loopback-only ports, and `singleProjectMode: true`.
- [ ] Use project ID `demo-cs-dept-local` consistently in CLI, app config, rules tests, Auth, and Database.
- [ ] Add a fail-closed local mode that requires emulator connections before any Firebase operation.
- [ ] Create only fake Auth users and synthetic mappings in emulator seed/test setup.
- [ ] Ensure the dev server and emulator bind only to loopback unless a separately approved shared test setup is designed.
- [ ] Confirm there are no production exports, production credentials, student records, or production API endpoints in local fixtures.
- [ ] Add a static test that rejects production project IDs/URLs in local and preview build output.

## Staging Firebase project — Firebase administrator approval required

- [ ] Approve a staging project ID and owner; use a distinct project, not an alias to production.
- [ ] Create staging Firebase project and Realtime Database using a Firebase administrator account.
- [ ] Enable only the Auth provider(s) needed for staging; decide whether email/password is appropriate.
- [ ] Add the approved Preview domains to staging Auth authorized domains only.
- [ ] Review `database.rules.json` and the known forum nested-write validation issue before deploying rules to staging.
- [ ] Deploy rules to staging only with explicit project selection; independently verify the selected project ID before confirmation.
- [ ] Provision test-only accounts with synthetic data after approval. No real student accounts or student information.
- [ ] Create a disposable staging data reset/seed process with backup and audit logging.
- [ ] Approve access for the minimum number of staging administrators and reviewers.

## Safe test identity and data policy

- [ ] Prefer fabricated UIDs and synthetic names, records, SGPA values, attendance, tasks, and forum content.
- [ ] Do not use real registration numbers, names, photos, passwords, exports, or screenshots.
- [ ] The current UI accepts only `ADMIN` or `GVAZSCS` plus three digits as a registration number. If an end-to-end fixture must pass that client validation, an authorized department admin must reserve an unmistakably test-only range; do not assume a range is unused. Alternatively, test rules with fabricated UID/regNo mappings without using the production login form.
- [ ] Store emulator credentials only in the local emulator or ephemeral test setup; never reuse them in staging or production.
- [ ] Ensure public insights test values are clearly fabricated and staging-only.

## Vercel Preview — Vercel administrator approval required

- [ ] Confirm the correct Vercel project and Git repository binding before changing settings.
- [ ] Set Preview-only variables to the approved staging project config. Do not copy Production variables into Preview.
- [ ] Configure Vercel Authentication for Preview deployments and verify access from a non-member session is denied.
- [ ] Keep production build variables separate; keep production deploy permissions limited to release administrators.
- [ ] Add a build-time environment/project-ID guard and inspect the generated files for production hostnames.
- [ ] Add the staging origin to Firebase Auth only after Vercel domain choice and staging project approval.
- [ ] Review CSP `connect-src` for staging endpoints and emulator localhost endpoints; do not broaden it to all hosts.
- [ ] Record Preview URL, commit, environment, Firebase project ID, and reviewer evidence for each approved preview.

## Credentials and access

- [ ] Local emulator use requires no Firebase production credential.
- [ ] Firebase Console access is required only for staging project setup, Auth configuration, account setup, and rule deployment; approval from a Firebase project administrator is mandatory.
- [ ] Vercel project-admin access is required for environment variables, domains, deployment protection, and deploy permissions; approval from a Vercel project/team administrator is mandatory.
- [ ] No service-account key is needed for static web builds or emulator rule tests.
- [ ] If future CI needs privileged Firebase access, security/admin review must choose workload identity or a narrowly scoped secret-managed identity; no key may be committed or exposed to a browser build.
- [ ] Confirm organization policy, student-data handling policy, backup owner, and retention window before any staging data is added.

## Go/no-go gate

- [ ] Emulator app proves Auth and Database connections point to loopback and demo project ID.
- [ ] Emulator rules tests cover unauthenticated, student, and admin paths and fail on unauthorized access.
- [ ] Preview artifact contains staging project identifiers only, is access-protected, and uses synthetic data.
- [ ] Staging rules have independent admin review and the test suite passes.
- [ ] No task in this phase changes production Firebase, production Vercel variables, or production deployment.
