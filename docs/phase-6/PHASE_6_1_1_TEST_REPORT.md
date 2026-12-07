# Phase 6.1.1 — Safety Test Report

**Result:** Passed — 15 tests, 0 failures.

## Commands run

```text
node --test tests/firebase-safety.test.cjs
npm.cmd run test:safety
node --check security.js
node --check scripts/migrate-auth.cjs
node --check scripts/firebase-env-safety.cjs
node --check tests/firebase-safety.test.cjs
```

`firebase.json` and `package.json` also parsed successfully as JSON. The PowerShell `npm` shim initially refused execution under the host execution policy; the Windows `npm.cmd` entry point ran the same test script successfully.

## Test cases

| Test | Result |
|---|---|
| Reject production Firebase project ID in local migration guard | Pass |
| Reject missing or non-local `APP_ENV` | Pass |
| Reject missing emulator marker, missing Auth emulator, and non-loopback Database emulator | Pass |
| Reject production, arbitrary remote, and mismatched-namespace Database URLs | Pass |
| Accept complete explicit demo-project emulator configuration | Pass |
| Reject ADC/service credential and implicit Firebase/GCloud project override variables | Pass |
| Require both emulator project confirmation and write opt-in for `--apply` | Pass |
| Reject migration subprocess with missing environment before Firebase Admin loads | Pass |
| Reject migration `--apply` without confirmation before Firebase Admin loads | Pass |
| Browser Firebase fails closed on localhost without explicit emulator selection | Pass |
| Explicit local browser selection routes Auth and Database to loopback emulators | Pass |
| Explicit browser selection persists across same-origin page navigation | Pass |
| Browser Firebase rejects non-production, non-loopback preview hosts | Pass |
| Known production origin selects the unchanged production config and no emulator | Pass |
| Reject an already initialized production Firebase app on localhost | Pass |

## Isolation statement

Tests use synthetic configuration objects and a mocked browser Firebase SDK. The two migration subprocess tests exit during environment validation, before `firebase-admin` is imported. No Firebase SDK request, emulator process, production read/write, Firebase deployment, Vercel build, or Vercel deployment occurred.

## Verification limits

- The Firebase Emulator Suite was not started, so actual SDK-to-emulator connectivity and deployed rule behavior have not been exercised.
- The migration utility was not run. `firebase-admin` is not installed by this change, and no dependency was installed.
- Vercel Preview behavior was not tested; there is no approved staging config or Vercel environment setup in the repository.
- Production behavior was not tested. The known production hostname configuration is verified only by a mock unit test against the unchanged config values in source.

## Acceptance status

- Local migration utility rejects production, missing environment, missing emulator settings, production DB URL, implicit credentials, and unconfirmed writes: **Pass by unit/subprocess tests**.
- Browser local mode requires explicit emulator selection and has no production fallback on local/unknown hosts: **Pass by mocked browser tests**.
- Emulator configuration is explicit and loopback-bound: **Pass by source/config inspection**.
- Existing production project mapping and Firebase web config are preserved: **Pass by diff/source inspection**.
- All safety tests pass: **Pass (15/15)**.
- Firebase/Vercel deployments and production data operations: **None performed**.
