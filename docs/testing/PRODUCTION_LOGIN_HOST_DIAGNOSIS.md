# Production Login Host Diagnosis

**Project:** Grace Valley College CS Department Portal
**Status:** Phase 6.2.1 local configuration and emulator-readiness verification. No production Firebase or Vercel settings were accessed or changed; no migration or deployment was run.

## Phase 6.2.1 update — 2026-12-08

The stale pending-host marker in `security.js` now names `gvc-cs.vercel.app`. The hostname remains **pending and blocked**: `PRODUCTION_HOSTS` is still an exact-match set and does not include it. Tests now verify that calling `initFirebase()` on this candidate throws before Firebase app initialization, and that an unrelated Vercel preview host also fails closed. No host was promoted to production.

Auth/session consumer review found that login calls Firebase Auth email/password sign-in, session restoration reads Firebase Auth state and the signed-in UID's trusted mapping, and downstream session consumers use `CSAuth`. No production student accounts were accessed. No plaintext password database lookup or localStorage signed-in-session fallback was found in application JavaScript. `login.js` uses sessionStorage only for local failed-attempt throttling.

The synthetic emulator integration test is constrained to project `demo-cs-dept-local` and loopback Auth/Database ports. It creates, checks, and cleans up synthetic data only. It is ready to run when the Firebase CLI and emulators are available; it has **not** been executed. Current verification found no `firebase` CLI and no listener on ports 9099, 9000, or 4000.

