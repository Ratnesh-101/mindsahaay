# MindSahaay

A privacy-first, educational wellbeing platform for Indian university students. It offers mood tracking, self-assessments (PHQ-4, PHQ-9, GAD-7), an AI companion in English, Hindi and Hinglish, an encrypted journal, counsellor booking and moderated peer circles. A crisis safety path (Tele-MANAS 14416, KIRAN 1800-599-0019, emergency 112) is built into every free-text feature.

Stack: React 19, Vite, Tailwind CSS v4, TypeScript, Supabase (Auth, Postgres with row level security, Edge Functions), Claude API (default) or Google Gemini API through a server proxy.

> **Disclaimer.** MindSahaay is a student capstone project. It is educational. It is **not a medical device**, it does not diagnose or treat any condition, and it is not a substitute for a doctor, counsellor or emergency service. It has had **no clinical review** and **no real-user study**. If you or someone you know is in danger, call **112**, or call **Tele-MANAS 14416** or **KIRAN 1800-599-0019** (both 24/7).

## Honest status

Last updated 2026-12-09 (one-click anonymous Demo, migration `0011` role/anonymous hardening, migration `0012` moderation guard, backend contract fixes C1–C3/C5–C8, and E2E migration). Full detail is in [docs/02-srs.md](docs/02-srs.md) (traceability matrix) and [docs/19-known-limitations.md](docs/19-known-limitations.md).

Quality gates (see [HANDOFF.md](HANDOFF.md) and `.agy/*-report.md` for per-lane dates and scope):
- **TypeScript, ESLint, Production build:** verified in this docs session (`0` TS errors, `0` ESLint errors with 4 pre-existing warnings, Vite build green).
- **Vitest:** **91 passed | 1 skipped (92 files), 1051 passed | 2 skipped (1053 tests)** in this session (including Edge Function specs using fake Supabase/Anthropic doubles; live APIs not called). Coverage (`test:cov`, measured 2026-11-27, not re-run in Dec): statements 89.79%, branches 81.86%, functions 87.17%, lines 91.83% over `src/domain` and `src/features`.
- **Playwright E2E (`pnpm test:e2e`, measured 2026-12-07 in `.agy/e2e-report.md`):** **103 passed** (Chromium only: 94 in `chromium` using Playwright Supabase route mocks including 57 axe combinations with 0 serious/critical violations, plus 9 in `pwa`). Not re-run after the 2026-12-08 backend fixes (`0012`, C1–C8).
- **Real-backend Playwright (`pnpm test:e2e:real`, measured 2026-12-07 against local Supabase in `.agy/e2e-report.md`):** **37 passed (37/37)** (covering sign-in, Demo button + refusals + exit, signup role isolation, crisis follow-through loop, offline outbox, shared device, fresh account, demo data, persistence, chat persistence, and blob sync). Not re-run after the 2026-12-08 backend fixes.
- **pgTAP on local Postgres (Supabase CLI 3.4.0, Docker; measured 2026-12-08 in `.agy/be-report.md`):** **20 files, 298 tests, all passing** (migrations `0001` to `0012`).
- **Not verified:** Hosted Supabase deployment, Google OAuth with live credentials, Anthropic / Gemini / Daily.co live endpoints, `pg_cron` on hosted, Firefox / WebKit / real-device PWA install, LLM crisis evaluation, and any human clinical/ethics/user study.

**Two features were chosen by an AI "courtroom tournament"** (six AI advocate agents, one AI judge, two elimination rounds, rubric weights 30/20/20/20/10) and then built: the **Crisis Follow-Through Loop** and **Lifeline Offline**. The full record is [docs/30-feature-selection-tournament.md](docs/30-feature-selection-tournament.md).

