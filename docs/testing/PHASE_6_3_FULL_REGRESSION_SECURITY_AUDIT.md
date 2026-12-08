# Phase 6.3 — Full Regression and Security Audit

**Audit date:** 2026-12-09

**Scope:** Repository source, local tests, Firebase configuration/rules, and PWA implementation. No production service was contacted.

## Executive summary

The complete offline Node test suite passed (57/57), 24 JavaScript/CommonJS files passed syntax checks, and seven JSON configuration/manifest files parsed. Static review found the Firebase Auth flow relies on authenticated UID mappings, and database rules scope student reads and admin writes. PWA tests cover static-only caching, network-only navigation, offline fallback, and user-approved worker updates.

This is **not a production go-ahead**. The Firebase Emulator integration test could not run because neither emulator port was listening. No browser/device test was performed. The npm advisory service could not be reached, leaving dependency vulnerability status unknown. The candidate hostname remains intentionally blocked. Production Auth provider/domain configuration and UID mappings were not inspected.

## Tests and checks

| Check | Result |
| --- | --- |
| `node --test tests/*.test.cjs` | **Passed:** 57 tests, 0 failures, 0 skipped. These are local/offline tests. |
| `node --check` over `rg --files -g '*.js' -g '*.cjs'` | **Passed:** 24 files. |
| Parse `database.rules.json`, `firebase.json`, `.firebaserc`, `vercel.json`, `manifest.json`, `package.json`, `package-lock.json` | **Passed:** all 7 parsed. |
| `git diff --check` | **Passed:** no whitespace errors reported. Git printed line-ending conversion warnings for existing modified files. |
| `npm.cmd audit --json` | **Blocked/unverified:** npm could not reach `https://registry.npmjs.org/-/npm/v1/security/advisories/bulk`; no vulnerability result was returned. `node_modules` is absent. |
| Emulator integration `tests/auth-emulator.integration.cjs` | **Not run:** read-only port check found no listener at `127.0.0.1:9099` or `127.0.0.1:9000`. |
| Browser/device regression | **Not run:** no browser/device testing was performed in this audit. |
| Production build | **Not available:** `package.json` defines no build script; this is a static site. No Vercel build/deploy was attempted. |

## Security review

### Authentication, sessions, and protected pages

- `security.js` selects production Firebase only on the exact host `computer-science-main.vercel.app`. `gvc-cs.vercel.app` remains pending and blocked; the production hostname allowlist was not changed.
- Sign-in uses Firebase Auth email/password aliases, then reads `authUsers/<uid>` and derives the role from that trusted mapping. Missing/mismatched mappings are rejected and signed out. Session restoration repeats the mapping check. No password comparison against `globalStudentDB` or localStorage authorization fallback was found in the browser login/session flow.
- Dashboard, forum, insights, and my-card consumers call `CSAuth.requireAuth()`. Actual data access remains subject to Realtime Database rules; hiding/showing client UI is not the authorization boundary.
- Logout calls Firebase Auth `signOut()`. Error handling logs only an error code and redirects even if sign-out rejects; add a fault-injection test for that failure path before relying on logout behavior in browser/device release checks.
- Login throttling uses `sessionStorage` for five failed attempts and a five-minute lock. This is client-side UX friction and can be bypassed by clearing storage or using another browser; it is not an account-level brute-force control.

### Realtime Database rules

`firebase.json` points the emulator at `database.rules.json`. The rules require authentication and a UID mapping for `authUsers`; only a mapped admin can write mappings. `globalStudentDB` root reads and writes require an admin mapping, while student reads are limited to the registration number in the signed-in UID mapping. `publicStudentInsights` writes are admin-only; reads require any mapped account. The forum is readable to mapped users and has mapping-checked query/answer creation rules. No rule changes were made.

Static review cannot substitute for Firebase Emulator rule evaluation. The rule suite’s emulator run remains a staging prerequisite.

## Findings

### Medium — Forum create rules do not constrain the full record or posting volume

At `database.rules.json:23,26`, student query and answer writes verify mapped author, registration number, role, and a text length up to 1,000 characters. They do not validate a closed set of child fields, constrain other child values or total record size, or cap how many unique query/answer records one account can create. A crafted authenticated write may add arbitrary extra data and repeated writes can grow the forum tree. This is a storage/cost and content-abuse risk; no live exploit was attempted.

**Recommended remediation:** define allowed child fields and types/lengths, validate timestamp/record shape, and set an abuse-control strategy. Validate proposed rules in the local emulator with oversized-field, extra-field, repeated-write, and normal-user cases before any rules release.

### Medium — Forum admin controls do not follow the trusted role consistently

`forum.js:19` enables delete controls only when both `session.regNo === 'ADMIN'` and the trusted role is `admin`. Other application consumers use the trusted `admin` role; the synthetic admin fixture uses a valid `GVAZSCS###` registration identifier with role `admin`. Such a trusted admin can have admin dashboard access but no forum delete controls. The database rules still remain the authorization boundary, so this is a role-consistency/functional defect rather than a demonstrated access-control bypass.

