# Phase 4 Firebase security setup

This project stays static and uses Firebase Authentication + Realtime Database. No Cloud Functions or paid server are required for this setup.

## Important: backup first

Before applying new rules, export the current Realtime Database JSON from Firebase Console. Do not import any file at the database root unless you intend to replace the whole database.

## 1. Enable Email/Password sign-in

In Firebase Console, open **Authentication → Sign-in method** and enable **Email/Password**.

The portal uses deterministic, non-mailbox sign-in aliases:
- Student: `gvazscs002@cs-database-42dd0.firebaseapp.com`
- Admin: `admin@cs-database-42dd0.firebaseapp.com`

Students still enter their registration number in the website. These aliases are internal Firebase Auth identifiers; they are not inboxes. Password resets therefore need an administrator to manage the Auth account in Firebase Console.

## 2. Import the private one-time invitation codes

Use the separate `enrollment-codes.json` file supplied with this implementation. In Realtime Database, select the `enrollmentCodes` node (create it if needed), then import the JSON object **at that node only**.

The file contains one private code for `ADMIN` and one per student registration number. Do not commit it to GitHub, publish it, or place it in a public website folder. Give each student only their own code. Keep the ADMIN code private.

## 3. Apply Realtime Database rules

The repository contains `database.rules.json`. You can paste its `rules` object into **Realtime Database → Rules**, or use Firebase CLI from the repository root:

```bash
firebase deploy --only database
```

The included `firebase.json` and `.firebaserc` point to project `cs-database-42dd0`.

These rules:
- Deny database access by default.
- Let a student read only their own `globalStudentDB/<regNo>` record.
- Let only an authenticated admin read/write the full student collection.
- Let authenticated portal users read published Insights data, but only admins change it.
- Keep the existing forum authenticated and restrict student posts/answers to the signed-in registration number.
- Allow a student to activate one Auth account only after the database rules validate that student's private invitation code.

## 4. Activate the administrator first

Open the website's Login page → **First time here? Activate your account**.

Enter:
- Registration number: `ADMIN`
- Invitation code: the private ADMIN code
- A new password of at least 10 characters

This creates a Firebase Authentication account and a trusted `authUsers/<uid>` mapping with the admin role. After it succeeds, the ADMIN invitation code is consumed.

## 5. Activate students

Give each student their own code from the private code file. Each student opens the same activation form, enters their registration number and invitation code, and chooses a password. The code is checked by Realtime Database Security Rules; it is never shipped in the site's JavaScript.

A student who already activated can use the normal login form. If an account was created but activation was interrupted, they can retry activation with the same registration number, password and code.

## 6. Publish semester insights

Import `publicStudentInsights` from the separate `public-insights-seed.json` file at the **publicStudentInsights node only**. It contains only names and SGPA values, without registration numbers. It can be edited later by the administrator in Firebase Console.

The website reads semester data from the authenticated database path and no longer embeds the roster/SGPA list in `insights.html`.

## 7. Remove legacy plaintext passwords

After all students and the admin have activated and tested sign-in:
1. Export another database backup.
2. In Firebase Console, remove the `password` child from every `globalStudentDB/<regNo>` record.
3. Confirm student and admin login still works.
4. Test one student's access to their own record, another student's record, the full `globalStudentDB` root, the forum, and Insights.

Do not remove the old password fields before users have activated unless you have another verified password migration plan.

## 8. Student profile photos

My Card stores a resized JPEG data URL directly inside that student's protected database record. This avoids a public image URL. Admins can select and replace the photo from the Manage Student Cards editor. A photo is not public unless database access rules are changed.

## 9. Verification checklist

- Unauthenticated REST read of `globalStudentDB` is denied.
- Student A can read `globalStudentDB/GVAZSCS001` only when that is their mapped registration number.
- Student A cannot read Student B's record or the full database root.
- A student cannot create or modify an `authUsers` role mapping after activation.
- Only the admin can read/write all student records and publish Insights changes.
- Unauthenticated requests cannot read or write forum, Insights or private profiles.

**Do not treat frontend redirects as security. Firebase Realtime Database rules are the enforcement boundary.** The web login and page gates are convenience layers around those rules.