**Quality-assurance story.** Running the system, not just reading it, found real defects, each fixed with a regression test: a permissive RLS policy that let students resolve their own crisis events; six SQL defects visible only on a real Postgres (two were RLS infinite recursions, [docs/21](docs/21-sql-audit.md)); a global CSS class collision (`.p-0` to `.p-5` confetti classes versus Tailwind padding) that made the counsellor's Acknowledge button unclickable; offline crisis events delayed behind a network consent lookup; offline mood check-ins that were never queued (TanStack Query pauses mutations offline); an empty Supabase Realtime publication, so the counsellor queue never updated live (migration 0008); one PHQ-9 item 9 creating two risk events (the database trigger is now the single source of truth); a Vite dev-server crash on Playwright trace files; account erasure that left the offline queue behind; a logout dialog that could trap a student in distress; a status card that said a counsellor had been told when none could see the alert; an update toast that was built but not mounted; the findings of an independent review ([docs/28](docs/28-new-features-security-review.md)), including a Critical one (a reopened event never re-escalated), fixed in migration 0007; signup metadata role/institution self-assignment fixed in migration `0011`; and direct PostgREST `posts` approval bypass fixed in migration `0012`. A hand-made mutation check broke three safety-critical lines and the tests caught each break.

| Feature | Status |
|---|---|
| Sign-in (magic link, Google SSO, one-click Demo), onboarding with per-purpose consent | Implemented. Magic-link sign-in and one-click anonymous Demo (`signInAnonymously()` + `load_demo_data()`) were checked against a local Supabase. Google SSO ("Continue with Google") is wired in `Login.tsx` and `supabase/config.toml` but untested with live Google credentials. No password sign-in. The 18+ checkbox is a client-side gate and is not stored in the schema. Note: `handle_new_user()` still auto-grants `data_processing` consent on sign-up (open owner decision) |
| Mood check-in with crisis check on notes | Implemented (1 to 10 scale; no edit or delete in the client). Elevated risk (`"moderate"`, `"high"`, `"imminent"`) raises the crisis alert immediately |
| One-click Demo & `is_demo` data isolation ([docs/31](docs/31-demo-data.md), [docs/32](docs/32-persistence-audit.md), migrations 0009, 0010, 0011) | Built. The old offline preview (`VITE_DEMO_MODE`, static portals, mock datasets) is removed. A real new account shows empty states with true zeros. Clicking **Demo** (`डेमो`) on `/login` signs in anonymously and calls `load_demo_data()` (26 sample moods + 3 screenings flagged `is_demo`); **Exit demo** calls `clear_demo_data()`, signs out, and wipes device storage. Demo accounts cannot be counsellors/admins/moderators, cannot post in peer circles, use AI chat, book/cancel appointments, join video, share with counsellors, or raise crisis alerts / analytics (migration `0011`, Edge `403 DEMO_ACCOUNT_RESTRICTED`). Real-backend specs in `e2e/real` (`demo-data`, `preview-flag`) passed on 2026-12-07. See [docs/19](docs/19-known-limitations.md) and [docs/33](docs/33-chat-persistence-and-sync.md) |
| PHQ-4, PHQ-9, GAD-7 with educational disclaimers; PHQ-9 item 9 triggers the crisis card | Implemented and unit tested; server and client align on lowercase severity labels and `completed_at` |
| Multilingual crisis lexicon (English, Hindi, Hinglish) | Implemented. Heldout recall 0.70 on synthetic data, below the 0.95 target. The server copy is generated from the client lexicon (`scripts/sync-lexicon.mjs`) and agrees with it on all 600 dataset rows |
| LLM risk classification and hybrid crisis detection | Code written, **not evaluated** (LLM-only and hybrid results pending an API key; the scripts were verified against a mock server only) |
| AI companion chat (streaming, output guard, rate limit, encrypted persistence) | Front end and edge function tested with mocks/doubles. Multi-provider architecture supports Claude (default, model configurable via `ANTHROPIC_MODEL`) and Google Gemini (model configurable via `GEMINI_MODEL`, docs/34). The output guard runs on the server before any text is shown. Chat conversations are saved client-side encrypted with the vault key (AES-GCM, per-session salt, AAD), 30-day retention with purge trigger/RPC, past chat history, delete per session/all, per-conversation do-not-save toggle (docs/33, migration 0010). Disabled for anonymous demo users (`403 DEMO_ACCOUNT_RESTRICTED`). Free-tier Gemini mode includes a non-dismissible demo warning banner, an acknowledgement gate, and strict server-side gating. The real Claude and Gemini live routes are **not verified** against external endpoints (needs API keys) |
| Encrypted journal, CBT toolkit and synced blobs (AES-256-GCM, passphrase, recovery code) | Implemented and unit tested. CBT records, safety-card anchors and the trusted contact are stored only as ciphertext under opaque keys and are unreadable while the vault is locked (browser-verified); they sync across devices as encrypted blobs via `encrypted_blobs` and `put_blob` (migration 0010, docs/33); the safety card still shows helplines while locked |
| Consent ledger, JSON export, erase account | Implemented. `GET /me/export` returns all 12 student tables (ciphertext-only for encrypted tables, identity from JWT) and `DELETE /me` enforces server-first erasure without swallowing errors. One `clearAllLocalUserData()` runs on logout and erase |
| Counsellor directory, booking, cancellation, video token | Directory and slots show real seeded data from a local database; booking and video tokens are blocked for anonymous demo users (`403`). Booking failure returns `409 SLOT_ALREADY_BOOKED` / `503 APPOINTMENT_PERSISTENCE_FAILED` (no fake `201`); video token returns `503 VIDEO_SERVICE_UNCONFIGURED` when `DAILY_API_KEY` is unset (no mock token). Daily.co live video tokens **not verified** |
| Peer circles, posting, reporting, moderator queue | Implemented in components; migration `0012` defaults `posts.moderation_status` to `'pending'` and guards INSERT/UPDATE. Voices of Courage displays approved peer circle posts; like counts are hidden by design (no likes table). Posting/joining/reporting are disabled for anonymous demo users |
| Counsellor, moderator and admin portals at `/counsellor`, `/moderator`, `/admin` | Static demo portals were removed. `/counsellor` mounts `CounsellorDashboard`, `/admin` mounts `AdminDashboard`, and `/moderator` mounts `ModeratorQueue` (role-gated via `public.profiles`; signup metadata escalation blocked by migration `0011`, checked in `e2e/real/signup-role-isolation.spec.ts`). Admin and moderator live-data browser walkthroughs not yet automated |
| Database: 29 tables, RLS on all, triggers, k-anonymity views (k = 10), 12 migrations, 20 pgTAP files | **Executed on a local Supabase** (CLI 3.4.0, Docker): migrations `0001` to `0012` and seed apply, **298 pgTAP tests in 20 files pass** (2026-12-08, `.agy/be-report.md`). **Hosted Supabase has not been tried** |
| Edge function (Hono on Deno) | Tested in Vitest/Node with fake doubles and exercised earlier on the local Supabase Deno runtime with real JWTs (sign-up, PHQ-9 item 9, 401 without JWT, `/me/export`, `/health`). `pg_cron` and live external providers not verified |
| Accessibility | Axe: 57 of 57 combinations pass. No manual keyboard, NVDA or real-device audit; Chromium only |
| Performance | First route about 190.9 KB gzipped (budget 200 KB). Load test not run |
| Crisis Follow-Through Loop ([docs/24](docs/24-crisis-followup.md), migrations 0005 and 0006) | Built. A high or crisis event follows five recorded steps, with overdue in-app notifications, student check-backs at 24 and 72 hours (server-side opt-out), and a warm handoff slot offer. Checked by hand and in `e2e/real` against a local Supabase; pgTAP 08 to 11 pass. Disabled for anonymous demo users (PHQ-9 item 9 shows local helplines only). **In-app only, not monitored 24/7, no service has agreed to answer, timings have no clinical review.** The Critical defect from the independent review (a reopened event was not escalated again) is fixed in migration 0007. The handoff and opt-out have unit, pgTAP and UI tests but no real-browser end-to-end check ([L52](docs/19-known-limitations.md)) |
| Lifeline Offline ([docs/25](docs/25-offline-pwa.md), [docs/26](docs/26-pwa-shell.md)) | Built. A hand-written service worker serves `/crisis` with the three helplines offline after one online visit; an encrypted per-user outbox queues offline mood entries and content-free crisis events (7 days, consent re-checked at send time). Note: offline restore for authenticated routes currently fails because `supabaseClient` is dynamically imported and omitted from `PRECACHE` (`.agy/e2e-report.md`). Tested in desktop Chromium and a local Supabase, **not on a phone**. Nobody is alerted while a device is offline; offline detection is the keyword list only (recall 0.70); Background Sync does nothing on iOS Safari. Hindi text not native-reviewed ([docs/27](docs/27-hindi-review.md)) |
| Security: frontend findings SEC-01, 02, 04, 05, 06, 07, 08 | See [docs/23](docs/23-frontend-security-audit.md) (SEC-03 High is fixed; SEC-07 `src/api.ts` and SEC-08 `mockData.ts` legacy files were cleared to empty stubs; remaining items open) |
| Ethics approval, survey, interviews, usability study (SUS), clinical advisor sign-off | **Not done** (student evidence placeholders remain in `docs/report`) |
| CI (`.github/workflows`, 5 workflows) | **Never run on a real runner** (repo has local commits on `main`, not run in GitHub Actions) |
| Hosted deployment (Supabase, Vercel) | **Not done** |

