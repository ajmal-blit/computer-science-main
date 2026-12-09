# Phase 6.3.2 — Forum and Login Security Report

**Date:** 2026-12-09

**Scope:** Local source inspection and emulator-only test preparation. The explicit decision to retain current `publicStudentInsights` name/SGPA visibility was honored; no related data path or permission was changed.

## Executive summary

The current forum rules prevent unauthenticated access and prevent mapped students from changing/deleting an existing post. They bind direct query/answer author, role, and registration number fields to the authenticated UID mapping. However, the rules do not validate complete record shape or timestamps, and a student’s permission to create a new query applies at the parent query node. That can permit nested answer data on the initial query write without evaluating the answer child rule. The `limitToLast(100)` client query is not a database read limit. No forum rules were changed because historical stored records were unavailable and emulator testing could not run.

The emulator integration test now contains synthetic forum allow/deny cases for queries and answers, including forgery, invalid fields, oversized text, and edit/delete attempts. It was not executed: Auth port 9099 and Database port 9000 were not listening. The offline suite passed 64/64. No Firebase account or record was created during this phase.

The existing browser throttle remains client-side UX only. Identity Platform blocking functions run after credential verification, so they cannot count failed-password guesses. The report proposes platform-level Identity Toolkit quotas for aggregate request protection and describes the separate platform/architecture decision required for per-account enforcement.

## Forum model and access review

**Path:** `cs_department_forum_queries_global`.

The current client (`forum.js`) writes:

- Query: `cs_department_forum_queries_global/<push-id>` with `author`, `role`, `text`, `timestamp`, and `regNo`.
- Answer: `cs_department_forum_queries_global/<query-push-id>/answers/<push-id>` with the same five fields.
- `author` and `regNo` come from the trusted session mapping; `role` is rendered as `Student`, `Teacher`, or `Admin`; `text` is cleaned to at most 1,000 characters; `timestamp` is a browser-generated locale string.

This is the current client shape only. The existing emulator integration test had no forum fixtures, and production data was not accessed. Historical shape compatibility is therefore unknown.

### Current rule behavior

- `.read` on the forum root requires an authenticated UID with an `authUsers/<uid>` mapping. Anonymous read and write attempts should be denied.
- Any mapped account can read the entire forum root. The client’s `limitToLast(100)` is a query/display choice, not a rule-enforced limit.
- A mapped non-admin may create a query only at a nonexistent `$queryId`, with `regNo` and `author` equal to the mapping, role matching the mapped role (`Teacher` for teacher, otherwise `Student`), and string `text` of at most 1,000 characters.
- A mapped non-admin may create an answer only at a nonexistent answer ID with those same identity checks and text length limit.
- The answer-child rule does not verify that its parent query already exists. A valid mapped user may therefore be able to create an orphan answer path under a nonexistent query ID.
- Those checks do not validate `timestamp`, reject unknown fields, constrain arbitrary nested children, or impose a posting count/time limit.
- The query-level `.write` grant applies to the complete new query object. Since it does not reject an `answers` child, a user may be able to include nested answers in the initial query write, bypassing the more specific answer-child checks. This is a static rules finding; the emulator case was added but not run.
- Once a query or answer exists, `!data.exists()` prevents student edits/deletes, including edits/deletes by the original author. Admin-role mappings can write at the query node and therefore update/delete any forum query or nested answer. Database rules, rather than the forum UI, authorize these operations.
- Direct query creation rules bind `author`, `role`, and `regNo`; direct answer creation rules do the same. Direct writes do not bind or validate `timestamp`. Extra child fields remain possible because there are no closed-schema `.validate` rules.

### Emulator test cases added

`tests/auth-emulator.integration.cjs` now prepares two temporary synthetic student identities and exercises:

- Valid authenticated query and answer creation.
- Authenticated forum-root read and denied unauthenticated root/record reads and writes.
- Forged query and answer author, role, and registration number.
- Query and answer text over 1,000 characters.
- Unexpected query/answer fields and invalid timestamp types.
- A forged nested answer included in initial query creation.
- Answer creation under a nonexistent query ID.
- Cross-user and original-author query edit/delete attempts, plus cross-user answer edit/delete attempts.

Every generated database path is collision-checked before writes. Cleanup targets only query IDs generated for that test invocation and the two synthetic Auth identities/mappings. The integration harness now also requires exact project, Auth/Database loopback endpoints, emulator mode, and the exact demo database URL; implicit cloud credential/project overrides are rejected.

