# Phase 6.2.4 — Synthetic Browser Login Fixture

**Scope:** Local Firebase demo project only. No account was created or deleted during this phase. No production account, data, setting, rule, or endpoint was accessed; no deployment occurred.

## Root cause

The browser's `auth/invalid-login-credentials` is expected when using credentials from the successful integration test. That test creates a temporary account and deletes it in its `finally` block after the test completes. It also generates a fresh random registration number and password for each run, and does not print or preserve the password. Thus the alias is not a stable browser fixture and the prior test account no longer exists after a passing run.

This is not a browser alias mismatch or emulator endpoint mismatch:

- `security.js` maps an emulator registration number to `lowercase(regNo)@demo-cs-dept-local.test`.
- `tests/auth-emulator.integration.cjs` creates `${regNo.toLowerCase()}@demo-cs-dept-local.test` using the same registration number. The alias generation matches exactly.
- Both use project ID `demo-cs-dept-local`; the browser's explicit emulator mode connects Auth at `127.0.0.1:9099` and Database at `127.0.0.1:9000`.
- The integration test generates a fresh password internally, but the value is ephemeral and intentionally absent from output. Its cleanup deletes the Auth account after a successful test.

## Prepared repeatable fixture

Added [`scripts/synthetic-browser-fixture.cjs`](../../scripts/synthetic-browser-fixture.cjs). It prepares one fixed **synthetic student** fixture, if the developer explicitly runs its `create` action:

- Registration number: `GVAZSCS998` (synthetic test fixture only).
- Exact Auth alias: `gvazscs998@demo-cs-dept-local.test`.
- Role mapping: a synthetic `authUsers/<uid>` student mapping, plus a minimal `globalStudentDB/GVAZSCS998` record.
- Auth project: `demo-cs-dept-local`.
- Auth host: `127.0.0.1:9099`.
- Realtime Database instance: `demo-cs-dept-local-default-rtdb` on `127.0.0.1:9000`.

The helper requires explicit demo-project and loopback environment values, refuses existing data instead of overwriting it, and uses `access_token=owner` only for synthetic emulator fixture setup/cleanup. User sign-in uses the synthetic Firebase ID token. It does not accept endpoint overrides, and its HTTP requests reject redirects. The password is accepted only from `CS_SYNTHETIC_BROWSER_PASSWORD`; the helper never prints, stores, or logs that value. The fixture remains only in the local emulator until the `cleanup` action runs or the emulator is reset.

### Local password handling and browser use

Choose a unique synthetic password locally. Do not reuse a student password. In PowerShell, run the following in the project directory and enter the chosen password at the hidden prompt. Use the same prompt procedure for `create` and later `cleanup`; do not put the password in the command, shell history, a file, screenshot, or documentation.

```powershell
$secure = Read-Host 'Synthetic emulator password' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:FIREBASE_PROJECT_ID = 'demo-cs-dept-local'
  $env:GCLOUD_PROJECT = 'demo-cs-dept-local'
  $env:FIREBASE_EMULATOR_MODE = 'true'
  $env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
  $env:FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000'
  $env:FIREBASE_DATABASE_URL = 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb'
  $env:CS_SYNTHETIC_BROWSER_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  node scripts/synthetic-browser-fixture.cjs create
} finally {
  Remove-Item Env:CS_SYNTHETIC_BROWSER_PASSWORD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $secure.Dispose()
}
```

After an explicit create, open the existing `http://127.0.0.1:5500/login.html?firebaseEnv=emulator`, enter registration `GVAZSCS998`, and type the same locally chosen password into the password field. The console output includes the alias but never the password. Auth requests should remain on `127.0.0.1:9099`; Database requests should remain on `127.0.0.1:9000` and the configured demo instance.

## Cleanup procedure

1. Sign out of the browser session using the portal's existing logout control.
2. Run the same hidden-password PowerShell block, replacing `create` with `cleanup`.
3. The cleanup action signs into the exact synthetic alias and checks the signed-in UID mapping. If present, it must match the expected registration number, name, student role, and `testFixture` marker. A missing mapping is allowed so a partially completed cleanup can be retried for this exact fixed synthetic alias. A different mapping fails closed. It then deletes the mapping, synthetic student record, and Auth user.
4. The helper requires successful delete responses and reports completion without printing the password. Reload the browser page and confirm it is signed out. No browser storage clearing, reinstall, or PWA change is required.

## Verification and current status

- Inspected `security.js`, `login.js`, `tests/auth-emulator.integration.cjs`, and the previous repair/host/emulator reports.
- The integration test's successful path deletes the test Auth account and synthetic records in `finally`; its random credentials are not available for later browser use.
- The browser and integration alias patterns match, and the local project and emulator host values match.
- `node --check scripts/synthetic-browser-fixture.cjs` passed. No create or cleanup action was run. No additional account or record was created or deleted in this phase.
- Existing PWA files and configuration were not modified.

The fixture helper is prepared but not provisioned. The developer must explicitly run `create` against the running local demo emulators before using it in Chrome, then run `cleanup` afterward.
