# Phase 6.1.2 — Firebase Emulator Integration Verification

**Outcome: Runtime verification blocked at the safety gate.** Static configuration checks passed, but no listeners were available on the three reported loopback ports, so the active emulator project ID could not be confirmed. Per the safety requirement, no Auth, Database, browser, or rules requests were attempted. Firebase CLI is also unavailable. No live emulator test is claimed as passed.

## Live runtime attempt (2026-12-07)

The user reported active emulators on ports 9099, 9000, and 4000. Local checks found no TCP listeners on any of those ports. Connections to all three loopback endpoints were refused, including the Emulator UI project-discovery endpoint. The project ID therefore **could not be safely established**. Testing stopped here as required.

Commands and observed evidence:

```powershell
$ports = 9099,9000,4000
foreach($p in $ports) {
  $ls = @(Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue)
  [pscustomobject]@{Port=$p; Addresses=(($ls.LocalAddress | Sort-Object -Unique) -join ','); Count=$ls.Count}
}
```

Observed counts: `9099: 0`, `9000: 0`, `4000: 0`.

The direct local TCP probe used Node's `node:net` to connect to each `127.0.0.1:<port>` with a 1.5-second timeout. Results:

```text
9099 ECONNREFUSED
9000 ECONNREFUSED
4000 ECONNREFUSED
```

Local HTTP GETs to `http://127.0.0.1:4000/emulators` and `http://127.0.0.1:4000/` also returned `ECONNREFUSED`. No request was made to Auth or Database. No emulator was stopped or restarted.

## Safety boundary

- No Firebase CLI command, emulator process, migration, revocation, cleanup, or deployment was run.
- No production Firebase endpoint was contacted. The only checks performed were local filesystem/configuration inspection, executable discovery, and local listener enumeration.
- No real credentials or student data were used. No Firebase or Vercel configuration was modified.
- Java is installed (Eclipse Temurin OpenJDK 21.0.13); Node is installed (v24.14.1). Firebase CLI is missing. No package installation was attempted.

## Static configuration checks — passed

| Check | Evidence | Result |
|---|---|---|
| Auth emulator endpoint | `firebase.json`: host `127.0.0.1`, port `9099` | Pass: explicitly loopback-bound |
| Realtime Database emulator endpoint | `firebase.json`: host `127.0.0.1`, port `9000` | Pass: explicitly loopback-bound |
| Emulator UI endpoint | `firebase.json`: enabled at `127.0.0.1:4000` | Pass: explicitly loopback-bound; not requested for startup |
| Single project mode | `firebase.json`: `singleProjectMode: true` | Pass |
| Emulator project selection | `security.js` and `scripts/firebase-env-safety.cjs`: `demo-cs-dept-local` | Pass: demo ID configured in app/migration guard |
| Production project default | `.firebaserc`: `default` remains `cs-database-42dd0` | Preserved. Any future emulator CLI invocation must explicitly set `--project demo-cs-dept-local`; no CLI invocation was made. |
| Migration target checks | `scripts/firebase-env-safety.cjs` requires explicit local mode, demo project, both loopback emulator hosts, and exact local Database URL; rejects credentials/project override variables | Static review only. Migration utility was not executed. |
| Rule file selection | `firebase.json` references `database.rules.json` | Static review only; rules were not changed or evaluated by an emulator. |
| Required packages | `package.json` declares no Firebase CLI, Firebase client SDK, or Firebase Admin dependency | CLI/emulator components are not provided by repository dependencies. Browser pages load Firebase compat SDKs from the Firebase CDN. |
| Git exclusions | `.gitignore` excludes emulator state, exports, diagnostics, environment files, and service-account files | Static review; no emulator state or credentials created. |

The `.firebaserc` default is still production. This is safe only when emulator commands always specify the demo project explicitly. There was no emulator command in this verification because the CLI prerequisite is absent.

## Prerequisite and endpoint availability

- `Get-Command firebase` found no Firebase CLI executable; global npm package listing was empty.
- Java 21 is available. Java alone does not provide the Firebase Emulator Suite.
- No listeners were found on local Auth port `9099` or Database port `9000` at verification time.
- The Firebase Emulator Suite components are therefore **not confirmed available** in this environment. No emulator binary or cache was found by the checked local directory probes.

## Runtime verification status

| Requested runtime check | Result |
|---|---|
| Start only Auth and Realtime Database with explicit demo project | Not run: Firebase CLI missing |
| Verify emulator startup is isolated from production | Not dynamically verifiable without startup; the safe intended command must include `--project demo-cs-dept-local` |
| Auth emulator health/connectivity | Not run: no emulator listener |
| Database emulator health/connectivity | Not run: no emulator listener |
| Browser Firebase selection on localhost | Static code path confirms `?firebaseEnv=emulator` is required and the environment resolves to `demo-cs-dept-local`; live browser execution not run |
| Browser Auth request to local Auth endpoint | Static code calls `firebase.auth().useEmulator('http://127.0.0.1:9099')`; no request was made |
| Browser Database request to local Database endpoint | Static code calls `database.useEmulator('127.0.0.1', 9000)`; no request was made |
| Synthetic Auth/Database data and rule checks | Not run; no emulators available |
| Clean shutdown | Not applicable; this verification started no processes |

`login.html` loads Firebase App, Auth, and Database compat SDKs before `security.js`. Static inspection therefore confirms the browser has the SDK APIs that the local selection path expects on that page. This does not establish that the CDN scripts load successfully or that requests reach a running emulator. `index.html` loads App and Database SDKs but not Auth; the shared initializer throws in emulator mode if a caller requires Auth without the Auth compat SDK. No browser was launched.

## Safe continuation command

After an administrator or developer installs/configures Firebase CLI outside this verification, the bounded startup command should be run from the repository root with the demo project explicitly selected:

```text
firebase emulators:start --only auth,database --project demo-cs-dept-local
```

This command was **not run**. It should be followed by local health checks on `127.0.0.1:9099` and `127.0.0.1:9000`, synthetic-only Auth and Database operations, a browser test at `http://127.0.0.1:<static-server-port>/login.html?firebaseEnv=emulator`, and a clean Ctrl+C shutdown. Before doing so, verify the CLI version and inspect its startup output for the explicit demo project and loopback bind addresses. Do not omit `--project`, because the checked-in CLI default remains production.

## Conclusion

Static safety configuration is consistent with the Phase 6.1.1 reports: Auth and Database are configured on loopback ports, browser local selection is explicit, and the migration environment guard requires demo-only emulator endpoints. Runtime acceptance remains **blocked** because the claimed emulator listeners were not reachable and the active project ID could not be established. Firebase CLI is also unavailable. No claim is made for live Auth/Database connectivity, loaded emulator rules, browser network routing, synthetic record cleanup, or emulator shutdown. The user-owned emulator process was not touched; no process was visible at the reported ports during this check.
