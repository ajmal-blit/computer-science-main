# Firebase Authentication and private database setup

The website uses Firebase Authentication (Email/Password) plus Firebase Realtime Database. There is **no student sign-up or invitation-code activation feature**. Student accounts are provisioned manually by a department administrator in Firebase Console.

## 1. Back up the existing database

Before changing rules or records, export a JSON backup from Firebase Console → Realtime Database → Data. Keep the backup private.

## 2. Enable Email/Password authentication

In Firebase Console → Authentication → Sign-in method, enable **Email/Password**.

The login form asks for a registration number and password. The site converts the registration number to an internal Firebase Auth email alias:
- Student: `gvazscs002@cs-database-42dd0.firebaseapp.com`
- Admin: `admin@cs-database-42dd0.firebaseapp.com`

These are sign-in aliases, not mailbox addresses. Self-service email password reset is therefore not configured. An administrator must reset a password from Firebase Console.

## 3. Create the administrator account manually

1. In Authentication → Users, choose **Add user**.
2. Email: `admin@cs-database-42dd0.firebaseapp.com`.
3. Set a strong initial password and create the user.
4. Copy the new user's Firebase UID.
5. In Realtime Database → Data, create `authUsers/<ADMIN_UID>` with:
   ```json
   {
     "regNo": "ADMIN",
     "name": "Department Admin",
     "role": "admin"
   }
   ```
6. This initial mapping is entered directly by the administrator in Firebase Console. The Realtime Database rules intentionally do not allow users to create or promote their own role mapping.

## 4. Create each student account manually

For every student:
1. In Authentication → Users → Add user, create an Email/Password account.
2. Use the alias `<lowercase-registration-number>@cs-database-42dd0.firebaseapp.com`. For example, registration number `GVAZSCS002` becomes `gvazscs002@cs-database-42dd0.firebaseapp.com`.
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
6. Replace the example registration number and name with that student's actual values. Keep `role` as `student`.

Only the administrator should create these accounts and mappings. Never let a student choose their own role or registration number mapping. Create one separate Auth account for each registration number.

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

## 7. Move away from old plaintext passwords

The former login checked passwords stored in `globalStudentDB` and exposed local fallback credentials. The new login does not read those fields. Manually provision Firebase Auth accounts for the administrator and each student, test sign-in, and only then remove the old `password` fields from the Realtime Database backup/live records.

Do not delete old password data until the administrator has confirmed that every required Firebase Auth account exists and can sign in. Never copy old plaintext passwords into source files.

## 8. Student card photos

My Card compresses an image and stores the result inside the student's protected `globalStudentDB/<regNo>` record. The profile photo is not published as a public URL. Only the mapped student can read their own record; the admin can edit all cards.

## 9. Test security before merging

Use Firebase Rules Playground or the Firebase Emulator:
- No-auth user cannot read `globalStudentDB`, `authUsers`, forum or Insights.
- Student A can read only their own `globalStudentDB/<regNo>` node.
- Student A cannot read another student's node, the full database root or other users' auth mappings.
- A student cannot create/update/delete an `authUsers` mapping or change their own role.
- Admin can read/update all student records, maintain mappings and publish Insights.
- Student forum posts and answers must include the authenticated user's mapped registration number.

**Frontend redirects are not the security boundary. Firebase Authentication and Realtime Database rules enforce private access.** Do not deploy real private profile data until the administrator has completed account provisioning and applied/tested these rules.
