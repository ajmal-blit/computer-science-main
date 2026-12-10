# Branch Isolation Plan (Phase 6.3.15)

- **Audit Date:** 2026-12-09
- **Purpose:** Maintain strict separation between production stabilization (`main`), the frozen security/broker baseline (`security/phase-6-3-11-remediation`), and hosted staging experiments (`staging/new-auth-architecture`).

---

## 1. Verified Current Git State (Task 1 Audit)

| Ref | Commit Hash | Status / Summary |
|---|---|---|
| `main` (local) | `e4d62bf` | `Merge pull request #13 from ajmal-blit/phase6/editorial-navigation-home-login-restore` (`behind 5` of `origin/main`). |
| `origin/main` | `a7960b0` | Head of production repo: includes PR #14 (`bd6c273` mobile homepage layout) + sitemap/Google verification commits (`08786ad`, `2c11e63`, `a7960b0`). Still runs **legacy plaintext RTDB password lookup** in `security.js` (`computer-science-main.vercel.app`) alongside authenticated `database.rules.json` (`auth != null`). |
| `mobile-homepage-improvements` | `bd6c273` | Merged ancestor of `origin/main`. |
| `security/phase-6-3-11-remediation` | `3bf9de1` | Current `HEAD` (`origin/security/phase-6-3-11-remediation` in sync): `docs: add phase 6.3.11C.1 staging readiness reports`. Working tree has **zero** uncommitted source edits. |

### Observed Diff Scope
- **`e4d62bf..3bf9de1` (`main` -> security branch):** `116 files changed, 14091 insertions(+), 577 deletions(-)` (incorporates Phases 6.1–6.3.11C.1 hardening, CSP remediation, dashboard/insights/my-card fixes, forum backend, Express Auth Broker, Cloud Run Dockerfile, Vercel `api/[...path].js` + WIF IAM proxy, tests, and audit reports).
- **`origin/main..3bf9de1` (`origin/main` -> security branch):** `89 files changed, 11253 insertions(+), 296 deletions(-)`.

---

## 2. Three-Branch Isolation Model

```text
origin/main (a7960b0)          ──[ONLY approved, provisioned production fixes]──> Production (csdept2026.vercel.app / cs-database-42dd0)
                                        ▲ (never merge Cloud Run/staging experiments directly)

security/phase-6-3-11-remediation (3bf9de1)   ──[Frozen verified security & broker baseline]
                                        │
                                        └──[Proposed branch: not yet created]
                                           staging/new-auth-architecture ──> Staging Only (grace-valley-cs-staging)
```

| Branch | Allowed Purpose & Config | Prohibited Actions |
|---|---|---|
| **`main` (`origin/main`)** | Production portal stability: CSP hardening, dashboard/insights/my-card safety fixes, canonical `csdept2026.vercel.app` host guard, PWA preservation, and **only** the approved production auth architecture once `cs-database-42dd0` account provisioning & rules parity are verified. | Never merge `staging/new-auth-architecture` or unprovisioned broker/Custom Token experiments; never point `security.js` at `grace-valley-cs-staging`; never push `database.rules.json` until production Auth migration completes. |
| **`security/phase-6-3-11-remediation` (`3bf9de1`)** | Preserved reference checkpoint containing Phases 6.3.1–6.3.11C.1 (`90/90` unit tests, local emulator & Chrome CDP verified). Serves as branch point for staging experiments and clean cherry-pick source for client-side/rules security fixes approved for `main`. | Do not rewrite or reset history; do not weaken rules/CSP/auth controls. |
| **`staging/new-auth-architecture`** *(proposed)* | Staging experimentation and recovery verification for the Custom Token broker, local/hosted proxy routing, WIF/ADC credentials, and TLS RTDB `/.lp` CSP against **`grace-valley-cs-staging`** only. | Must never touch `cs-database-42dd0`, real student records, or `csdept2026.vercel.app` Vercel environment variables; never merge back to `main` without stripping staging overrides and passing full production readiness gates. |

---

## 3. Exact Non-Destructive Branch Workflow (Owner-Executed When Ready)

1. **Create Staging Experiment Branch (when owner approves starting staging work):**
   ```powershell
   git fetch origin
   git checkout -b staging/new-auth-architecture security/phase-6-3-11-remediation
   ```
   *(Current `HEAD` is `3bf9de1`; `main` remains untouched at `e4d62bf` / `origin/main` `a7960b0`.)*

2. **Recovering Production `main` Safely (Separate Future Phase After Provisioning Approval):**
   - First sync local `main` cleanly (`git switch main; git pull origin main`) once ready — **do not run now**.
   - Selectively port ONLY the approved non-broker security hardening fixes (`vercel.json` CSP, `auth-page-guard.js`, `dashboard-secure.js`, `insights-secure.js`, `my-card.js`, `my-card.html` `pwa-client.js`, canonical `csdept2026.vercel.app` host validation) **paired with** either:
     - **Option A:** Direct Firebase Email/Password auth (`signInWithEmailAndPassword` + `authUsers/<uid>`) and compatible authenticated `database.rules.json` (retaining direct student forum validation from Phase 6.3.4), **after** `cs-database-42dd0` Auth provisioning and password audit complete; OR
     - **Option B:** Full Custom Token broker (`api/[...path].js` + `backend/`) **after** Cloud Run + Secret Manager + WIF + `serverPrivate/authAccounts` verifier migration are provisioned and proven on `grace-valley-cs-staging`.

3. **Zero Cross-Contamination Guardrails:**
   - Keep `.firebaserc` pinned to `demo-cs-dept-local` across all branches so CLI commands never implicitly target `cs-database-42dd0`.
   - Keep `dist-staging/`, `.env*`, and local service-account JSON patterns gitignored across every branch.
   - Verify `git diff main -- security.js database.rules.json vercel.json` before any production PR merge to confirm zero `grace-valley-cs-staging` or emulator strings enter `main`.
