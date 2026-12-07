# Phase 6.1.1 — Production Safety Guards: Implementation Report

**Result:** Implemented environment isolation and emulator-only safety guards. No Firebase or Vercel deployment occurred. No Firebase network connection, migration, account operation, or production data access occurred.

## Firebase initialization inventory

| Location | Firebase use | Configuration / target after this change |
|---|---|---|
| `security.js` | Sole browser SDK initializer (`initializeApp`, `database`, and local `auth`) | Preserves the prior production configuration unchanged and selects it only for `computer-science-main.vercel.app`. `localhost` and `127.0.0.1` require explicit `?firebaseEnv=emulator` selection and route Auth/Realtime Database to loopback. Other hosts fail closed. |
| `login.html` | Loads Firebase compat SDK scripts used by `security.js` | Added the Auth compat SDK so the explicit local emulator setup can route Auth as well as Database. The existing login flow itself was not migrated. |
| `dashboard-secure.js` | Uses `CSAuth.initFirebase()` for `globalStudentDB` reads/writes | Inherits environment selection and fails closed outside an allowed target. |
| `insights-secure.js` | Uses `CSAuth.initFirebase()` for student and `publicStudentInsights` reads/writes | Inherits environment selection and fails closed outside an allowed target. |
| `forum.js` | Uses `CSAuth.initFirebase()` for forum reads/writes | Inherits environment selection and fails closed outside an allowed target. |
| `my-card.js` | Uses `CSAuth.initFirebase()` for student card reads/writes | Inherits environment selection and fails closed outside an allowed target. |
| Other HTML pages loading `security.js` | May read local session state; they do not declare another Firebase initializer | Share the single guarded initializer. No second browser config was found. |
| `scripts/migrate-auth.cjs` | Firebase Admin Auth and Realtime Database | Production constants and implicit Application Default Credentials were removed. The script now requires explicit local emulator environment values and validates them before requiring `firebase-admin`. |
| `.firebaserc` | Firebase CLI default project mapping | Still maps its default to production. It was intentionally not changed. Local emulator commands must specify `--project demo-cs-dept-local`. |
| `firebase.json` | Rules path and emulator configuration | Retains the current rules file and adds loopback Auth, Database, and UI emulator endpoints with `singleProjectMode`. |

The production project ID and Realtime Database URL remain in `security.js` exactly as before, so the existing production configuration is preserved. They are selected only on the known production hostname. The `database.rules.json` and `vercel.json` files were not changed.

## Migration utility guard behavior

`scripts/firebase-env-safety.cjs` validates all of the following before the migration utility can load Firebase Admin:

- `APP_ENV=local`.
- `FIREBASE_EMULATOR_MODE=true`.
- `FIREBASE_PROJECT_ID=demo-cs-dept-local`; production project ID is explicitly rejected.
- Auth emulator host is exactly `127.0.0.1:9099`.
- Database emulator host is exactly `127.0.0.1:9000`.
- Database URL is exactly the loopback emulator URL with the demo namespace.
- ADC/service credential and implicit Firebase/GCloud project override variables are absent.

The script reports its target environment and emulator endpoints without printing config secrets or record identifiers. It does not supply `applicationDefault()` or another credential provider. `--apply` additionally requires both the command flag `--confirm-emulator-project=demo-cs-dept-local` and `CS_ALLOW_EMULATOR_MIGRATION_WRITES=YES`. Missing or unsafe configuration exits before loading the Admin SDK. Error output for runtime failures is redacted.

The migration script was **not executed**. Tests launch it only with deliberately invalid or incomplete configuration to verify early rejection.

## Browser protection behavior

- Only the exact known production hostname selects the original production config.
- Loopback hosts select an emulator config only after `?firebaseEnv=emulator` is present. That explicit choice is stored in same-origin `sessionStorage` for subsequent page navigation. This value is only an emulator selector; it does not authorize a user or grant a role.
- Local mode requires both Auth and Database compat SDK emulator connectors; missing SDKs throw instead of continuing with a live configuration.
- An already initialized Firebase app with a different project ID is rejected.
- Preview and unknown hosts do not receive staging or production fallback; Firebase-dependent features fail closed until an approved environment is explicitly configured.
- `sw.js` cache version was incremented to expire old local cached scripts that contain the former unguarded initializer.

Local browser test URL after starting the configured emulators and a local static server:

```text
http://127.0.0.1:<local-server-port>/index.html?firebaseEnv=emulator
```

The emulator port configuration is explicit in `firebase.json`. Starting emulators still requires Firebase CLI to be available; no CLI or other dependency was installed in this task.

## Changed files

| File | Change and safety reason | Verification |
|---|---|---|
| `.gitignore` | Added exclusions for generated local environment files, emulator state/exports/logs, and nested service-account key filenames. Existing exclusions were retained. | Reviewed resulting patterns; no credentials or emulator data were created. |
| `firebase.json` | Added loopback-only Auth (`9099`), Realtime Database (`9000`), and Emulator UI (`4000`) configuration with single-project mode. Kept the rules path unchanged. | Parsed as JSON; values are fixed loopback/demo settings. Emulator was not started. |
| `login.html` | Added Firebase Auth compat SDK so emulator selection can connect Auth in addition to Database. | Static review; no login or remote call performed. |
| `package.json` | Added `test:safety` using Node’s built-in test runner; no packages or versions added. | `npm.cmd run test:safety` passed. `package-lock.json` did not need a dependency change. |
| `security.js` | Preserved production config but gated selection by known production hostname; requires explicit local emulator selection and connects both Firebase services to loopback. Rejects unknown hosts and mismatched existing apps. | Mocked browser tests cover production, local, missing selection, persistence, unknown host, and mismatched app cases. |
| `sw.js` | Incremented cache key from v9 to v10 so service worker activation replaces the older cached initializer on update. | Static review; no service worker registration/deployment performed. |
| `scripts/firebase-env-safety.cjs` | Added pure environment and `--apply` safety validation independent of Firebase packages. | Native unit tests cover required, forbidden, incomplete, and explicitly allowed configurations. |
| `scripts/migrate-auth.cjs` | Removed hardcoded production target and ADC initialization. Requires emulator-only config before importing Firebase Admin; requires dual confirmation for writes; redacts runtime errors and removes record-level log output. | Subprocess tests confirm invalid environment and unconfirmed `--apply` stop before Firebase Admin is loaded. The migration itself was not run. |
| `tests/firebase-safety.test.cjs` | Added 15 offline tests using mock environment objects, a mocked browser Firebase SDK, and rejection-only subprocess calls. | All 15 tests passed; no emulator or Firebase endpoint was contacted. |
| `PHASE_6_1_1_IMPLEMENTATION_REPORT.md` | This inventory and implementation record. | Content reviewed against source/config. |
| `PHASE_6_1_1_TEST_REPORT.md` | Test cases and results. | Matches the executed test output. |

## Configuration intentionally preserved

- `.firebaserc`: unchanged; production remains its current default mapping. No Firebase CLI command was run.
- `database.rules.json`: unchanged.
- `vercel.json`: unchanged; no Vercel command was run.
- Production Firebase web config in `security.js`: values unchanged, with a runtime host gate added around selection.
- No production credentials, student credentials, or student data were read, created, or modified.

## Scope boundary

This change does not implement Firebase Authentication login or migrate browser sessions. The existing legacy login remains a separate Phase 6 task. On local mode its database request is routed only to the emulator; success still depends on synthetic emulator fixtures and valid emulator Auth state. This phase does not start a migration or weaken database rules.
