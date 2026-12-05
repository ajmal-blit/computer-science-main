# Firebase security and legacy login compatibility

## Current Phase 4 login mode

The login page currently uses the legacy registration-number + password flow. It reads the student's record from `globalStudentDB/<REGNO>`, compares the stored `password` in the browser, and creates an expiring browser session. Firebase Authentication accounts and the account-migration script are not used by this login flow.

**Important:** this is a compatibility choice, not secure authentication. A browser-side session can be forged, and storing plaintext passwords in Realtime Database is unsafe. Do not use this method for sensitive/private records in production.

## Database rules compatibility warning

The Phase 4 `database.rules.json` file is written for Firebase Authentication and trusted `authUsers/<UID>` mappings. It will block the unauthenticated legacy login request. **Do not deploy those rules while using legacy login.**

Making the legacy login work with unauthenticated database reads requires loosening Realtime Database rules. That can expose student records and plaintext passwords to anyone who can access the database. Do not solve the login issue by enabling public read access to the whole `globalStudentDB` tree.

## Recommended secure production path

1. Move passwords out of `globalStudentDB` and use Firebase Authentication.
2. Provision student accounts through an administrator-controlled process; no student self-signup or invitation-code activation.
3. Store each user's registration number and role in a trusted server-managed mapping/custom claim.
4. Enforce per-student reads and admin-only writes with Realtime Database rules.
5. Test rules with unauthenticated, student A, student B and admin identities.
6. Protect private photos with Storage rules or another server-enforced access control.

Static files on Vercel are still directly accessible by URL unless protected separately. Frontend login gates alone do not make HTML files private.
