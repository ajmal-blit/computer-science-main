# Deploy production Realtime Database rules

The repository intentionally keeps Firebase CLI's default project pointed at the local demo emulator. Do not change that default.

The browser portal's student dashboard, student cards, Insights, and forum reads depend on the Realtime Database rules in `database.rules.json`. The production login broker can authenticate successfully even when those browser-side database permissions have not yet been deployed.

## Before deployment

1. From the repository root, confirm `firebase.json` points to `database.rules.json`.
2. Confirm `.firebaserc` contains the explicit `production` alias for `cs-database-42dd0`.
3. Review the rules file. It keeps `serverPrivate` inaccessible to clients, limits student reads to their own record, grants full student-record access only to admins, and routes student forum writes through the authenticated server API.
4. Make sure the Firebase CLI is authenticated to the intended Google account.

## Deploy only the database rules

Run this from PowerShell in the repository root:

```powershell
firebase deploy --only database --project production
```

The explicit project alias is required. Do not omit `--project production`, because the default project is the local emulator.

This deploys only Realtime Database rules. It does not change student records, Firebase Authentication users, Vercel settings, or hosting.

## Verify

In Firebase Console, open Realtime Database → Rules and confirm the deployed rules match `database.rules.json`.

Then test:
- A student can read their own dashboard and card.
- A student cannot read another student's record or write directly to student records.
- An admin can load the student selector, assign/update tasks, and save student-card edits.
- A signed-in student can read the forum and submit a question or answer through the portal API.
- An admin can publish Insights and moderate forum content.

If a feature still fails after deployment, inspect the browser Console and Network panel for the exact Firebase error or API status. Do not loosen rules to silence a permission error.