This phase changed `security.js`, `tests/auth-login.test.cjs`, this report, and added a historical-host note to `EXISTING_PWA_LOGIN_REPAIR_REPORT.md`. The existing PWA files were not edited in this phase. The complete offline test suite passed (46/46), all `.js` and `.cjs` files passed `node --check`, and `git diff --check` passed. Details are in [Tests and actual results](#tests-and-actual-results).

## Findings

### Root cause of the browser error

The error is the intentional fail-closed result in `CSAuth.resolveFirebaseEnvironment()`. The function selects production Firebase configuration only when `window.location.hostname` is an exact member of `PRODUCTION_HOSTS`. It currently contains only `computer-science-main.vercel.app`. Any other non-loopback host throws `Firebase is disabled on this host. Configure an approved environment explicitly.` before Firebase is initialized and before sign-in reaches Firebase Auth.

Therefore the immediate cause is a hostname mismatch, not an Auth credential failure, provider error, Realtime Database rule denial, or PWA install issue. Neither `csdept2026.vercel.app` nor `gvc-cs.vercel.app` is currently approved by the checked-in host set. The pending-host marker now names `gvc-cs.vercel.app`, but that marker does not approve or initialize Firebase for the candidate.

Relevant checked-in source: [`security.js`](../../security.js#L21), [`login.js`](../../login.js#L46), [`login.html`](../../login.html#L15).

### Actual browser hostname and Vercel redirect

The stack trace alone does not include `window.location.hostname`, so it cannot establish which host the browser had reached. Based on the reported prior Vercel behavior:

- If the request started at `gvc-cs.vercel.app` while its HTTP 308 redirect to `csdept2026.vercel.app` was active, the browser followed the redirect and the login code saw **`csdept2026.vercel.app`**.
- After the separate Vercel correction, the intended candidate-host behavior is a direct page response on **`gvc-cs.vercel.app`** with no redirect to the old domain. In that case the login code sees **`gvc-cs.vercel.app`**.
- If the old hostname is still configured to redirect, a redirect response will retain the old final hostname regardless of the hostname typed initially.

The actual current `Location` response and browser final URL could not be independently checked: public URL inspection could not retrieve either site's assets, and this checkout has no `.vercel/project.json` link metadata or Vercel dashboard access. The repo's `vercel.json` configures response headers only; it declares no hostname redirect. Confirm with a browser address bar / `location.hostname` and an HTTP request's status plus `Location` header after the Vercel change. The project owner should also confirm that both domains are attached to the intended Vercel project and that the desired one is assigned to Production.

### Does production contain Firebase Auth login?

The intended local implementation uses Firebase Authentication email/password sign-in, then reads only `authUsers/<authenticated UID>` and takes identity/role from that trusted mapping. It is present in the current working tree's [`security.js`](../../security.js#L114) and called by [`login.js`](../../login.js#L46); [`login.html`](../../login.html#L15) loads the Firebase Auth compat SDK.

However, this implementation is **not in the repository's current `HEAD` baseline**: `git show HEAD:security.js` still contains the legacy password comparison at `globalStudentDB/<regNo>`. The new Auth code is an uncommitted working-tree change. The repair report records 45 offline/mock tests passing, says Firebase Emulator integration was not run, and explicitly says no production deployment occurred. Based on those facts, the deployed JavaScript is expected to be the older implementation and **has not been shown to contain the Firebase Auth flow**. The reported guard error is consistent with either implementation and occurs before either could authenticate. Live JavaScript could not be fetched here, so deployed bundle identity remains unverified; compare the deployed `security.js` response or deployment commit to the local Auth implementation before release.

Do not restore the baseline legacy password lookup. Do not weaken database rules. The intended code path is the Auth implementation plus UID mapping documented in [`EXISTING_PWA_LOGIN_REPAIR_REPORT.md`](EXISTING_PWA_LOGIN_REPAIR_REPORT.md).

## Firebase project and configuration requirements

The exact project encoded in the current local production config and `.firebaserc` is **`cs-database-42dd0`**. Its configured Auth domain is **`cs-database-42dd0.firebaseapp.com`**. The login alias scheme in the local implementation is `<lowercase-registration-number>@cs-database-42dd0.firebaseapp.com` (`ADMIN` becomes `admin@cs-database-42dd0.firebaseapp.com`). The alias email suffix is separate from the website's authorized domain.

Requirements to verify with a Firebase project administrator before release:

1. Firebase Authentication's **Email/Password provider** is enabled for `cs-database-42dd0`.
2. Existing Auth identities use the expected aliases and each UID has a valid `authUsers/<uid>` mapping with the matching registration number and approved role. This diagnosis did not inspect production accounts or mappings.
3. In Firebase Authentication **Authorized domains**, add the exact website origin(s) that will host login. If login is served directly at `gvc-cs.vercel.app`, authorize `gvc-cs.vercel.app`; if served directly at `csdept2026.vercel.app`, authorize that host. If both serve pages, authorize both. Do not add `*.vercel.app` or preview hosts. Keep `authDomain` set to `cs-database-42dd0.firebaseapp.com` unless a Firebase administrator confirms a separately configured custom Auth domain is required.
4. Confirm the exact production database URL and current security rules stay paired with this project. No rule change is part of this repair.

The repository cannot reveal whether the provider is enabled, which domains are currently authorized, whether production Auth aliases/mappings exist, or whether the Vercel custom domains have completed ownership verification. Those are console-side facts not established by the supplied report or local files.

## Exact code and Vercel changes required

1. The Vercel owner must finish ownership verification for `gvc-cs.vercel.app`, attach it to the existing intended project, and configure the desired Production assignment. Confirm that the corrected routing serves the intended canonical host directly (expected candidate: `gvc-cs.vercel.app`) and does not send it back to `csdept2026.vercel.app` with 308.
2. **Completed locally:** `PENDING_PRODUCTION_HOST` now names `gvc-cs.vercel.app`. It remains excluded from `PRODUCTION_HOSTS` pending explicit domain ownership and Production assignment verification.
3. Only after that verification and approval, add the exact canonical production hostname to `PRODUCTION_HOSTS`. If `gvc-cs.vercel.app` is canonical, add exactly that value. If `csdept2026.vercel.app` continues serving login directly, either add it as a separate exact approved hostname or redirect it to the approved canonical host. Do not add wildcard hosts. Retain the existing exact host only if its ownership and production role are confirmed.
4. Enable/verify Email/Password and authorized domains in Firebase as described above. Verify the Auth users/mappings are ready through a separately approved migration/provisioning process; this task does not authorize or run that process.
5. Release only the reviewed Firebase Auth implementation after emulator and staging evidence below. The current checked-in Vercel configuration has no domain redirect and no `.vercel` project binding, so no local Vercel-file edit can itself correct the attached-domain redirect.

## Emulator and staging verification still required

The reported 45 passing tests are offline/mock tests, not Firebase integration proof. The previous report records Firebase CLI/emulators unavailable and says these runtime checks were not run. Before production release, run the existing synthetic-only Auth/Database emulator integration suite with project `demo-cs-dept-local` and loopback endpoints `127.0.0.1:9099` and `127.0.0.1:9000`:

- Synthetic Email/Password account sign-in succeeds; invalid credentials fail generically.
- Missing, invalid, mismatched, or disallowed `authUsers/<uid>` mappings do not produce a session and cause sign-out.
- Rules deny unauthenticated access and cross-student reads; the mapped user's permitted self-read and documented admin operations behave as intended.
- Browser login on localhost with explicit `?firebaseEnv=emulator` sends Auth and Database traffic only to loopback, never production.
- Session restore, logout, role routing, and downstream guarded pages work against synthetic fixtures.
- Staging test uses a separate approved Firebase project and synthetic accounts; verify provider, exact authorized origin, rules, and final Vercel hostname behavior there before release.
- Rehearse any account provisioning/migration only against synthetic emulator/staging data under a separately approved process. Do not run the production migration in this task.

## `beforeinstallprompt` warning

This is a separate PWA/browser capability signal and does not cause the Firebase host guard. The local [`pwa-client.js`](../../pwa-client.js#L105) listens for `beforeinstallprompt`, prevents its default behavior, stores the event, and opens it only after the user presses the install button. If that browser event is not fired, the page retains its browser-menu instruction; iOS has its own â€œAdd to Home Screenâ€ instruction. The event is not available in every browser and is emitted only when that browser decides the site can be installed, so its absence by itself does not establish a broken PWA. [MDN documents the event as limited availability and notes that it fires when the browser detects an installable PWA.](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeinstallprompt_event)

The install flow also depends on the existing secure-context service worker and manifest. The current manifest identity, start URL/scope, icon declarations, and service-worker offline/cache behavior are outside this login host fix and must remain unchanged. Diagnose any Chromium installability warning separately in DevTools' manifest/installability panel and check the manifest/icon/service-worker responses on the final canonical hostname. No PWA files need changing to fix this Firebase error; preserve the existing button, browser-menu fallback, iOS instructions, and user-approved service-worker update flow.

## Production deployment checklist

- [ ] Vercel owner verifies `gvc-cs.vercel.app` ownership and production-project assignment.
- [ ] Confirm redirect status and `Location` for both `gvc-cs.vercel.app` and `csdept2026.vercel.app`; record the final canonical hostname.
- [ ] Confirm Firebase project ID `cs-database-42dd0` and enabled Email/Password provider.
- [ ] Add only the approved exact production login hostname(s) to Firebase Auth Authorized domains and the source exact-host set; no wildcard.
- [x] Update the pending marker to `gvc-cs.vercel.app`; the candidate remains blocked until domain verification is complete.
- [ ] Verify Auth aliases and trusted UID mappings through an approved, protected process; do not use plaintext Realtime Database password authentication.
- [ ] Complete Auth Emulator rules/login tests and staging end-to-end checks with synthetic users/data.
- [ ] Inspect the release artifact and deployment commit to prove the Auth implementation is present and host selection fails closed on unapproved hosts.
- [ ] Confirm `database.rules.json`, `manifest.json`, icons, `sw.js`, offline behavior, and install UX are preserved; review any PWA warning separately.
- [ ] Obtain release-owner approval, then schedule a deployment and rollback plan. No deployment is included in this diagnosis.

## Local verification and limits

- Inspected the working-tree source, `HEAD` versions of `security.js` and `login.html`, `vercel.json`, `.firebaserc`, `firebase.json`, the repair report, manifest, service worker, and PWA client.
- Confirmed there is no `.vercel/project.json` in this checkout; public URL inspection could not retrieve the live pages/assets.
- No Firebase/Vercel dashboard was accessed, no production endpoint/account was queried, and no settings, rules, accounts, migration, deployment, or PWA source were changed.
- This report records the available evidence and remaining external confirmations; it does not claim a live-host or Firebase-console verification.

## Tests and actual results

Offline suite command:

```text
node --test tests/*.test.cjs
```

**Result: 46 passed, 0 failed.** This includes the new checks for pending candidate `gvc-cs.vercel.app` and an unrecognized Vercel preview hostname, both of which prove Firebase app initialization is never reached. These are offline/mock/static tests; they do not establish Firebase Emulator behavior.

Syntax command:

```powershell
Get-ChildItem -Recurse -File -Include *.js,*.cjs | ForEach-Object { node --check $_.FullName }
```

**Result: passed for all `.js` and `.cjs` files in the repository.** `git diff --check` also passed; Git printed only existing line-ending normalization warnings for `sw.js` and `tests/pwa.test.cjs`.

### Remaining emulator blockers

- Firebase CLI is unavailable in the environment.
- Auth Emulator port `127.0.0.1:9099`, Database Emulator port `127.0.0.1:9000`, and Emulator UI port `127.0.0.1:4000` are not listening.
- Consequently, `tests/auth-emulator.integration.cjs` was not run. Emulator sign-in, rules enforcement, and browser request routing remain unverified. Do not report emulator testing as passed.

When the CLI and local emulators are available, use the explicit demo project and environment values documented above in this report and `EXISTING_PWA_LOGIN_REPAIR_REPORT.md`. Do not use `.firebaserc`'s production default implicitly.

### Exact production approval requirements

1. A Vercel project owner must document successful ownership verification for `gvc-cs.vercel.app`, confirm it is attached to the intended existing project and Production deployment, and record the final redirect/canonical-host behavior. Until then, keep it outside `PRODUCTION_HOSTS`.
2. A code/release reviewer must approve adding only the verified canonical hostname as an exact `PRODUCTION_HOSTS` entry. Confirm the old domain's direct-service or redirect behavior. No wildcard or preview host may be approved.
3. A Firebase project administrator must confirm project `cs-database-42dd0`, Email/Password provider enablement, and exact authorized website domain(s) matching the final serving hostname. Production Auth accounts/mappings must be verified only through an independently approved protected process; this task accessed none.
4. The department/data owner must approve any needed production account migration/provisioning, protected backup and rollback plan. No migration or reset is authorized here; do not restore plaintext DB password authentication or weaken rules.
5. A release owner must review passing emulator and synthetic staging evidence, the exact release artifact/commit, PWA preservation, and deployment rollback plan before separately authorizing any production deployment.