The test was **not run** because neither emulator port was listening. With the current rules, timestamp, extra-field, and nested-answer expected-denial cases are likely to reveal permits; this is a static expectation, not an observed emulator result. The harness aggregates these violations and cleans its own fixtures before reporting a failure.

## Forum remediation and required staging evidence

No rule changes were made. Adding `$other` validators or tightening object validation without examining the historical data could block replies/updates on existing records or reject a legitimate legacy shape. Before rule changes:

1. Provide a sanitized staging export or representative legacy forum schema. Remove all names, registration numbers, text, and other student content; retain only field names, types, nesting, and key patterns.
2. Confirm the allowed stored schema and whether old records are retained, normalized, archived, or deleted before strict validation.
3. Run the new integration cases against the current rules to capture actual behavior, then add proposed validators and rerun positive/negative tests against staging fixtures.
4. Keep admin capabilities as mapped-role-only and ensure student writes cannot exploit a parent grant to inject nested children.

## Posting-volume enforcement

There is no trusted per-user forum quota. Realtime Database rules cannot securely count a user’s writes across arbitrary client-selected `push()` keys or trust a browser timestamp as a rate clock. A meaningful per-user limit requires a trusted write service and a rules change that prevents direct student writes to the forum path; the service would verify the Firebase ID token, read the trusted UID mapping, validate the five-field model, enforce a server-timed quota, and write using the Admin SDK. That changes the current direct-write architecture and needs a product decision on quota, error behavior, moderation, and deployment operations. No backend was created.

## Login abuse protection proposal

### Current flow and limitation

`security.js` calls Firebase `signInWithEmailAndPassword` directly from the browser. `login.js` counts failures in `sessionStorage`; clearing storage, changing browser, or sending the Auth request directly bypasses it. This is only a client-side pause and is not security enforcement.

### Compatible first step: managed service quota

