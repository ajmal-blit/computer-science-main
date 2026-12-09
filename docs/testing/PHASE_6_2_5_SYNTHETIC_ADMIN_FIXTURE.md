# Phase 6.2.5 — Synthetic Admin Authentication Fixture

## Scope and safety

This is preparation for local emulator testing only. The fixture helper and its tests were added, but **no admin fixture was created or cleaned up**. This is not production provisioning. No production account, data, Firebase setting, or database rule was accessed or changed, and nothing was deployed.

## Existing application contract

The login validator accepts the special registration value `ADMIN` or a value matching `GVAZSCS` plus three digits. The suggested `GVAZSADMIN998` does not match that validator. This fixture therefore uses the unused synthetic identifier `GVAZSCS997`, separate from the student fixture identifier `GVAZSCS998`.

The existing emulator alias convention is `<lowercase-registration-number>@demo-cs-dept-local.test`; the admin alias is `gvazscs997@demo-cs-dept-local.test`. After Firebase Auth signs in, the application trusts the role only from `authUsers/<uid>`. The accepted role is the exact lowercase value `admin`; login routes this role to `dashboard.html`, whose guard requires the trusted admin session. The dashboard reads the `globalStudentDB` root, which the existing rules authorize using that UID mapping. It does not require an additional student record for the synthetic registration number.

The fixture mapping contains `regNo`, `name`, `role`, and a `testFixture` marker used to verify ownership during cleanup. The helper creates only the Auth account and this UID mapping. It refuses an occupied `authUsers` registration mapping or `globalStudentDB/GVAZSCS997` path. Cleanup also refuses if that student path contains data and never deletes it.

## Exact emulator configuration

The helper requires all of these exact values before making requests:

| Setting | Required value |
| --- | --- |
| Project ID and `GCLOUD_PROJECT` | `demo-cs-dept-local` |
| Emulator mode | `FIREBASE_EMULATOR_MODE=true` |
| Auth Emulator | `127.0.0.1:9099` |
| Realtime Database Emulator | `127.0.0.1:9000` |
| Database URL / namespace | `http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb` |

The helper uses fixed loopback URLs, rejects unexpected endpoints and implicit credential/project overrides, and refuses redirects. `CS_SYNTHETIC_ADMIN_PASSWORD` is required at runtime and must be a unique synthetic password. The value is not embedded in the helper, printed, logged, or written to disk.

## Explicit local commands

From PowerShell, set the required emulator variables and prompt for the password without echoing it. Run `create` only when intentionally preparing the local fixture; use the same password prompt later for `cleanup`. The commands below are instructions only; neither action was run in this phase.

```powershell
$secureAdminPassword = Read-Host 'Synthetic emulator password' -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureAdminPassword)
try {
  $env:FIREBASE_PROJECT_ID = 'demo-cs-dept-local'
  $env:GCLOUD_PROJECT = 'demo-cs-dept-local'
  $env:FIREBASE_EMULATOR_MODE = 'true'
  $env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
  $env:FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000'
  $env:FIREBASE_DATABASE_URL = 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb'
  $env:CS_SYNTHETIC_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  node scripts/synthetic-admin-browser-fixture.cjs create
  # Later, use the same prompt and environment assignment with:
  # node scripts/synthetic-admin-browser-fixture.cjs cleanup
} finally {
  Remove-Item Env:CS_SYNTHETIC_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  $secureAdminPassword.Dispose()
}
```

The create command prints only `GVAZSCS997` and a success message. Enter that registration identifier and the same locally chosen password in the existing emulator login page. Cleanup signs into the exact alias, verifies the UID mapping fields and marker, confirms the fixture registration path is empty, then deletes only that UID mapping and Auth account. If the mapping or path differs, cleanup stops without deleting. The helper does not automatically run either action when imported.

## Verification results

- Syntax checks passed for `scripts/synthetic-admin-browser-fixture.cjs`, `tests/synthetic-admin-fixture.test.cjs`, `security.js`, and `login.js`.
- Focused command `node --test tests/synthetic-admin-fixture.test.cjs tests/auth-login.test.cjs tests/firebase-safety.test.cjs`: **35 passed, 0 failed**.
- Full offline command `node --test tests/*.test.cjs`: **57 passed, 0 failed**. This includes PWA manifest, service worker cache/offline behavior, and user-approved update-flow checks.
- Admin fixture tests exercise exact emulator acceptance, production project/database URL rejection, incorrect emulator endpoint rejection, existing Auth identity and database path refusal, password redaction, mismatched/unrelated cleanup refusal, and cleanup targeting only the verified mapping and Auth identity.
- Emulator integration test: **not run**. Read-only listener checks found no process listening on `127.0.0.1:9099` or `127.0.0.1:9000`, so the emulators were unavailable. No emulator integration pass is claimed.
- Browser login/dashboard test: **pending**. No fixture was provisioned and no browser test was performed.
- Database rules, PWA identity/assets/service worker, and production settings were not modified in this phase. No deployment occurred.

## Files created in this phase

- `scripts/synthetic-admin-browser-fixture.cjs` — explicit emulator-only create/cleanup helper.
- `tests/synthetic-admin-fixture.test.cjs` — mocked safety and ownership tests; performs no Firebase requests.
- `docs/testing/PHASE_6_2_5_SYNTHETIC_ADMIN_FIXTURE.md` — this report.

The helper is prepared for a developer to run explicitly against the local demo emulators. It does not create a real administrator account and must never be used for production provisioning.
