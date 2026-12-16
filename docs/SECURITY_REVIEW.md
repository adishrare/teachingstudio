# Security review and release checklist (SEC-39, SEC-40)

Wingfold Edu. First review: 2026-12-16 (before first launch; repeat once a year and before each release).
Standard: OWASP ASVS Level 2 and OWASP Top 10. A high or critical finding blocks release (SEC-40).

How to read the status column. **Checked** means a test in this repository or a scan proves it, or I read the code and the control is there. **Partly** means the control exists with a known gap. **Open** means not yet checked or not yet possible to check from the build environment. Nothing here is a third-party audit.

## 1. Automated checks (run on every pull request in CI)

| Check | How | Result on 2026-12-16 |
| --- | --- | --- |
| Access tests (SEC-19): every table has row-level security on and no direct access for anonymous or signed-in roles, or is on a reviewed list of closed tables | `tests/security/rls.test.ts` and the database suite (`npm run test:db`) | Pass (database suite 305 passed) |
| Dependency scan, production packages | `npm run scan:deps` (fails on high or critical) | 0 vulnerabilities after two fixes below |
| Secret scan, all tracked files | `npm run scan:secrets` | Clean (584 files). A search of the whole git history for the same patterns found only false matches inside a minified OCR library. |
| Type check, unit tests, build, browser tests | CI | Pass |

Fixes made on 2026-12-16 to clear the dependency scan: `postcss` forced to 8.5.35 for Next.js (its bundled copy had three high-severity advisories); `zod` upgraded 3.25 to 4.6.7 (memory-exhaustion advisory; one schema option renamed, all tests pass).

Dev-only finding, accepted for now: `vitest` 3 pulls in `tinypool` (critical) and `@vitest/mocker` (moderate). They run only on a developer's or CI machine while tests run, and are not in the shipped app. Fix is a move to vitest 4, which a first attempt could not install cleanly; to be retried. Does not block release because nothing shipped is affected.

## 2. OWASP ZAP baseline scan (SEC-39): OPEN

Not run. The build environment has no Docker daemon and cannot reach the ZAP image. Run it against the production URL (not a per-deployment URL) before launch:

`docker run -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://teachingstudio.vercel.app -r zap.html`

Record the result in this file. Fix any high or critical alert before release.

## 3. ASVS Level 2 review by chapter

| Chapter | Status | Evidence and gaps |
| --- | --- | --- |
| V1 Architecture, threat model | Partly | Security rules are written in the requirements (SEC-1 to SEC-40) and the implementer rules. No formal threat-model diagram. |
| V2 Authentication | Partly | Sign-in is by Supabase Auth. Administrators need two-step verification and sign out after 30 minutes idle (admin console). Passkeys not built (Stage 8). Password rules and lockout come from Supabase settings: confirm them in the dashboard (see open items). |
| V3 Session management | Partly | Tokens are handled by the Supabase client; administrator idle sign-out is in place. Confirm session lifetime settings in Supabase. |
| V4 Access control | Checked | Row-level security on every table, security-definer functions that check the caller, tests for closed tables, admin-scope checks and audit entries. Students never see another student's data; AI features take no student identity. |
| V5 Validation, encoding | Partly | Inputs validated with zod in the app and with check constraints and length limits in the database. All user and AI text is treated as data. Content-Security-Policy is set, but it allows inline scripts (see finding F-1). |
| V6 Cryptography | Checked | Encryption in transit (HSTS set) and at rest by the hosting providers. No custom cryptography. |
| V7 Errors, logging | Partly | Administrator actions and credit/payment confirmations are written to an audit log. One-year log retention and breach-alert monitoring are procedures still to be set up (see open items). |
| V8 Data protection | Partly | Secrets only in Edge Function secrets, never in code or the browser (secret scan clean). The Control service key is kept in the Edu project's Edge secrets only. Research data sharing is off. |
| V9 Communication | Checked | HTTPS only with HSTS; the CSP limits connections to the app, Supabase, Google APIs and YouTube. |
| V10 Malicious code | Partly | Dependencies scanned; no new packages added without approval. |
| V11 Business logic | Checked | Server-side rules for credits (wallet debits only the student's own wallet, immutable ledger), open-assignment protection, test pause, daily limits, and one-time earning. Tests cover them. |
| V12 Files and resources | Partly | Uploaded files are stored in users' Drive or Supabase storage; file size and type checks exist in the upload code. Not re-reviewed in this pass. |
| V13 API and web services | Checked | All data access goes through row-level security or RPC functions that check the caller. Edge Functions verify the caller's token and are switched off by default until an environment switch is set. |
| V14 Configuration | Partly | Security headers are set in `vercel.json` (HSTS, nosniff, referrer policy, permissions policy, CSP, frame-ancestors none). |

## 4. Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| F-1 | Medium | The Content-Security-Policy allows `'unsafe-inline'` scripts, which weakens its protection against injected scripts. It is there because the static export inlines Next.js bootstrap scripts. Fix: switch to hash- or nonce-based script policy once the build can emit them. | Open, does not block release |
| F-2 | Medium | The CSP allows images from any `https:` source. Tighten to the known hosts (Supabase storage, Google user content) after checking the app's image uses. | Open, does not block release |
| F-3 | Low | The test tool chain has a critical advisory (dev only, see section 1). | Open, does not block release |
| F-4 | Info | No high or critical findings are known. ZAP has not been run, so this cannot yet be called final. | Release waits for ZAP |

## 5. Release checklist

Before every release:

1. All CI checks green on the pull request: secret scan, dependency scan, type check, unit and security tests, database tests, build, browser tests.
2. Every new table has row-level security on and a test (SEC-19). No secret in code, browser, logs or commits.
3. Migrations run in order in the production Supabase SQL editor; Edge Functions deployed and their switch secrets set only when the feature is meant to be live.
4. ZAP baseline scan on the production URL, no high or critical alert.
5. Review this file's findings. Any high or critical finding stops the release (SEC-40).
6. Production smoke test: sign in as teacher, student and administrator; check the student's other-students data is not visible.

Once a year, and before the first launch: repeat section 3 and update this file.

## 6. Open items that need you or the hosting dashboards

- Run the ZAP scan (section 2) and record the result.
- In Supabase: confirm password strength and lockout settings, session length, and that point-in-time backups or daily backups are on.
- Decide who receives security alerts and keeps the logs for one year (DPDP Rule 6), and write the breach-intimation steps (Rule 7).
- Rotate the Control service key if it has ever been shown in a chat, screenshot or GitHub.
