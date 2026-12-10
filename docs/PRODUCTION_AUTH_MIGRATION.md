# Production Firebase Auth migration

This utility is separate from the emulator-only migration scripts. It is restricted to the approved production project `cs-database-42dd0`. It discovers every child key under `globalStudentDB` matching the site's student registration format `GVAZSCS` followed by three digits, and includes `ADMIN` if that record exists. Unknown root-level keys stop the run for manual review rather than being silently skipped.

It creates missing Firebase Authentication email/password users using the existing registration aliases, creates trusted `authUsers/{uid}` mappings, and writes the same scrypt verifier format used by the production login broker. It does not modify student records or remove legacy password fields.

## Local setup (Windows PowerShell)

1. Work from a fresh clone of this repository. Keep the rotated service-account JSON outside the repository.
2. Install the Admin SDK locally without adding it to the app's dependencies:

   ```powershell
   npm install --no-save --package-lock=false firebase-admin
   ```

3. Set the environment for this one PowerShell session. Do not paste credentials into chat or commit them:

   ```powershell
   $env:APP_ENV = 'production-migration'
   $env:FIREBASE_PROJECT_ID = 'cs-database-42dd0'
   $env:FIREBASE_DATABASE_URL = 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app'
   $env:FIREBASE_SERVICE_ACCOUNT_JSON = Get-Content -Raw 'C:\path\to\rotated-service-account.json'
   $env:AUTH_RATE_LIMIT_HMAC_SECRET = 'the exact AUTH_RATE_LIMIT_HMAC_SECRET value configured in Vercel'
   ```

   If the deployed backend uses non-default `AUTH_SCRYPT_N`, `AUTH_SCRYPT_R`, `AUTH_SCRYPT_P`, or `AUTH_SCRYPT_KEYLEN`, set those same values in this shell too.

4. Run the dry-run first:

   ```powershell
   node scripts/migrate-production-auth.cjs
   ```

   It must list every discovered student registration key (plus `ADMIN` if present) and report the expected aliases and roles. The record count is determined from the live `globalStudentDB` node, not a hard-coded list. It stops before writes if an unexpected root-level key appears or any target record, password, mapping, or existing verifier is inconsistent. Resolve any reported conflict before continuing.

## Apply

Only after reviewing the dry-run output, run:

```powershell
$backup = Join-Path $env:USERPROFILE 'Documents\cs-auth-pre-migration.json'
node scripts/migrate-production-auth.cjs --apply --confirm-production-project=cs-database-42dd0 --backup=$backup --confirm-sensitive-backup
```

The script creates a new local backup before the first Firebase write. That backup includes the student database and therefore contains private student data and legacy plaintext passwords. Keep it encrypted/offline, restrict access, and never upload it to GitHub, Vercel, or this chat. The script refuses to overwrite an existing backup file.

The operation is idempotent for already-correct Auth users and mappings. It preflights every discovered student record before writing, but a network/API failure during the apply phase can leave a partially completed migration; rerunning after reviewing the resulting Auth users and mappings is safe for completed records.

## After migration

1. Test `ADMIN` (if present) and every discovered student registration number through the deployed portal.
2. Confirm each successful login resolves the expected role and student record.
3. Keep the legacy password fields until all accounts have been verified and a separate cleanup is approved.
4. Do not loosen Realtime Database rules to make login work. Review and secure the currently public rules as a separate change.

This script does not change Vercel environment variables, deploy the site, or alter Firebase Database rules.
