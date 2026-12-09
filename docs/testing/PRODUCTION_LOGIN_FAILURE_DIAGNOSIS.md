# Production Login Failure Diagnosis

**Scope:** Read-only source/configuration diagnosis. No Firebase endpoint, student record, account, Vercel setting, or deployment was accessed or changed.

## Findings

There are two independent blockers in the login path:

1. The reported hostname `csdept2026.vercel.app` is not in the exact production-host allowlist in `security.js`. `resolveFirebaseEnvironment()` therefore throws `Firebase is disabled on this host. Configure an approved environment explicitly.` before Firebase is initialized.
2. Adding an approved hostname alone would not make the current login succeed. The current login is a legacy Realtime Database password comparison. It does not authenticate with Firebase Auth, while the current rules require `auth != null` for student-record reads.

The intended Firebase project in the checked-in browser configuration and `.firebaserc` is **`cs-database-42dd0`**. The corresponding Realtime Database URL is the `asia-southeast1` database for that project. The checked-in README identifies `computer-science-main.vercel.app` as the live website, and that is the only currently approved production host in code. I did not independently verify which Vercel project or deployment currently owns `csdept2026.vercel.app`.

## Exact root cause and source locations

- [`security.js`](../../security.js#L23) defines `PRODUCTION_HOSTS` as the exact set `{computer-science-main.vercel.app}`.
- [`security.js`](../../security.js#L26) checks `window.location.hostname`; every non-loopback hostname outside that set throws the reported error. `csdept2026.vercel.app` is not approved. This exact-match guard is intentional and should remain.
- [`security.js`](../../security.js#L9) contains the production web configuration for project `cs-database-42dd0`. [`.firebaserc`](../../.firebaserc) also sets that project as the CLI default. `.firebaserc` does not select the browser runtime project; `security.js` does.
- [`login.html`](../../login.html#L16) loads Firebase Auth and Realtime Database compat SDKs, then `security.js`. Loading the Auth SDK does not itself authenticate a user.
- [`login.js`](../../login.js#L50) handles form submission and calls `CSAuth.signIn()`. On failure it logs the exception and shows a generic error for unrecognized failures; the reported host-guard text is the thrown exception/console message, not the normal generic form message.

The public URL could not be independently fetched through the available web inspection tool. The live diagnosis therefore uses the supplied browser error and the matching checked-in guard; it does not establish whether the current Vercel deployment contains exactly the current repository revision.

## Authentication architecture and login trace

The code comment at the start of [`security.js`](../../security.js#L1) identifies the active implementation as legacy registration-number/password login, not server-verified authentication. The flow is:

1. The browser validates the registration-number format and password length in [`login.js`](../../login.js#L56).
2. `CSAuth.signIn(regNo, password)` calls `initFirebase()` in [`security.js`](../../security.js#L143).
3. After environment selection, `initFirebase()` checks/initializes the Firebase app and returns the Realtime Database client ([`security.js`](../../security.js#L76)). On an unapproved host, it throws at environment resolution before initialization.
4. `signIn()` reads `globalStudentDB/<registration-number>` and compares `record.password` to the submitted password in browser JavaScript ([`security.js`](../../security.js#L148)). It never calls `firebase.auth().signInWithEmailAndPassword()` or another Firebase Auth sign-in method.
5. On a match, `createSession()` stores registration number, name, role, and expiry in browser storage ([`security.js`](../../security.js#L96)). This browser-created session is not a Firebase ID token and does not satisfy Firebase rules' `auth` context.
6. The page redirects based on the locally read role in [`login.js`](../../login.js#L66).

`login.html` includes Firebase Auth compat because local emulator mode connects the Auth SDK, but the present login flow does not use Auth. The existence of any Firebase Auth users in production was not checked; no account inventory was accessed.

## Database rules compatibility

[`database.rules.json`](../../database.rules.json#L3) requires an authenticated UID for `authUsers` reads. At `globalStudentDB`, the root read/write rules require an authenticated admin; the per-registration-number read rule at [`database.rules.json`](../../database.rules.json#L12) still requires `auth != null` and either an admin mapping or a matching `authUsers/<uid>.regNo` mapping.

The legacy `signIn()` request is unauthenticated. It has neither a Firebase Auth UID nor an `authUsers/<uid>` mapping available to rules. Therefore:

- The root student collection read is denied.
- A read of `globalStudentDB/<regNo>` is also denied, even for a valid legacy password, because rules cannot inspect that password until after the denied read.
- The login catch handler maps database permission errors to a legacy-login/rules warning, but this occurs only after the host guard is resolved.

The current rules are designed for the Firebase Auth plus `authUsers` architecture; they are not compatible with the current unauthenticated password lookup. Do not loosen rules to restore that lookup.

## Safest production fix

Treat host approval and authentication repair as separate changes:

1. A Vercel/project administrator should confirm whether `csdept2026.vercel.app` is the department's intended canonical production alias, and verify that it is attached to the expected production project/deployment. The repository currently documents `computer-science-main.vercel.app` as live.
2. If that exact alias is approved, a reviewed code change may add only `csdept2026.vercel.app` to the explicit production host set, or Vercel may redirect it to the approved canonical hostname. Keep exact-host matching; do not allow `*.vercel.app` or all Vercel preview domains. This only removes the environment-selection blocker.
3. Do not expect step 2 to restore sign-in. Complete and test a Firebase Authentication migration, then change the login flow to authenticate with Firebase Auth and use the authenticated UID mapping for role/identity. Keep database rules authenticated and least-privilege.
4. Confirm the exact production origin is present in Firebase Authentication's authorized-domain configuration before the Auth client change is released. This is a Firebase administrator action if it is not already configured.
5. Release the code/domain change only after emulator and staging acceptance checks below. Do not change production rules to permit unauthenticated database reads.

The checked-in `vercel.json` has static headers and no hostname-specific Firebase configuration. `security.js` selects the browser Firebase project from `window.location.hostname`; there is no Vercel runtime environment variable supplying the Firebase config in this static login path. Vercel preview hosts should remain fail-closed.

## Migration requirements and preserving existing accounts

If production has only the legacy database-password accounts described by the source/docs, an Auth account/mapping migration is required before the strict rules can serve the login flow. Existing account records can remain in place while Auth identities are provisioned; registration numbers become sign-in aliases, and trusted `authUsers/<uid>` mappings connect Firebase Auth UIDs to registration number, name, and role.

`docs/phase-6/FIREBASE_SECURITY_SETUP.md` describes registration-number email aliases and preserving existing passwords for eligible accounts. However, its historical production instructions are not executable as written today: the current [`scripts/migrate-auth.cjs`](../../scripts/migrate-auth.cjs#L1) is explicitly emulator-only and rejects production configuration before loading Firebase Admin. It may be used only with synthetic emulator fixtures. Any production migration requires a separately reviewed and explicitly authorized production migration procedure; do not bypass or weaken the emulator guard.

For an approved migration, preserve records and passwords until each account has an Auth identity, a correct trusted UID mapping, and a successful authenticated self-record/rules check. Never log or expose password values. Reconcile accounts the migration cannot safely carry forward (for example, missing/short passwords or conflicting mappings) through administrator-managed password reset/provisioning. Remove legacy plaintext password fields only after verified cutover, with an approved protected backup and rollback plan. Existing Auth-account state and actual password eligibility are unknown because production accounts/data were not inspected.

The security setup document's account migration guidance and the current emulator-only script now differ. An administrator should approve a current production migration plan and update the procedure before anyone acts on those older production commands.

## Local emulator tests required before production changes

Use only `demo-cs-dept-local` with synthetic users and records, Auth on `127.0.0.1:9099`, and Realtime Database on `127.0.0.1:9000`.

- Host selection: the approved exact production host selects the production config in a mock-only test; localhost requires explicit emulator selection; the intended Vercel preview host and arbitrary aliases fail closed; no wildcard host is accepted.
- Auth login: create synthetic Auth accounts using the proposed registration-number aliases, sign in through Firebase Auth Emulator, verify invalid credentials fail, and verify a missing mapping does not grant a role.
- Rules: unauthenticated reads of `authUsers`, `globalStudentDB`, Insights, and forum are denied; a synthetic student can read only their mapped record; a different student's record and role mapping are denied; a synthetic admin can perform only the documented admin operations.
- Browser integration: serve `login.html` locally with explicit `?firebaseEnv=emulator`; confirm Auth and Database requests go only to loopback endpoints and no request targets the production project/database URL.
- Migration rehearsal: use synthetic emulator data only to test dry-run, apply, conflict handling, idempotency, skipped accounts, mapping creation, and optional legacy-password removal. Never run the production operation as part of these tests.
- Cutover rehearsal: verify Auth session restoration, logout, student/admin routing, access to downstream pages, and failure/rollback behavior before proposing a production release.

## Administrator approvals required for any future fix

- Vercel owner/admin confirms the canonical production hostname and which alias is attached to production.
- Firebase project admin confirms/approves the Auth provider and authorized domain configuration.
- Department/data owner approves the account migration, protected backup, treatment of skipped/conflicting accounts, and final legacy-password removal.
- Release owner approves the code release and rollback window after emulator/staging test evidence is reviewed.

No approval, account migration, host change, rules change, Vercel setting change, or deployment was performed for this diagnosis.
