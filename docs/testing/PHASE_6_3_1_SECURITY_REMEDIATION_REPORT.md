# Phase 6.3.1 — Security Remediation Report

**Date:** 2026-12-09

**Authority:** `docs/testing/PHASE_6_3_FULL_REGRESSION_SECURITY_AUDIT.md`

## Summary

Three findings were remediated locally: Firebase CLI now defaults to the demo emulator project; forum admin UI capability follows the trusted UID-mapped role; and inline scripts/handlers were migrated before tightening the script CSP. Forum database rules, student-data visibility, and login abuse enforcement remain unchanged because each requires data, policy, or platform decisions that are unavailable or prohibited in this phase.

No production Firebase service was accessed. No production settings/data, database rules, Auth accounts, or Vercel settings were changed. No deployment, migration, commit, or push occurred.

## Findings and changes, in requested order

### 1. Firebase CLI production default — resolved locally

**Root cause:** `.firebaserc` selected `cs-database-42dd0` as the implicit Firebase CLI project, so a CLI command without a project argument could target production.

**Change:** `.firebaserc` now defaults to `demo-cs-dept-local`. `firebase.json` continues to bind Realtime Database to `database.rules.json` and emulator services to loopback. A regression test fails if the default reverts to the production project.

Explicit CLI project flags can still select another project; release automation must continue to require a reviewed, explicit target.

### 2. Forum rules, record shape, and volume — not changed pending evidence and policy

**Root cause:** `database.rules.json` checks mapped author, registration number, role, and a 1,000-character `text`, but does not close the record schema, constrain every field, or limit how many unique query/answer records an account can create.

**Data model inspected:** `forum.js` writes query and answer objects with `author`, `role`, `text`, `timestamp`, and `regNo`; answers are nested under `cs_department_forum_queries_global/<queryId>/answers/<answerId>`. Query IDs and answer IDs are Firebase `push()` keys. The integration test has no forum fixtures. This establishes the current client shape, but it does not establish the shape of historical stored records.

**Decision and evidence needed:** production records were not accessed, as required. Before adding validators, provide a sanitized staging snapshot or representative legacy schema (without student content) and confirm whether legacy records must remain writable/replyable. Define a product-approved query/reply quota and time window. Realtime Database rules cannot securely count repeated client-selected push paths or trust client timestamps for a rate window; a trusted write service would be required for that limit. No rules were weakened or modified.

**Staging tests required:** allow a normal current-format query/reply; deny missing or forged author/role/regNo, oversized text, extra fields, and invalid timestamp; verify legacy records remain usable or are explicitly archived; measure repeated-post behavior and cleanup.

### 3. Admin authorization — resolved in the forum UI

**Root cause:** `forum.js` required both trusted `role === 'admin'` and `regNo === 'ADMIN'`, although `CSAuth` obtains role from `authUsers/<uid>` and other admin consumers use that trusted role. This hid forum admin controls for a valid admin mapping with another supported registration identifier.

**Change:** forum admin controls now derive their UI capability only from the session role created from the trusted UID mapping. Realtime Database rules remain the enforcement boundary and were not changed. A regression test signs in with a synthetic admin mapping using `GVAZSCS997` and verifies the forum uses role only.

### 4. Student names and SGPA visibility — decision required

**Observed behavior:** `publicStudentInsights` is readable by any authenticated UID with an `authUsers` mapping. `insights-secure.js` deliberately publishes student names and SGPA there for the student leaderboard; writes are admin-only. Private `globalStudentDB` records remain admin-readable and student-own-record-readable under the existing rules.

**Decision needed:** confirm whether all mapped students and teachers may see named SGPA values, or whether access should be admin-only, student-own-only, or anonymized. No read permissions or published data paths were changed pending that department privacy decision.

### 5. Login abuse protection — backend/platform decision required

**Root cause:** the current five-attempt/five-minute lock uses browser `sessionStorage` and can be bypassed; no trusted backend or Functions configuration exists in this repository. The UI lock remains only a usability delay and is not represented as security enforcement.

