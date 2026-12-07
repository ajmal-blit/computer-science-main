> **Current deployment warning — read before following this document:** The active Phase 4 website uses the legacy registration-number/password login because the department chose to keep the old login method. It does **not** currently use Firebase Authentication. The migration steps below describe a future migration path only. Do not enable Firebase Email/Password, run `scripts/migrate-auth.cjs`, or deploy `database.rules.json` as part of the current setup without first planning and testing a deliberate authentication migration. Those steps can break the current login. See [Phase 6.1.1 implementation report](PHASE_6_1_1_IMPLEMENTATION_REPORT.md) for the current compatibility and security limitations.

---

# Firebase Authentication and private database setup

The website uses Firebase Authentication (Email/Password) plus Firebase Realtime Database. There is **no student sign-up, self-enrollment, or invitation-code activation feature**. Student accounts are provisioned by the department administrator.

## 1. Back up the existing database

Before changing rules or records, export a JSON backup from Firebase Console → Realtime Database → Data. Keep the backup private.

## 2. Enable Email/Password authentication

In Firebase Console → Authentication → Sign-in method, enable **Email/Password**.

The login form asks for a registration number and password. The site converts the registration number to an internal Firebase Auth email alias:
- Student: `gvazscs002@cs-database-42dd0.firebaseapp.com`
- Admin: `admin@cs-database-42dd0.firebaseapp.com`

These are sign-in aliases, not mailbox addresses. Self-service email password reset is therefore not configured. An administrator must reset a password from Firebase Console.

## 3. Migrate existing student passwords (recommended)

The repository includes `scripts/migrate-auth.cjs`, a one-time local script that creates Firebase Authentication accounts from the existing `globalStudentDB/<regNo>.password` values and creates trusted role mappings. Students can continue using their existing passwords; they do not activate or register accounts themselves.

Run it only from a trusted administrator's computer:

1. Back up Realtime Database.
2. In Firebase Console → Project settings → Service accounts, generate a Firebase Admin SDK private key. Store it **outside this repository**.
3. Install the migration dependency locally without changing the website's package manifest:
   ```bash
   npm install --no-save --package-lock=false firebase-admin
   ```
4. Set the credential path. Windows PowerShell:
   ```powershell
   $env:GOOGLE_APPLICATION_CREDENTIALS="C:\secure\cs-firebase-admin.json"
   ```
   macOS/Linux:
   ```bash
   export GOOGLE_APPLICATION_CREDENTIALS="/secure/cs-firebase-admin.json"
   ```
5. Run a dry run first:
   ```bash
   node scripts/migrate-auth.cjs
   ```
6. Check the account list and skipped records. Then apply:
   ```bash
   node scripts/migrate-auth.cjs --apply
   ```
7. Test the admin account and several student accounts using their registration numbers and previous passwords.

The script never prints passwords. Records without a legacy password or with a password shorter than Firebase's minimum are skipped and must be provisioned manually. Existing Auth accounts are reused; their passwords are not overwritten.

After all accounts have been tested successfully, remove the old plaintext password fields:
```bash
node scripts/migrate-auth.cjs --apply --remove-legacy-passwords
```
Keep the service-account key private and delete it from the computer when the migration is complete. Do not upload or commit it. The repository's `.gitignore` excludes common Firebase key and backup filenames.

## 4. Manual account provisioning (for skipped/new students)

For any account not handled by the migration script:
1. In Authentication → Users → Add user, create an Email/Password account.
2. Use the alias `<lowercase-registration-number>@cs-database-42dd0.firebaseapp.com`. For example, `GVAZSCS002` becomes `gvazscs002@cs-database-42dd0.firebaseapp.com`.
3. Set a temporary password and communicate it privately to that student.
4. Copy the account's Firebase UID.
5. In Realtime Database → Data, create `authUsers/<STUDENT_UID>`:
   ```json
   {
     "regNo": "GVAZSCS002",
     "name": "Student Name",
     "role": "student"
   }
   ```
6. Replace the example registration number and name with the actual values. Keep `role` as `student`.

Create the administrator account similarly using `admin@cs-database-42dd0.firebaseapp.com`, then create its mapping:
```json
{
  "regNo": "ADMIN",
  "name": "Department Admin",
  "role": "admin"
}
```
Only the administrator should create these accounts and mappings. Never let a student choose their own role or registration-number mapping. The first admin mapping must be added directly in Firebase Console before the app rules can recognise the administrator.

## 5. Apply Realtime Database rules

The repository contains `database.rules.json`. Paste its `rules` object into Firebase Console → Realtime Database → Rules. Alternatively, from the project root, use Firebase CLI:

```bash
firebase deploy --only database
```

The included `firebase.json` and `.firebaserc` target Firebase project `cs-database-42dd0`.

The rules:
- Deny unlisted paths by default.
- Let a student read only their own `globalStudentDB/<regNo>` record.
- Let only an authenticated admin read or edit the entire student collection.
- Let only an admin create or modify trusted `authUsers` role mappings.
- Let authenticated portal accounts read published Insights, while only admins can write them.
- Keep the existing forum available only to authenticated accounts and bind student submissions to their mapped registration number.
- Contain no enrollment-code or self-registration endpoints.

## 6. Publish semester insights

The Insights page reads from `publicStudentInsights` after authentication. Add records in Firebase Console at that node using this structure:

```json
{
  "semester1": [
    { "name": "Student Name", "sgpa": 9.286 }
  ],
  "semester2": [
    { "name": "Student Name", "sgpa": 8.524 }
  ]
}
```

Add one object per student to each array. Use only names and SGPA values here; do not place registration numbers, ages, photos, passwords, or other private profile information in Insights.

## 7. Student card photos

My Card compresses a selected image and stores the result inside the student's protected `globalStudentDB/<regNo>` record. The profile photo is not published as a public URL. Only the mapped student can read their own record; the admin can edit all cards.

## 8. Test security before merging

Use Firebase Rules Playground or the Firebase Emulator:
- No-auth user cannot read `globalStudentDB`, `authUsers`, forum or Insights.
- Student A can read only their own `globalStudentDB/<regNo>` node.
- Student A cannot read another student's node, the full database root or other users' auth mappings.
- A student cannot create/update/delete an `authUsers` mapping or change their own role.
- Admin can read/update all student records, maintain mappings and publish Insights.
- Student forum posts and answers must include the authenticated user's mapped registration number.

**Frontend redirects are not the security boundary. Firebase Authentication and Realtime Database rules enforce private access.** Do not publish real private profile data until accounts are provisioned and the rules have been applied and tested.
