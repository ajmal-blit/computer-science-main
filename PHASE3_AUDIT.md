# CS Department Phase 3 — Audit & Upgrade Notes

Audit date: 2026-11-30
Repository: https://github.com/ajmal-blit/computer-science-main
Working branch: phase3/audit-and-insights-fixes

## Scope and safety
This is an initial source audit, not a full penetration test or production acceptance test. No production deployment was performed. Existing student records and authentication were not migrated or overwritten.

## Confirmed findings

### P0 — Authentication is not trustworthy enough for a management platform
- login.js reads globalStudentDB/{regNo} and compares a plaintext userData.password in browser code.
- security.js creates a client-side session in sessionStorage and legacy localStorage. These values can be edited by the user.
- dashboard-secure.js treats regNo === 'ADMIN' plus a database role string as the admin test. This is a UI check, not a server-enforced authorization boundary.
- Failed-login throttling is stored in sessionStorage, so it can be reset or bypassed by the client.
- Do not treat the Firebase web API key as a private password. The key is expected in a browser app; database rules and authentication are the security boundary.

Required remediation before real student data or admin operations are entrusted to this portal:
1. Migrate accounts to Firebase Authentication (or another trusted identity provider).
2. Use the authenticated UID as the identity key; do not authenticate by reading a plaintext password from Realtime Database.
3. Store roles in a protected path and enforce all student/faculty/admin reads and writes in Realtime Database Security Rules.
4. Provision the first administrator through a trusted, controlled process. Never let a client self-assign the admin role.
5. Remove legacy plaintext passwords after verified account migration and test rules using the Firebase Emulator / Rules Playground.
6. Add server-side or provider-enforced rate limiting; client-only counters are not sufficient.

### P1 — Insights data and rendering
- The semester 2 table has 18 rows; its rank sequence incorrectly ends at 28 for Shamnad PK. Corrected to 18.
- The two semester summary cards used the same DOM ID, so getElementById could not target them independently. They now have distinct IDs.
- The average included zero-valued/pending SGPA entries. It now averages only positive, reported SGPA values and labels the count used.
- Student names and registration numbers were interpolated into innerHTML. Rendering now builds DOM nodes and assigns user/data text through textContent.
- The insights dataset is a fixed page-level array. It is not proof of a live authoritative student register; do not silently merge it with the separate local fallback dataset.

### P1 — Source data consistency needs reconciliation
- The homepage, insights array, local student-data fallback, and Firebase globalStudentDB are separate sources/representations. Counts can disagree unless one authoritative source is selected.
- A reported faculty statistic and the displayed faculty list appear inconsistent; verify the intended faculty roster before changing counts.
- Reconcile student count, registration numbers, semester results, faculty roster, and event totals against an approved department register. Do not infer missing students or invent records.

### P2 — Existing client-side admin operations
- dashboard-secure.js checks admin status in the browser and performs task transactions directly against Realtime Database.
- These writes must be denied by database rules for unauthenticated/non-admin users. UI hiding and ensureAdmin() are not sufficient.
- The task renderer uses DOM APIs and textContent, which is a good pattern to preserve.

## Proposed Phase 3 modules
1. Student workspace: verified profile, semester results, attendance, assignments, resources, notifications.
2. Faculty workspace: course announcements, assignments, attendance and class-level academic updates.
3. Academic resources: searchable subject/semester catalogue, syllabus, notes, lab work and question papers.
4. Events: calendar, registration, participation and certificate records.
5. Community: forum moderation, threaded discussions, reactions and notifications.
6. Administration: role management, student/faculty records, audit trail, reports and data export.

## Recommended implementation order
1. Confirm the authoritative student/faculty data source and backup/export the current database.
2. Design and test Firebase Authentication migration and restrictive database rules.
3. Fix existing pages and data consistency.
4. Add role-aware student and faculty modules.
5. Add event, resource and community workflows.
6. Run mobile, accessibility, security-rule and regression testing before deployment.

## Not yet verified
- Actual deployed Firebase Realtime Database rules and whether anonymous reads/writes are possible.
- Full login behavior against the live Firebase project.
- Vercel production headers as served on every route and asset type.
- Cross-device persistence, offline behavior, forum authorization, and all form submissions.
- Whether the live deployment exactly matches the repository's current default branch.

## Changes in this branch
- insights.html: unique semester summary IDs, accurate reported-SGPA average, corrected final row rank, and DOM-safe table rendering.