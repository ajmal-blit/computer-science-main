# Firebase security: required before treating student cards as private

The Phase 4 page adds a login gate and limits its interface to the signed-in student's record, with an admin-only editing interface. **This is not sufficient to secure student records by itself.** The current site uses a custom browser-side session and a database password lookup. A visitor can alter browser storage or call the Realtime Database directly if its rules allow it.

Before publishing student photos, ages, registration numbers or other personal data:
1. Migrate sign-in to Firebase Authentication (email/password or another supported provider); do not store plaintext passwords under `globalStudentDB`.
2. Store each user's immutable registration number and role in trusted Firebase Authentication custom claims (set only by a trusted Admin SDK environment), or use a server-verified role mapping.
3. Require authenticated requests in Realtime Database rules. Students may read only `globalStudentDB/<their-reg-number>`; only trusted admins may read/update all student records. Deny public reads and writes by default.
4. Protect any uploaded photos with Firebase Storage rules that enforce the same identity/role policy. Avoid public image URLs for private student photos.
5. Test rules using the Firebase Emulator or Rules Playground with unauthenticated, student A, student B and admin identities.

The current custom login flow is retained for compatibility in this visual/feature pass. Do not represent the My Card feature as production-secure until the server-enforced rules and Firebase Authentication migration above are complete. Static files and direct asset URLs also remain public unless separately protected.