Tests: see [HANDOFF.md](HANDOFF.md) and [docs/18-testing-report.md](docs/18-testing-report.md) for per-lane results and dates (1051 Vitest tests passed and 2 skipped on 2026-12-09; 298 pgTAP tests in 20 files passed locally on 2026-12-08; 103 mocked E2E and 37 real-backend E2E tests passed on 2026-12-07).

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    spa["React 19 SPA\napp, features, domain, shared"]
    vault["Journal vault\nAES-GCM in the browser"]
  end
  subgraph Supabase["Supabase (Mumbai)"]
    auth["Auth (JWT)"]
    fn["Edge Function\nHono on Deno"]
    db[("Postgres 15 + RLS\n28 tables")]
  end
  claude["Claude API"]
  daily["Daily.co"]
  tele["Helplines\n14416, 1800-599-0019, 112"]

  spa --> vault
  spa -->|"sign in"| auth
  spa -->|"Bearer JWT"| fn
  spa -->|"RLS queries"| db
  fn --> db
  fn -->|"server-side key"| claude
  fn -->|"video tokens"| daily
  spa -.->|"tel: links"| tele
```

More diagrams (C4, ERD, UML) are in [docs/03-architecture.md](docs/03-architecture.md), [docs/04-erd.md](docs/04-erd.md) and [docs/05-uml.md](docs/05-uml.md). They have not been rendered by a tool.

## Quick start

Requirements: Node 22 and pnpm 10.34.3 (see `.mise.toml`).

```bash
pnpm install
```

Create `.env.local` in the project root (git-ignored; `.env.example` is the template):

```
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<your anon key>
VITE_FUNCTIONS_SLUG=server
```

For a full local backend instead of a hosted project, use the local Supabase stack (Supabase CLI `3.4.0` + Docker): see [docs/17-deployment-guide.md](docs/17-deployment-guide.md) (section 12.2) and [HANDOFF.md](HANDOFF.md). In short: configure `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` in `supabase/.env` (or placeholder strings locally if not testing Google login, since `supabase/config.toml` enables `[auth.external.google]`), then run `npx --yes supabase@3.4.0 start`, `npx --yes supabase@3.4.0 db reset`, `npx --yes supabase@3.4.0 functions serve --env-file supabase/.env`, and set `VITE_SUPABASE_URL=http://127.0.0.1:54321`, the anon key from `supabase status`, and `VITE_FUNCTIONS_SLUG=server`. Magic-link emails arrive in the local mail catcher at `http://127.0.0.1:54324`.