**Recommended remediation:** base forum UI capability checks on the trusted role and add tests for an admin mapping whose registration identifier is not the special `ADMIN` alias.

### Low — Browser login lockout is not a security rate limit

`login.js:10-48` stores the attempt counter and lock expiry in tab-scoped `sessionStorage`. This can be bypassed and must not be treated as protection against credential guessing.

**Recommended remediation:** retain it only as user-facing friction; confirm account-level abuse controls, monitoring, and recovery expectations in the approved Firebase staging/production configuration review.

### Medium — Content Security Policy allows inline scripts and broad external sources

`vercel.json:89-90` includes `script-src 'unsafe-inline'` and broad Google/Firebase wildcards. The policy also has useful restrictions (`object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`), but inline-script allowance weakens XSS containment if an injection is introduced.

**Recommended remediation:** inventory inline scripts/handlers, migrate them to external scripts or nonce/hash policy, and narrow external sources to those actually required. Validate the resulting policy in a staging browser before rollout.

### Medium — Firebase CLI default project points at production

`.firebaserc:3` sets `cs-database-42dd0` as the default project. A future Firebase CLI command without an explicit project selection can therefore target production. This audit ran no Firebase CLI command and did not access that project.

**Recommended remediation:** require explicit reviewed project selection in release scripts/CI and add a guard that blocks production-targeting commands outside an approved release process. Keep emulator scripts’ existing exact-project and loopback checks.

### Low / confirmation required — Published insights are visible to every mapped user

`database.rules.json:16-18` allows any authenticated UID with an `authUsers` record to read `publicStudentInsights`. `insights-secure.js` publishes student names and SGPA values there from the admin interface. This may be the intended leaderboard, but it is a broad student-to-student disclosure relative to private `globalStudentDB` records.

**Recommended remediation:** confirm the department’s publication/consent policy and keep only approved fields in this subtree. The private student record tree remains separately protected by admin/own-record rules.

## Configuration, secrets, dependencies, and Git state

- The repository scan found no private-key block, service-account key, or literal synthetic password. `security.js` contains the Firebase browser `apiKey` and public project configuration; this is client configuration, not a server credential. Its production API-key restrictions were not inspected.
- The synthetic fixture scripts/tests are present in the working tree but are **untracked**, not committed. Tests generate passwords at runtime; helper passwords are runtime environment variables and are not printed. No account was created or removed.
- Several auth/security/PWA implementation files and phase reports were already modified or untracked when this audit began. Those changes remain uncommitted; this audit did not commit or push. This report is the only file added by Phase 6.3.
- `package.json` has one production dependency (`@vercel/analytics`) and no dev dependencies. The lockfile pins `@vercel/analytics` 2.0.1. Vulnerability status remains unknown because the registry audit endpoint was unreachable.
- `firebase.json` correctly selects `database.rules.json` for deployment/emulator configuration and defines local emulators. `.firebaserc`’s production default is an operational hazard noted above.

## PWA review

The existing manifest identity, start URL/scope, icons, shortcuts, offline page, and service-worker registration flow remain in place. `sw.js` precaches the offline page and an explicit public static allowlist; it skips Firebase origins, does not cache navigation responses, and falls back to `offline.html` on failed navigation. The update UI sends `SKIP_WAITING` only after the user selects “Reload to update,” then reloads after controller change. Automated PWA tests passed as part of the 57-test suite. Actual install prompts, offline behavior, and update activation were not exercised on a browser/device.

## Production blockers and staging requirements

Do not approve production deployment from this audit. Before approval:

1. Verify ownership and assignment of `gvc-cs.vercel.app`, confirm its actual redirect/canonical-host behavior, and document production assignment. It must remain blocked until then.
2. In a dedicated staging Firebase project, verify the Email/Password Auth provider, authorized domain, exact database URL/project, and Auth UID mapping procedure without using production accounts.
3. Start staging/local Auth and Database emulators with the intended rules and run `node tests/auth-emulator.integration.cjs`; record actual pass/fail and cleanup evidence.
4. Run synthetic browser checks for valid/invalid login, missing/mismatched mappings, refresh restoration, logout, student/admin routes, and network/console errors. Do not infer these results from mock tests.
5. Exercise forum validation and abuse cases against staging rules; resolve the forum schema/volume finding before accepting untrusted student writes.
6. Resolve the admin role/UI mismatch and confirm leaderboard publication policy.
7. Obtain a successful dependency advisory audit from a reachable registry, review CSP changes in staging, and document an explicit non-accidental deployment target/approval process.
8. Perform the final device PWA install/offline/update smoke test while preserving the existing app identity and user-approved update behavior.

## Files changed and safety confirmation

Phase 6.3 added only `docs/testing/PHASE_6_3_FULL_REGRESSION_SECURITY_AUDIT.md`; no application code, database rules, PWA files, Firebase settings, or Vercel settings were changed. No production data was accessed or modified. No migration, account provisioning, commit, push, or deployment occurred.
