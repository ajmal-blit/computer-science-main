# Phase 6.3.3 â€” Firebase Emulator Verification Report

**Date:** 2026-12-09
**Scope:** Local offline and source verification only. The Firebase Auth and Realtime Database Emulator integration suite was not executed because the required emulators were unavailable.

## Executive summary

The complete offline suite passed **65/65**. JavaScript/CommonJS syntax checks passed for **26 files**, all **7** selected JSON files parsed, and `git diff --check` passed (Git emitted only line-ending conversion warnings).

At verification time, neither `127.0.0.1:9099` nor `127.0.0.1:9000` had a listening process. The Firebase CLI was not available on PATH. Therefore no emulator permission result is reported as observed: forum, student Auth/Database, and admin Auth/Database integration checks remain blocked.

Static review confirms `.firebaserc` defaults to `demo-cs-dept-local`, `firebase.json` loads `database.rules.json` and pins the Auth and Database emulators to the required loopback ports, and the integration harness requires the exact demo project, namespace URL, loopback endpoints, and emulator mode. The harness exercises synthetic student Auth and record permissions, but it does **not** exercise admin Auth. Its nested-answer negative case also has forged top-level identity fields, so that request cannot isolate whether a valid query write can carry nested answers.

## Environment and configuration evidence

- `.firebaserc`: default project is `demo-cs-dept-local`.
- `firebase.json`: database rules file is `database.rules.json`; Auth emulator is `127.0.0.1:9099`; Database emulator is `127.0.0.1:9000`; single-project mode is enabled.
- Integration harness: hard-codes project `demo-cs-dept-local`, namespace `demo-cs-dept-local-default-rtdb`, and those exact endpoints. It rejects unexpected project, database URL, emulator mode, and implicit cloud credential/project overrides before network calls.
- Availability check: port 9099 **not listening**; port 9000 **not listening**; `firebase` CLI command **not found**.
- No emulator command was run, so no database instance or ruleset was loaded during this verification. Static configuration points the emulator to `database.rules.json`, but this was not confirmed by an emulator startup log.

## Test results

| Check | Result | Evidence |
|---|---|---|
| `node --test tests/*.test.cjs` | **Passed, 65/65** | 65 tests passed; 0 failed, skipped, or cancelled. Includes safe CLI default, auth/browser logic, security checks, PWA checks, and synthetic admin fixture unit tests. |
| JavaScript/CommonJS syntax | **Passed, 26 files** | `node --check` run for every `*.js` and `*.cjs` returned success. |
| JSON validation | **Passed, 7 files** | `database.rules.json`, `firebase.json`, `.firebaserc`, `vercel.json`, `manifest.json`, `package.json`, and `package-lock.json` parsed. |
| `git diff --check` | **Passed** | No whitespace errors; Git printed line-ending conversion warnings for existing modified files. |
| Firebase CLI default | **Passed offline test** | Automated safety test verifies Firebase CLI default project remains `demo-cs-dept-local`. `.firebaserc` agrees. |
| `tests/auth-emulator.integration.cjs` | **Blocked; not run** | Auth and Database emulator ports were both unavailable and Firebase CLI was not found. No mocked result was substituted. |
| Emulator student Auth and record authorization | **Blocked; not run** | The harness would create temporary synthetic student identities and records only after strict preflight, but no emulator was available. |
| Emulator admin authentication and authorization | **Not covered; not run** | The integration harness provisions two synthetic student identities, not an admin. Unit tests cover synthetic admin fixture safeguards and browser role behavior, not admin Auth Emulator sign-in or admin database access. |
| Forum authorization and validation cases | **Blocked; not run** | The prepared cases in the integration harness were not sent to an emulator. Expected outcomes below are test expectations/static analysis, not observed responses. |

## Allowed and denied operations

No emulator operations were observed in this phase. The following describes what the prepared tests expect and what source review predicts from the currently checked-in rules; it is not a substitute for emulator results.

| Operation | Prepared expectation | Static review of current rules |
|---|---|---|
| Mapped student reads own `globalStudentDB/<regNo>` | Allow | Rule permits mapped matching `regNo`. |
| Mapped student reads another student's record | Deny | Rule only grants the matching registration path to a non-admin. |
| Mapped student creates a valid new forum query or answer | Allow | Query and answer grants check trusted mapping identity/role and text length. |
| Unauthenticated forum reads and writes | Deny | Forum root read requires an authenticated UID mapping; forum writes require Auth and mapping checks. |
| Forged author, role, or registration number on a direct query/answer write | Deny | Direct write conditions compare these fields to the authenticated UID mapping. |
| Query/answer text over 1,000 characters | Deny | Current write conditions enforce the text length limit. |
| Mapped student edits/deletes an existing query, or another user's answer | Deny | Student grants require `!data.exists()`; existing records are not student-writable. |
| Mapped student creates a valid answer under a nonexistent query | Expected deny in test | **Likely allowed by current rule:** answer child grant does not check that its parent query exists. |
| Extra fields or non-string timestamp | Expected deny in test | **Likely allowed by current rules:** no closed record schema or timestamp validation exists. |
| Initial query containing nested answers | Expected deny in test | **Potentially allowed by current rules:** query-level `.write` applies to the new query subtree and does not reject an `answers` child. The existing test is inconclusive because it also forges the query's top-level author and registration number, which independently causes denial. |
| Admin forum update/delete and admin student reads | Not covered by emulator harness | Rules grant broad access when the trusted UID mapping has role `admin`; no emulator admin identity was used to validate this behavior. |