Firebase’s security checklist recommends tightening the `identitytoolkit.googleapis.com` endpoint quota for managed email/password Auth and enabling email-enumeration protection ([Firebase security checklist](https://firebase.google.com/support/guides/security-checklist), [Firebase API-key guidance](https://firebase.google.com/docs/projects/api-keys)). These are server-side project controls compatible with the current `signInWithEmailAndPassword` flow. They enforce an aggregate project request budget, not a per-account failed-attempt counter. Set staging thresholds from measured legitimate peak traffic with headroom, monitor throttling, and define a reviewed recovery/increase procedure; an overly low project quota can deny login to every user.

### Identity Platform blocking functions: useful but insufficient alone

Identity Platform `beforeSignIn` runs after credentials are verified and before the token is returned. It can enforce successful-sign-in policy or additional risk checks, but invalid-password requests do not reach a successful sign-in trigger. It therefore cannot serve as the failed-password counter by itself ([blocking function event timing](https://cloud.google.com/identity-platform/docs/blocking-functions)). Blocking functions require upgrading Firebase Authentication to Firebase Authentication with Identity Platform. The documented function response window is seven seconds; enforcement outage/failure can interrupt sign-in, so the plan must choose and test fail-closed behavior and provide monitoring/rollback.

### Per-account policy decision and architecture limit

Candidate staging policy for a future trusted broker (for evaluation only, not approved): start by measuring a threshold of five failed checks for a pseudonymous account within a rolling 15-minute window, then apply progressive delay/cool-off capped at 15 minutes instead of a permanent or long account lock that an attacker could use to deny service to a known student. Evaluate a separate network-level budget against synthetic traffic from shared-NAT clients; do not set its production value until the College’s NAT behavior and normal peak are measured. The department must approve thresholds and windows after staging tests.

Use an HMAC of the normalized registration alias for account buckets, a truncated or HMACed network identifier for network buckets, short TTLs (for example, one day or less), and no raw password or full identifier in logs. Avoid storing request bodies. Exact retention and privacy review are decisions still required.

The current SDK sends credentials directly to Identity Toolkit, so an application-owned counter cannot see failed attempts unless every credential check is mediated by a trusted service and direct bypass is addressed. A custom broker/custom-token redesign would change how the existing Firebase Auth password accounts are verified and must be designed without a plaintext-password database fallback. No such redesign is approved. Decisions needed: whether to accept aggregate Identity Toolkit quotas as the near-term control, whether to upgrade to Identity Platform, and whether the department will fund and operate a broker for per-account limits.

### Cost and operations

Identity Platform has usage-based MAU pricing/tiers for email users, while Cloud Functions/Cloud Run execution and deployment/build artifacts may add usage charges. Firebase Cloud Functions requires the Blaze billing plan even though applicable free quotas exist; set budgets/alerts and estimate with actual usage before enabling anything ([Identity Platform pricing](https://cloud.google.com/identity-platform/pricing), [Cloud Functions quotas and billing prerequisites](https://firebase.google.com/docs/functions/quotas), [Cloud Run pricing](https://cloud.google.com/run/pricing)). No billing plan, provider, quota, or production Auth setting was inspected or modified.

## CSP staging browser checklist

Phase 6.3.1 changed `script-src` to `'self' https://www.gstatic.com`, removed inline script/handler usage, and retained inline styles and broad Firebase `connect-src`. Do not add a host to the policy solely to silence a console message. For each violation, capture the blocked URL, directive, initiating page/script, and whether the dependency is expected; then choose the narrowest required source and rerun the same case. Do not test against production accounts.

Use a dedicated staging build with synthetic accounts and staging Firebase, or a local server that applies the exact Vercel headers while targeting only the approved demo emulators. Current local host guards do not select a remote staging Firebase project automatically; do not bypass those guards. Check:

1. Student login using synthetic credentials; confirm Auth requests use the intended staging/emulator endpoint and mapping reads use the matching database.
2. Admin login using a synthetic admin UID mapping; confirm trusted role routing and admin dashboard load.
3. Reload/session restoration for both roles; verify there are no stale client-side role or localStorage authorization paths.
4. Logout and subsequent protected-page redirect; verify Firebase Auth state is cleared.
5. Firebase Auth helper/iframe behavior. Record any blocked frame URL and directive; current policy has no explicit `frame-src`, so determine whether the password flow actually uses a helper frame before adding a narrowly scoped source.
6. Dashboard data read/write paths under student and admin accounts; inspect CSP console messages and failed network requests.
7. Forum query and answer creation, read, validation failures, and denied edit/delete cases; compare requests with emulator rule results.
8. Google Fonts stylesheet/font requests and all external script requests. Current HTML script tags use `www.gstatic.com`; investigate any other dynamic script request before modifying `script-src`.
9. Offline navigation fallback and retry with network disabled/restored; confirm the service worker still returns the existing offline page and stores no private pages/data.
10. PWA install prompt through the existing user gesture, then dismiss/accept behavior. Do not force installation or reset browser storage.
11. Service-worker update prompt: choose “Later” and verify no activation/reload; then test “Reload to update” with an actual waiting worker and verify activation/reload occurs only after approval.
12. Confirm manifest identity, icons, offline assets, and service-worker cache/update behavior match the existing installed application.

No browser/CSP check was performed in this phase.

## Test results

- `node --test tests/*.test.cjs`: **65 passed, 0 failed, 0 skipped**. These are offline/unit/static tests; they do not exercise Firebase security rules.
- `node --check` over all JavaScript/CommonJS files: **26 passed**, including the extended emulator integration script.
- JSON parse for `database.rules.json`, `firebase.json`, `.firebaserc`, `vercel.json`, `manifest.json`, `package.json`, and `package-lock.json`: **7 passed**.
- `git diff --check`: **passed**; Git emitted line-ending conversion warnings for pre-existing working-tree files.
- Firebase Emulator integration tests: **blocked/not run**. Current port check: Auth `127.0.0.1:9099` listening: **false**; Database `127.0.0.1:9000` listening: **false**. No accounts or database fixtures were created.
- Browser/CSP tests: **not run**.

## Decisions and production blockers

- Sanitized legacy forum schema and retention/normalization plan are required before adding record validators.
- Department-approved forum posting quotas and approval to route student writes through a trusted backend are required before volume enforcement.
- Choose between aggregate Identity Toolkit quotas (compatible, project-wide) and a larger broker/custom-token redesign (per-account enforcement, changes current Auth architecture). Decide Identity Platform upgrade, billing, thresholds, retention, failure policy, and owner/on-call responsibilities.
- Run the forum emulator tests and CSP checklist in staging. Do not interpret the 64 offline tests as emulator/browser verification.
- No production rules, Auth settings, student data, or Vercel deployment settings were changed. Production deployment remains out of scope and blocked pending the prior host-ownership and provider/domain checks.

## Files changed in Phase 6.3.2

- `tests/auth-emulator.integration.cjs` — exact emulator environment guard and synthetic forum authorization/shape test cases. The test was syntax-checked but not run because emulators were unavailable.
- `docs/testing/PHASE_6_3_2_FORUM_LOGIN_SECURITY_REPORT.md` — this report.

`database.rules.json`, `forum.js`, `security.js`, `login.js`, CSP, PWA assets, manifest, and service worker were not changed in this phase. No production access/change, synthetic fixture creation, deployment, commit, or push occurred.
