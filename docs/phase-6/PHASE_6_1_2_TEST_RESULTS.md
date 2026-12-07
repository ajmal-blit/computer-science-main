# Phase 6.1.2 — Test Results

## Summary

**Static checks:** completed. **Live emulator tests:** blocked because the reported loopback ports refused connections and the project ID could not be confirmed. **Tests passed:** only the static configuration checks identified below. No live Auth, Database, or browser emulator test is reported as passed.

## Live runtime attempt

The safety gate required confirming the running project's ID before any project-scoped request. The Emulator UI was unreachable and the Auth/Database ports had no listeners, so the project ID could not be established. Testing stopped without sending Auth, Database, browser, rules, or cleanup requests.

Observed local connection results:

```text
Get-NetTCPConnection -State Listen -LocalPort 9099,9000,4000: zero listeners
TCP 127.0.0.1:9099: ECONNREFUSED
TCP 127.0.0.1:9000: ECONNREFUSED
TCP 127.0.0.1:4000: ECONNREFUSED
GET http://127.0.0.1:4000/emulators: ECONNREFUSED
GET http://127.0.0.1:4000/: ECONNREFUSED
```

## Status by outcome

### Passed

- Static config has Auth and Realtime Database host values set to `127.0.0.1` on ports 9099 and 9000.
- Static browser code requires `?firebaseEnv=emulator` on loopback and maps that mode to `demo-cs-dept-local`, Auth `127.0.0.1:9099`, and Database `127.0.0.1:9000`.
- Static review confirms the project default in `.firebaserc` remains `cs-database-42dd0`; no Firebase command was run.

### Failed

- Local listener availability check: no process accepted connections on 9099, 9000, or 4000. This is a failed prerequisite check, not a failed Auth or Database API test.

### Blocked

- Running emulator project ID confirmation: Emulator UI was unreachable. The required demo-project identity could not be verified, so no project-scoped request was safe.
- Auth, Database, rules, browser routing, and cleanup tests: blocked by unavailable endpoints and unconfirmed active project ID.

### Not run

- Auth health, synthetic user creation/listing/deletion.
- Realtime Database synthetic write/read/delete and rules allow/deny behavior.
- Browser launch or local request capture.
- Emulator shutdown (not requested and prohibited).

## Executed checks

| Check | Observed result |
|---|---|
| Locate Firebase CLI and query version | `firebase` executable not found; version unavailable |
| Query Java version | Temurin OpenJDK `21.0.13` available |
| Query Node version | `v24.14.1` available |
| Inspect package/global npm components | `package.json` contains no Firebase CLI/SDK/Admin dependency; global npm package list is empty |
| Inspect Auth and Database emulator config | Auth `127.0.0.1:9099`, Database `127.0.0.1:9000`; passed static loopback check |
| Inspect project guard configuration | Browser and migration guard specify `demo-cs-dept-local`; `.firebaserc` default is production `cs-database-42dd0`; static finding |
| Enumerate local Auth/Database listener ports | No listener found on 9099 or 9000 |
| Recheck all reported Auth, Database and UI listeners | No listeners on 9099, 9000, or 4000; Node TCP connections returned `ECONNREFUSED` |
| Discover active project ID from Emulator UI | Blocked: UI port refused connections; project ID could not be confirmed |
| Inspect browser SDK order | `login.html` loads App, Auth, Database compat SDKs before `security.js`; passed static ordering check |
| Inspect browser emulator routing | Static source calls Auth `useEmulator` at `127.0.0.1:9099` and Database `useEmulator` at `127.0.0.1:9000` only after explicit local emulator selection |
| Inspect migration safety guard | Static source requires explicit local mode/demo project/loopback hosts and rejects implicit credentials; migration was not executed |

## Not run

- Firebase CLI version check (CLI unavailable).
- Auth or Realtime Database emulator startup (not attempted; user said they were already running and must not be restarted).
- Auth emulator health check or synthetic Auth request (safety gate: listener unavailable and project ID unconfirmed).
- Database health check, synthetic read/write, or rules behavior (same safety gate).
- Browser launch, browser SDK network request capture, or live localhost integration (same safety gate).
- Emulator cleanup (no synthetic records were created); emulator shutdown (no visible process to stop, and user prohibited stopping it).
- Migration, account, revocation, cleanup, deployment, or production-access operation.

## Safety result

No production endpoint was requested. Only loopback listener probes and Emulator UI GET attempts were made; all connections were refused. No Firebase Auth/Database operation, browser request, synthetic data creation, cleanup, migration, deployment, or process shutdown occurred. The running project ID is unconfirmed, and emulator integration has **not** been runtime verified and must not be marked accepted.