The current rules still do not enforce per-user posting-volume limits. The forum report's required sanitized legacy schema evidence and policy decision for a trusted write service remain outstanding.

## Emulator test coverage and gaps

`tests/auth-emulator.integration.cjs` includes synthetic student registration/sign-in, trusted UID mapping and student-record authorization, valid forum query and answer creation, unauthenticated forum read/write attempts, forged identity fields, oversized text, extra fields, invalid timestamp types, orphan answer creation, and student query/answer edit/delete attempts. Requests are explicitly constructed against the fixed loopback endpoints, and the harness scopes fixture cleanup to its generated synthetic IDs.

The admin portion is incomplete for this objective: the integration harness does not sign in a synthetic admin or assert admin-only database access. The admin fixture script and unit tests do not establish an actual Auth Emulator integration result. A later emulator run must add or separately execute admin sign-in, mapped admin reads, and admin-only writes/updates/deletes using synthetic data, with collision checks and cleanup.

The nested-answer test should be corrected before relying on its result: send a query whose top-level five fields all match the authenticated student's trusted mapping and whose only invalid element is a nested forged `answers` object. With the current parent `.write` grant, static review predicts that this may return HTTP 200 and create nested data; only the emulator can confirm actual behavior. Keep the orphan-answer request as an independent test and verify it targets a query ID confirmed absent immediately before the request.

## Exact PowerShell commands to start and run locally

The CLI is not currently installed or on PATH. If needed, install Firebase CLI in the developer environment first (this does not change this repository):

```powershell
npm install --global firebase-tools
```

Terminal 1 â€” start only the approved local emulators from the project directory:

```powershell
Set-Location C:\dev\computer-science-main
firebase emulators:start --only auth,database --project demo-cs-dept-local
```

Terminal 2 â€” set the exact test environment and run the real synthetic integration harness:

```powershell
Set-Location C:\dev\computer-science-main
Remove-Item Env:GOOGLE_APPLICATION_CREDENTIALS, Env:GOOGLE_CLOUD_PROJECT, Env:FIREBASE_CONFIG, Env:FIREBASE_TOKEN -ErrorAction SilentlyContinue
$env:FIREBASE_PROJECT_ID = 'demo-cs-dept-local'
$env:GCLOUD_PROJECT = 'demo-cs-dept-local'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
$env:FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000'
$env:FIREBASE_DATABASE_URL = 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb'
$env:FIREBASE_EMULATOR_MODE = 'true'
node tests/auth-emulator.integration.cjs
```

The harness creates only temporary synthetic emulator Auth users and database fixtures after its collision checks, then removes only fixture-owned paths and accounts. Do not set a production project, remote database URL, credential file, Firebase token, or cloud project override.

## Unresolved rule weaknesses and production blockers

1. **Nested answers:** query-level creation may allow arbitrary nested answers; current integration case does not isolate this behavior.
2. **Orphan answers:** answer rule does not require an existing parent query.
3. **Record validation:** extra fields and timestamps are not validated; direct writes bind identity fields and text size only.
4. **Posting volume:** no trusted rate/volume enforcement exists. A server-timed trusted write path requires policy and architecture approval.
5. **Admin integration:** no emulator verification of admin sign-in, trusted admin mapping, or admin permissions has been completed.
6. **Legacy compatibility:** historical forum schema has not been established. Do not tighten rules until sanitized staging schema evidence and compatibility decisions are available.
7. **Emulator evidence:** no actual allow/deny statuses or response bodies are available. Complete the emulator run and fix/validate the nested test before using its results for production approval.
8. **Production readiness:** this report does not approve production rules or deployment. Prior requirements in the Phase 6.3.1/6.3.2 reports remain, including staging browser verification and unresolved forum schema/volume policy. Student name and SGPA visibility was not changed.

## Change and safety record

Only this report was created for Phase 6.3.3. No Firebase rules, Auth settings, student data, production settings, PWA assets, or deployment configuration were changed. No production service or account was accessed, no real account was created, no migration or deployment was run, and no commit or push occurred.