Then:

```bash
corepack pnpm@10.34.3 run dev
```

The dev server listens on the `PORT` variable (default 8443) with a strict port.

**One-click Demo (replaces the old offline preview).** The old client-side offline preview (`VITE_DEMO_MODE`, role picker, static portals) has been removed. On `/login`, clicking **Demo** (`डेमो`) calls `supabase.auth.signInAnonymously()`, runs `load_demo_data()` (26 sample moods + 3 screenings flagged `is_demo = true`), and opens `/dashboard` with a sticky `"Demo account. Sample data only."` banner and **Exit demo**. Demo accounts run against a real Supabase session and RLS, so a working Supabase URL and anon key with anonymous sign-ins enabled are required. Demo accounts **cannot** become counsellors, moderators, or admins, cannot use AI companion chat, book/cancel sessions, join video calls, post/report in peer circles, share data with counsellors, or raise `risk_events` / institutional aggregates (enforced by migration `0011` and Edge `403 DEMO_ACCOUNT_RESTRICTED`). See [docs/31-demo-data.md](docs/31-demo-data.md).

**Google sign-in setup.** `Login.tsx` provides **Continue with Google** alongside email magic links and **Demo**. Set `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` in `supabase/.env` locally (referenced by `supabase/config.toml` `[auth.external.google]`) or in Supabase Dashboard for hosted projects. See [docs/17-deployment-guide.md](docs/17-deployment-guide.md) (sections 7.1 and 12.2) and [`.env.example`](.env.example).