**Recommended staging design:** evaluate an Identity Platform `beforeSignIn` blocking function with a server-maintained, bounded attempt policy and privacy-conscious key/retention rules. Blocking functions require upgrading Firebase Authentication to Identity Platform; Firebase documents that the trigger runs after credentials are verified and before the ID token is returned ([Identity Platform blocking functions](https://cloud.google.com/identity-platform/docs/blocking-functions)). This is a platform/cost/operations decision and was not implemented or enabled. Keep the existing direct Firebase Auth client architecture until a staging design is approved and tested.

### 6. Content Security Policy — script policy hardened after dependency inventory

**Root cause:** `script-src` permitted inline execution and broad external script hosts. Inventory found eight inline auth-pending scripts, three inline event handlers, and external script tags only from `www.gstatic.com`. Google Fonts are loaded as styles/fonts; Firebase API traffic uses the existing `connect-src` directives. Numerous inline styles remain in the pages and offline fallback.

**Changes:**

- Moved the auth-pending state to the HTML root element. Pages with an existing auth-guarded controller retain that flow; `c-programs.html`, `events.html`, `hope.html`, and `resources.html` use the new same-origin `auth-page-guard.js`.
- Replaced the dashboard inline task handler with a listener in `dashboard-secure.js`.
- Removed the PWA install button inline handler; the existing `pwa-client.js` listener continues to call `installPWA()`.
- Replaced the offline retry inline handler with a native GET form submission.
- Changed `script-src` to `'self' https://www.gstatic.com`, removing `'unsafe-inline'` and unused external script wildcards. `style-src 'unsafe-inline'` remains because inline style declarations are still present. Firebase `connect-src`, fonts, manifest, icons, service worker, cache policy, and app identity were left intact.

Static regression tests verify no inline scripts/handlers remain, declared external script hosts match the policy, protected pages still gate content on trusted auth, and PWA install/update/offline source flows remain present. Browser CSP/auth tests are still required in staging; no browser test was performed. In particular, validate Firebase Auth helper/iframe behavior under the deployed CSP before release.

## Tests and actual results

- `node --test tests/*.test.cjs` — **64 passed, 0 failed, 0 skipped**.
- Focused auth/safety/PWA/remediation tests — **36 passed, 0 failed**.
- `node --check` over all `*.js` and `*.cjs` files — **26 passed**.
- JSON parse checks for database rules, Firebase/Vercel config, manifest, package manifest, and lockfile — **7 passed**.
- `git diff --check` — **passed**; Git emitted line-ending conversion warnings for working-tree files.
- Emulator integration/rule execution — **not run**. Read-only checks found no listener on `127.0.0.1:9099` or `127.0.0.1:9000`.
- Browser/device tests — **not run**. Source tests do not establish actual Firebase/CSP behavior in a browser.
- No dependency audit or production build was run in this phase; the prior audit recorded npm registry unavailability and the static project has no build script.

## Staging requirements and production blockers

1. Start local or dedicated staging Auth and Database emulators with the intended rules. Run `node tests/auth-emulator.integration.cjs` and add/execute forum negative authorization and schema cases before changing rules.
2. Validate actual sanitized legacy forum record shapes and decide query/reply limits and whether a trusted backend write path is approved.
3. Obtain the department decision on named SGPA audience and update rules only after the audience is approved.
4. Approve the Identity Platform upgrade, quota policy, storage/retention, and outage behavior before implementing server-side sign-in abuse controls. Test synthetic accounts only.
5. Serve the static app with the proposed Vercel headers in a staging environment. Check Firebase Auth, login/session restore/logout, font/script loading, offline retry, install prompt, and update approval for CSP violations.
6. Preserve the candidate production hostname block until ownership and assignment verification is documented. Production provider/domain setup and existing UID mappings remain unverified and must be reviewed through an approved production process.
7. Require explicit reviewed project selection for any release command despite the safe local Firebase CLI default.

Production deployment remains blocked until these items are resolved and reviewed. No real student or administrator accounts were used.

## Files changed in this phase

- Firebase CLI safety: `.firebaserc`, `tests/firebase-safety.test.cjs`.
- Role-driven forum UI: `forum.js`, `tests/auth-login.test.cjs`.
- Inline script migration/CSP: `auth-page-guard.js`, `dashboard-secure.js`, `vercel.json`, `c-programs.html`, `dashboard.html`, `download.html`, `events.html`, `forum.html`, `hope.html`, `insights.html`, `my-card.html`, `offline.html`, `resources.html`.
- Regression coverage: `tests/security-remediation.test.cjs`.
- Report: `docs/testing/PHASE_6_3_1_SECURITY_REMEDIATION_REPORT.md`.

The existing `manifest.json`, icons, `sw.js`, PWA identity, Firebase production configuration, database rules, and Vercel project/domain settings were not changed. No production data or settings were accessed or modified. No deployment occurred.
