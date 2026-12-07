# Phase 6.1 — Deployment Safety Report

**Scope:** Static deployment/configuration review and safe deployment plan. No Vercel build, preview, upload, Firebase deployment, or remote access was performed.

## Current deployment posture

- The repository contains static HTML/CSS/JavaScript and `vercel.json` security/cache headers. No build scripts or framework build are configured in `package.json`.
- `.firebaserc` defaults to production project `cs-database-42dd0`.
- `security.js` embeds production Firebase web configuration. Browser Firebase requests from login/dashboard/insights/forum/card code therefore target production unless the code/config is changed.
- `scripts/migrate-auth.cjs` hardcodes the production project and database URL. Its no-flag mode is described as dry-run but still reads production Auth and Database. Never use it for preview verification.
- `firebase.json` points to `database.rules.json` but has no emulator configuration. Vercel does not deploy Firebase rules.
- `vercel.json` provides useful headers including CSP, `nosniff`, frame protection, referrer policy, permissions policy, and HSTS. CSP allows inline scripts; review separately before tightening.
- Existing repo checks found valid local HTML references and JavaScript syntax. Those checks do not verify Vercel routing, headers, project selection, Firebase connectivity, or deployed behavior.

## Safe deployment verification without deploying

Once implementation is authorized:

1. Review the generated environment/config for the requested target before building. For local/Preview, assert that the project ID is not `cs-database-42dd0` and the database URL is not production.
2. Run unit, rules, syntax, link, and static-secret scans in CI. Rules tests must run against emulators only.
3. If Vercel project metadata and Preview variables have already been approved, run `vercel build --target=preview` to create local build artifacts. This is a build, not a deployment; do not run `vercel deploy` or `vercel deploy --prebuilt`. The Vercel CLI documents this target option at [Vercel build](https://vercel.com/docs/cli/build).
4. Inspect `.vercel/output` for generated project IDs, Firebase URLs, HTML pages, headers, cache policy, manifest, APK/PDF content headers, and expected static assets.
5. Compare deployed behavior only after a separately approved Preview deployment. Verify the preview Firebase project ID in browser network/config inspection and confirm it is staging. Do not test the production site as part of this phase.

Vercel Preview deployments can be access-protected with Vercel Authentication. Enable and verify protection before sharing Preview URLs; see [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection). Vercel Preview variables are a separate environment scope from Production; see [Vercel environments](https://vercel.com/docs/deployments/environments).

## Preview deployment design

- Every PR/branch Preview uses the staging Firebase project and synthetic-only records.
- Vercel Preview environment variables contain only staging Firebase client configuration. Firebase web config is public after build; keep secrets out of it.
- Production variables and production deployment permissions are unavailable to Preview builds.
- Add Preview domains only to the staging Firebase Auth authorized-domain list.
- Turn on Vercel Authentication for Preview deployments. Restrict access to the project team and approved reviewers.
- Use a clear preview label and keep indexability disabled where possible. This is supplementary; access control is the primary protection.
- Require CI checks, code review, Firebase admin review of rules, and a recorded Preview URL/commit before a release decision.

## Rollback design

### Vercel application rollback

1. Release owner identifies the last known-good production deployment and incident impact.
2. Authorized Vercel administrator confirms the target deployment and performs rollback using the approved Vercel workflow.
3. Verify production page behavior, headers, assets, and Firebase project config after rollback.
4. Record the incident, commit/deployment IDs, time, approver, and any follow-up work.

Vercel documents deployment rollback support; exact project permissions and UI/API behavior must be confirmed by the Vercel administrator before release runbooks are finalized.

### Firebase rules/data rollback

- Treat Firebase rules and data rollback as separate from Vercel rollback. Reverting the site does not revert Firebase rules or Auth changes.
- Keep reviewed, versioned rules snapshots and test each snapshot in the emulator first.
- For staging, capture synthetic fixture state before approved destructive experiments and restore only to the staging project.
- Any staging rules deployment or restoration requires Firebase administrator approval and explicit project verification.
- Production rule/data changes or restoration require a distinct incident/change approval, verified backup, named operator, and second-person review. No production rollback is authorized by this plan.
- Auth account creation/deletion and password changes may not be safely reversed by a website rollback; use an identity lifecycle runbook and audit log.

## Required administrator approvals

| Action | Required approval | Boundary |
|---|---|---|
| Create staging Firebase project and select region/billing/owners | Firebase organization/project administrator | Staging only |
| Enable Auth provider, configure authorized domains, create test identities/mappings | Firebase administrator plus identity/data owner | Synthetic accounts only |
| Deploy or change staging Database rules | Firebase administrator and rules reviewer | Explicit staging project ID; emulator test evidence first |
| Configure Vercel project binding, Preview variables, protected Preview settings, domains, and build settings | Vercel project/team administrator | Preview/staging only |
| Grant CI credentials or service identity | Security administrator and Firebase/Vercel owners | Least privilege; no browser-visible credentials |
| Deploy an application Preview | Repository/Vercel deployment owner | Reviewable branch/commit; staging config only |
| Promote to production or alter production Firebase rules/data/accounts | Separate production change approval by department/data owner and Firebase/Vercel admins | Not included in Phase 6.1 |
| Use migration tooling, even for a dry run | Separate written approval after tool is made target-safe | Current script targets production; not approved |

## Findings requiring resolution before Preview

1. Replace hardcoded production Firebase config with environment-aware config and a fail-closed project/hostname guard.
2. Configure Auth and Database emulators before connecting local app code.
3. Remove the production default from Firebase CLI workflows; require explicit project IDs for staging operations.
4. Resolve the current client-login/Firebase-rules incompatibility before testing protected features.
5. Test and fix the forum nested-answer write validation issue before accepting rule tests.
6. Add build and test scripts; pin the toolchain in package metadata and lockfile after approval.
7. Confirm Preview variables and protection settings through an administrator; repository inspection cannot see Vercel project settings.

## Go/no-go

**Current decision: No-go for staging deployment.** The current source can send Firebase requests to production, no emulator is configured, and app login does not establish Firebase Auth. A local Vercel build may be used later for artifact inspection only after safe config is implemented and approved. No Preview or production deployment was made in this phase.

## Exact implementation sequence and acceptance criteria

This is the proposed order for a separately authorized implementation phase. Items marked with administrator approval are hard gates; elapsed time or a passing build does not substitute for approval.

1. **Approve ownership and environment names.** Firebase administrator approves the staging project owner/ID, region, Auth provider, authorized-domain owner, and rules approver. Vercel administrator approves the project binding, Preview protection, Preview URL/domain, and variable owner. Data owner approves synthetic-data policy and test account convention.
   - **Accept when:** all owners, project IDs, domains, review roles, and data policy are recorded; production access remains untouched.
2. **Implement environment selection and production guard.** Replace hardcoded browser Firebase configuration with generated build configuration; add local/staging/production guardrails; remove production as an implicit local CLI target; explicitly block migration tooling from local/staging workflows.
   - **Accept when:** missing or mismatched configuration fails closed; local and Preview artifacts contain no production Firebase ID/URL; no local command can target production by default.
3. **Add emulator configuration and pinned tooling.** Add Auth + Database emulator config, loopback ports, demo project ID, test scripts, and pinned dependencies/lockfile updates.
   - **Accept when:** emulator startup logs show `demo-cs-dept-local`; Auth and Database endpoints bind to loopback; a deliberately un-emulated service request fails and no production endpoint is contacted.
4. **Build synthetic fixtures and rules tests.** Add only fake UIDs and data, then test unauthenticated/student/admin permissions. Resolve the nested forum answer validation bypass before approving the rules contract.
   - **Accept when:** the matrix in the Emulator Plan passes, including negative reads/writes, boundary strings, and the nested-answer test; test output records commit and rules hash.
5. **Implement and verify Firebase Auth integration.** Make client login establish a Firebase Auth session and derive user identity/role from trusted database mappings; remove LocalStorage authorization trust and plaintext credential comparison. This is a separate security-sensitive implementation review.
   - **Accept when:** browser Auth Emulator login creates a valid emulated identity, rules enforce mapped identity on every protected operation, edited browser storage cannot grant access, and legacy credentials are no longer required by app code.
6. **Provision staging Firebase.** With Firebase administrator approval, create the distinct staging project, enable approved Auth provider(s), add only staging domains, seed synthetic accounts/data, and deploy the reviewed rules explicitly to staging.
   - **Accept when:** Firebase Console/CLI project ID is independently confirmed as staging; rules tests pass against the exact deployed staging rule version; no real student data exists in staging.
7. **Configure Vercel Preview.** With Vercel administrator approval, set Preview-only staging variables, enable Vercel Authentication, restrict deployment permissions, and add no production values to Preview scope.
   - **Accept when:** anonymous/non-member Preview access is denied; authorized Preview loads; its config identifies staging only; production environment variables are not present in Preview build context.
8. **Perform non-deploying artifact verification.** Run approved CI checks and `vercel build --target=preview`; inspect generated output and scan for project IDs/hosts, secrets, missing static files, and incorrect headers. Do not run a deploy command in this step.
   - **Accept when:** checks pass; output uses staging configuration; assets and headers match expectations; scan finds no private credentials or production Firebase endpoint.
9. **Request and perform an approved Preview deployment.** A deployment owner creates the Preview only after code review, tests, and administrator gates are recorded.
   - **Accept when:** the Preview is protected, tied to the reviewed commit, uses staging, contains synthetic data, and has reviewer evidence for login, data boundaries, mobile layout, and browser console/network behavior.
10. **Close Phase 6.1 and prepare a separate production decision.** Record residual risks and a rollback owner/runbook. Do not promote automatically.
    - **Accept when:** Firebase, Vercel, security, and data owners sign the staging result; production remains unchanged; any production migration/rules/deploy has its own explicit change request, tested plan, and approvals.