If `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` is missing, the app renders a configuration message with the 24/7 crisis helplines visible rather than crashing on boot.

Backend setup, secrets (`AI_PROVIDER`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `DAILY_API_KEY`, `ALLOWED_ORIGINS`), Vercel and GitHub Actions: [docs/17-deployment-guide.md](docs/17-deployment-guide.md), [supabase/README.md](supabase/README.md), and [docs/34-gemini-provider.md](docs/34-gemini-provider.md).

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Vite dev server |
| `pnpm build` | Production build into `dist/` |
| `pnpm preview` | Serve the production build |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` | ESLint (includes jsx-a11y) |
| `pnpm test` | Vitest, run once |
| `pnpm test:watch` | Vitest watch mode |
| `pnpm test:cov` | Vitest with V8 coverage (thresholds enforced in `vitest.config.ts`) |
| `pnpm test:e2e` | Playwright end-to-end and axe accessibility specs (Chromium, mocked Supabase routes via `e2e/helpers.ts`; plus the `pwa` project against a production build) |
| `pnpm test:e2e:real` | Real-backend Playwright project (needs the local Supabase stack; see [docs/29](docs/29-real-backend-e2e.md)) |
| `pnpm test:e2e:legacy` | Older `test_e2e.mjs` script |
| `pnpm format` / `pnpm format:check` | oxfmt |
| `node scripts/build-dataset.ts` | Rebuild the synthetic crisis dataset (`eval/dataset/dataset.jsonl`) |
| `node scripts/eval-keyword.ts` | Evaluate the keyword lexicon, no network |
| `node eval/splits/run-eval.ts both --write` | Lexicon v1 vs v2 on dev and heldout; writes `eval/results/keyword-v2.md` |
| `node scripts/eval-llm.ts` | LLM-only evaluation (needs `ANTHROPIC_API_KEY`, about 600 API calls) |
| `node scripts/eval-hybrid.ts --reuse-llm` | Hybrid evaluation (needs the key and `llm.json`) |
| `node scripts/eval-report.ts` | Merge results into `eval/results/comparison.md` |
| `supabase test db` | Run pgTAP tests (needs Supabase CLI `3.4.0`, Docker and `supabase start`; 298 tests in 20 files passed locally on 2026-12-08) |
| `node scripts/sync-lexicon.mjs` (`pnpm sync:lexicon`) | Regenerate the server lexicon from `src/domain/risk/lexicon.ts` |
| `node scripts/req-status.mjs` | Check the requirements traceability matrix in `docs/02-srs.md` |

The `node scripts/*.ts` commands need Node 22.6 or newer.

## Folder map

```
src/
  main.tsx, App.tsx          entry points
  app/                       routes, layouts, providers (auth, query, i18n)
  domain/                    pure logic: scoring, risk (lexicon, routing), crypto
  features/                  one folder per feature (mood, assessment, chat, journal, cbt,
                             doctors, community, counsellor, admin, consent, crisis, settings ...)
  shared/                    api client functions, supabase client, ui components
  locales/                   English and Hindi strings
supabase/
  migrations/                0001 to 0012 (29 tables, RLS, triggers, functions, follow-up loop, handoff, security fixes, realtime publication, demo data, chat persistence, encrypted blobs, anonymous demo + role hardening, post moderation guard)
  functions/server/          Edge Function (Hono, Deno)
  functions/_shared/         lexicon, PII redaction, types
  tests/                     20 pgTAP files
  seed.sql                   synthetic demo data
  openapi.yaml               API description
eval/                        crisis dataset, dev/heldout split, results
scripts/                     dataset build and evaluation scripts
e2e/                         Playwright specs
docs/                        capstone documentation (index below)
.github/workflows/           ci, e2e, security, pgtap, eval-nightly (never run on a runner)
```

## Documentation

Start at the index: [docs/00-README.md](docs/00-README.md).

| Doc | Topic |
|---|---|
| [01](docs/01-proposal.md) | Proposal |
| [02](docs/02-srs.md) | Requirements and traceability matrix |
| [03](docs/03-architecture.md), [04](docs/04-erd.md), [05](docs/05-uml.md) | Architecture, ERD, UML |
| [06](docs/06-threat-model.md), [07](docs/07-privacy-dpia.md), [08](docs/08-clinical-safety-case.md) | Threat model, privacy, clinical safety |
| [09](docs/09-ethics-and-study-protocol.md), [10](docs/10-test-plan.md), [11](docs/11-ai-evaluation-plan.md) | Ethics and study protocol, test plan, AI evaluation |
| [12](docs/12-risk-register.md), [13](docs/13-literature-review-outline.md), [14](docs/14-demo-script.md), [15](docs/15-roadmap.md) | Risks, literature outline, demo script, roadmap |
| [16](docs/16-user-manual.md), [17](docs/17-deployment-guide.md), [18](docs/18-testing-report.md) | User manual, deployment, testing report |
| [19](docs/19-known-limitations.md), [20](docs/20-final-report-outline.md) | Known limitations, final report outline |
| [21](docs/21-sql-audit.md), [22](docs/22-edge-function-tests.md), [23](docs/23-frontend-security-audit.md) | SQL audit and local execution, edge function tests, frontend security audit |
| [24](docs/24-crisis-followup.md), [25](docs/25-offline-pwa.md), [26](docs/26-pwa-shell.md), [27](docs/27-hindi-review.md) | Crisis follow-through loop, offline outbox, PWA shell, Hindi review |
| [28](docs/28-new-features-security-review.md), [29](docs/29-real-backend-e2e.md), [30](docs/30-feature-selection-tournament.md) | Independent security review, real-backend end-to-end tests, feature-selection tournament |
| [31](docs/31-demo-data.md), [32](docs/32-persistence-audit.md), [33](docs/33-chat-persistence-and-sync.md), [34](docs/34-gemini-provider.md) | Demo data contract, persistence audit, chat persistence & encrypted blob sync, Google Gemini AI provider |

## Privacy approach

Journal and thought-record content is encrypted in the browser with a key derived from a passphrase only the student knows. Data is not shared with the university or third parties; counsellors see context only through a time-limited, revocable grant; the dean's view is aggregate only with groups under 10 hidden. Students can export and erase their data. These are design goals. The database policies were executed on a local Supabase stack (298 pgTAP tests in 20 files pass locally on 2026-12-08) but not on a hosted project. One AI-assisted independent review was done (docs/28) and its findings were fixed; there has been no human penetration test, no OWASP ZAP scan, and no legal review.

## Licence

TODO: no licence file has been chosen. Until one is added, all rights are reserved by the author.
