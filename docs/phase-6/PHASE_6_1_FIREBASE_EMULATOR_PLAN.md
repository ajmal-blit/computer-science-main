# Phase 6.1 — Firebase Emulator Test Plan

**Status:** Design only. No dependencies installed and no emulator started.

## Scope

The app uses Firebase Realtime Database and references Firebase Auth client SDKs. There are no Cloud Functions or Firestore sources in the repository. Test Auth + Realtime Database emulators under a demo project ID so accidental non-emulated requests fail instead of reaching a live project. Firebase recommends demo projects for this isolation: [Connect to the Realtime Database Emulator](https://firebase.google.com/docs/emulator-suite/connect_rtdb).

## Planned configuration

Future `firebase.json` emulator configuration should retain the current `database.rules` path and add:

- Realtime Database on `127.0.0.1:9000`.
- Auth on `127.0.0.1:9099`.
- Emulator UI on `127.0.0.1:4000`.
- `singleProjectMode: true`.
- The same project ID, `demo-cs-dept-local`, for CLI, SDK initialization, Auth emulator, Database emulator, and rule tests.

Do not use a real Firebase project ID for local emulation. Firebase notes that if a real project is used, products that are not emulated can still reach live resources. See [Local Emulator Suite setup](https://firebase.google.com/docs/emulator-suite/install_and_configure).

## App connection requirements

1. Replace hardcoded production initialization with an explicit environment config in a future implementation. Local must set the demo project ID and connect Auth and Database to loopback before any Auth/Database method runs.
2. Fail startup if emulator mode is expected but either emulator is disconnected or project ID is not the approved demo ID.
3. Keep production Firebase hostnames out of local and staging build artifacts; add a static guard for the production project ID and production database URL.
4. Use the Auth emulator for end-to-end browser auth tests. Use `@firebase/rules-unit-testing` for authorization tests with mocked Auth contexts. Firebase documents this tool and notes emulator-specific behavior in [Rules unit testing](https://firebase.google.com/docs/rules/unit-tests).
5. No service account is required for ordinary client tests. Seed fixtures with test-only setup using emulator APIs or rules-disabled emulator setup, never against a live project.

## Synthetic fixtures

Use fabricated Auth UIDs and records only, for example:

- Student A: UID `emu-student-a`, role mapping `student`, synthetic name and record.
- Student B: UID `emu-student-b`, role mapping `student`, separate synthetic record.
- Admin: UID `emu-admin`, role mapping `admin`.
- Optional teacher: UID `emu-teacher`, mapping role only if an approved rule model supports it.

All values are test placeholders. Do not use actual names, registration numbers, passwords, photos, grades, or copied database exports. The client currently validates a production-style registration number format; a future E2E flow must either use an explicitly admin-reserved test-only range or test Firebase rules directly without the existing login screen.

## Rules test matrix

Run against the exact checked-in rules file. Use the matrix as the target contract; current results are unknown until implementation and test execution.

| Actor | Operation | Expected result |
|---|---|---|
| Unauthenticated | Read root, `globalStudentDB`, `authUsers`, insights, or forum | Denied |
| Student A | Read their mapped `globalStudentDB/<regNo>` | Allowed |
| Student A | Read Student B record or full student root | Denied |
| Student A | Read own `authUsers/<uid>` mapping | Allowed |
| Student A | Read another UID mapping, create/edit/delete any mapping, or alter role | Denied |
| Student A | Read published insights | Allowed per current rule design; validate department privacy approval first |
| Student A | Write insights or arbitrary student records | Denied |
| Student A | Create forum query with mapped `regNo`, mapped author/role, and text within 1000 chars | Allowed |
| Student A | Create query with another user's identity or text over limit | Denied |
| Student A | Create a query containing nested forged answers | **Must be denied; current parent query rule may allow this and is a known blocker to fix before accepting the test contract** |
| Student A | Add a new answer with mapped identity and valid text | Allowed |
| Student A | Update/delete an existing answer or another user's mapping | Denied |
| Admin | Read/write student records, manage mappings, publish insights, moderate forum | Allowed as authorized by the rules |
| Admin | Attempt malformed/oversized forum content | Denied by tightened validation target; current rules need review for full schema/size constraints |

Also test exact boundaries (empty text, 1000 chars, 1001 chars), unexpected properties, deletion attempts, answer updates, and multi-location writes. Firebase documents emulator-backed automated rules tests in [Build unit tests](https://firebase.google.com/docs/rules/unit-tests).

## Suggested future test shape

After dependencies and scripts are separately approved, expose deterministic commands such as:

```text
npm run test:rules
npm run test:integration
firebase emulators:exec --project demo-cs-dept-local --only auth,database "npm run test:rules"
```

Pin Firebase CLI, Firebase client SDK, `@firebase/rules-unit-testing`, and test runner versions in package metadata and lockfile. Do not install or run these commands during this planning phase. `emulators:exec` is suitable for CI because it stops emulators after the command completes; see the official [Emulator Suite guide](https://firebase.google.com/docs/emulator-suite/install_and_configure).

## Required evidence before staging

- Rules test report tied to the exact commit and rules-file hash.
- Confirmed project ID `demo-cs-dept-local` in all local logs/config output.
- Captured negative tests showing cross-student reads, unauthenticated reads, and student writes to protected paths are denied.
- Test proving the nested forum answer bypass is closed.
- Confirmation no emulator test opened a socket to Firebase production domains.
- Human reviewer approval from a Firebase administrator before staging rules deployment.
