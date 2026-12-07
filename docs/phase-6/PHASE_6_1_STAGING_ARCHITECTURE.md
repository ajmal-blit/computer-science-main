# Phase 6.1 — Staging Environment Architecture

**Status:** Proposal only. Nothing in this document has been provisioned or deployed.

## Goals

- Make production access impossible by default during local development, emulator testing, and Vercel previews.
- Use only synthetic records outside production.
- Keep the browser Firebase configuration environment-specific and fail closed when it does not match the selected environment.
- Require explicit, reviewed actions for any staging or production cloud operation.

## Current state and risks

- `.firebaserc` sets `cs-database-42dd0` as the default Firebase project. This is the production project identified in the audit.
- `security.js` embeds that project's web configuration. `CSAuth.initFirebase()` initializes the SDK with it and there is no emulator connection or environment guard.
- `login.js` / `security.js`, `dashboard-secure.js`, `insights-secure.js`, `forum.js`, and `my-card.js` use the Firebase client SDK. `scripts/migrate-auth.cjs` hardcodes the production project and Realtime Database URL and uses Firebase Admin credentials. **Do not run this script as part of local or staging setup.** Even its default dry-run reads the remote database.
- `firebase.json` currently configures only the Realtime Database rules file. It has no emulator settings. `package.json` has no scripts, Firebase CLI, emulator test tooling, or build process.
- `.gitignore` ignores `.env` files and several credential/backup filename patterns. It does not define a complete environment-config build workflow.

## Target environments

| Environment | Firebase target | Data | Allowed use |
|---|---|---|---|
| Local development | Firebase demo project ID `demo-cs-dept-local`, with Auth and Realtime Database emulators bound to loopback | Synthetic fixtures only | UI, integration, and rules tests; no cloud project should be contacted |
| Vercel Preview / staging | A separately provisioned project such as `cs-dept-staging-<approved-suffix>` | Synthetic staging records only | Protected preview review and integration testing |
| Production | Existing `cs-database-42dd0` | Production data | Existing public site only until a separately approved release; excluded from this phase |

The `demo-` project ID is intentional: Firebase documents that demo projects have no live resources and emulator clients fail instead of falling through to cloud resources. Use one identical demo project ID in the Firebase CLI, SDK config, Auth emulator, Database emulator, and tests. See [Firebase demo projects and emulator configuration](https://firebase.google.com/docs/emulator-suite/connect_rtdb).

## Firebase project selection and fail-closed rules

1. Remove the production project as the implicit local/default target in a future implementation. Use named Firebase CLI aliases for staging and production, and pass explicit `--project` values for every cloud command.
2. Run local apps with the demo project ID and connect both Auth and Realtime Database SDKs to `127.0.0.1` emulator endpoints. Localhost must never fall back to a real `databaseURL`.
3. Store web Firebase configuration as environment-specific **public build configuration**, supplied to a build step. These values are visible in the delivered JavaScript and are not secrets. The guard must compare `APP_ENV`, the Firebase project ID, and the active hostname before SDK initialization.
4. Fail closed if a local build lacks emulator mode, a preview build names production, a staging build names any project other than the approved staging project, or an environment value is absent/unknown.
5. Treat the existing `scripts/migrate-auth.cjs` as production-sensitive and out of scope. A future migration tool must accept an explicit staging project target, reject the production ID by default, and be reviewed separately. This proposal does not authorize its execution.

Suggested non-secret build variables:

| Variable | Local | Preview/staging | Production |
|---|---|---|---|
| `APP_ENV` | `local` | `staging` | `production` |
| `FIREBASE_PROJECT_ID` | `demo-cs-dept-local` | Approved staging ID | Production ID, release-only |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_DATABASE_URL`, `FIREBASE_APP_ID` | Emulator-compatible config | Staging web app values | Production web app values |
| `FIREBASE_EMULATOR_HOST` | `127.0.0.1` | unset | unset |
| `FIREBASE_AUTH_EMULATOR_PORT` | `9099` | unset | unset |
| `FIREBASE_DATABASE_EMULATOR_PORT` | `9000` | unset | unset |

Do not put service-account private keys in browser variables, Vercel Preview variables, generated static files, or this repository. Any privileged CI identity must use an approved short-lived identity mechanism with least privilege; if a service-account key is unavoidable, an administrator must store and rotate it in a secret manager outside the repository.

## Emulator topology

- Auth emulator: `127.0.0.1:9099`.
- Realtime Database emulator: `127.0.0.1:9000`.
- Emulator Suite UI: loopback only, normally `127.0.0.1:4000`.
- Enable `singleProjectMode` and load the checked-in `database.rules.json` explicitly.
- Add only the Auth and Database emulators: this repository has no Cloud Functions or Firestore implementation.
- Seed with fabricated Auth UIDs, synthetic role mappings, synthetic names, and non-sensitive test grades. Never import a production export or any student record.

Firebase documents the emulator ports, project ID consistency requirements, rule loading, and `emulators:exec` workflow in its [Local Emulator Suite guide](https://firebase.google.com/docs/emulator-suite/install_and_configure). The official suite can run tests with a demo project without live resources.

## Vercel Preview separation

- Use Vercel's Preview environment variables for the staging Firebase config only. Keep Production variables separate and unavailable to Preview builds.
- Protect preview deployments with Vercel Authentication and restrict viewers to approved team members. Vercel states that previews may otherwise be accessible to anyone with the URL; see [Deployment Protection](https://vercel.com/docs/deployment-protection).
- Build a Preview artifact locally/CI with `vercel build --target=preview` after the project is linked and preview variables are safely configured. This creates build output; do not follow it with `vercel deploy` in this phase. Vercel documents `vercel build` as a local build operation and `--target` as an environment selector: [Vercel build CLI](https://vercel.com/docs/cli/build).
- Staging web origins must be explicitly registered as authorized domains in the staging Firebase Auth project. Do not add preview origins to production Auth configuration.
- Do not expose student information or passwords in preview pages, fixtures, deployment logs, error telemetry, or screenshots.

## Approval boundaries

Administrator approval is required to create the staging Firebase project, configure Auth providers/domains, provision any staging account or role mapping, publish or change staging rules, configure Vercel project variables/protection/domains, grant deployment credentials, and execute a staging deployment. A production deploy, rules change, account migration, or production rollback is a separate change request and is not authorized here.

See the companion [environment checklist](PHASE_6_1_ENVIRONMENT_CHECKLIST.md), [emulator plan](PHASE_6_1_FIREBASE_EMULATOR_PLAN.md), and [deployment safety report](PHASE_6_1_DEPLOYMENT_SAFETY_REPORT.md).
