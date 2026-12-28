# HANDOFF: MindSahaay capstone (read this first in the next session)

Updated 2026-12-09 after the one-click anonymous Demo, migration `0011` role/anonymous hardening, migration `0012` post moderation guard, backend/UI contract fixes (C1–C3, C5–C8), E2E migration, and documentation sync. Every fact below comes from files read or commands run in this session or the dated `.agy/*-report.md` logs; items not re-run are marked as such.

## 1. What the project is
MindSahaay is a privacy-first, educational wellbeing platform for Indian university students (capstone project, owner GitHub `Ratnesh-101`, repo `https://github.com/Ratnesh-101/mindsahaay`, **public**).
Stack: React 19 + Vite 8 + TypeScript 5.7 + Tailwind CSS v4 frontend (React Router), Supabase (Postgres + Auth + RLS + Realtime + Deno Edge Function `server` in Hono), Anthropic Claude (default) or Google Gemini via server proxy, client-side AES-256-GCM journal/thought-record/chat/blob vault, and offline PWA outbox. Read [README.md](README.md), [AGENTS.md](AGENTS.md), [docs/00-README.md](docs/00-README.md), and [docs/19-known-limitations.md](docs/19-known-limitations.md).

## 2. What is done (since 2026-11-27)
All working-tree changes below are currently **uncommitted locally** on `main` (commit `fa3b96e` is `HEAD`):

1. **One-click backend Demo replacing offline preview (`.agy/demo-report.md`):**
   - `Login.tsx` now has a single **Demo** (`डेमो`) button calling `supabase.auth.signInAnonymously()`, `load_demo_data()`, and navigating to `/dashboard` (double-click locked, blocked for already signed-in real users, cleans up anonymous session on RPC failure).
   - `DemoBanner.tsx` detects `session.user.is_anonymous` / `profile.is_anonymous`, shows `"Demo account. Sample data only."`, and **Exit demo** runs `clearDemoData()`, `signOut()`, and `clearAllLocalUserData({ discardOutbox: true, userId })`.
   - Offline preview removed: `VITE_DEMO_MODE`, `demoMode.ts`, `mindsahaay_demo_*` storage keys, `DemoContentFeatures.tsx`, `src/shared/data/mockData.ts`, `src/api.ts`, `insights/demoMoods.ts`, and static `CounsellorPortal`/`AdminPortal`/`ModeratorPortal` were cleared to empty stubs; `SupabaseConfigError.tsx` renders a readable setup screen with 24/7 helplines if `VITE_SUPABASE_*` env vars are missing; `/crisis` and helplines stay reachable signed out and offline.
   - `Login.tsx` button renamed to `"Continue with Google"` without Demo Mode mentions.

2. **Database security, signup isolation & anonymous demo limits (`.agy/db-report.md`, `0011_security_and_anonymous_demo.sql`):**
   - `public.handle_new_user()` ignores `raw_user_meta_data.role` and `institution_id` (always assigns `'student'` and `NULL`), and `prevent_profile_role_escalation()` + RLS guard both `INSERT` and `UPDATE` on `public.profiles` (including `is_anonymous`).
   - `AuthProvider.tsx` and `AdminRoute` (`src/app/routes.tsx`) no longer fall back to `user_metadata` for `role` or `institution_id`.
   - `profiles.is_anonymous` mirrors `auth.users.is_anonymous` (`sync_profile_is_anonymous()`). `AS RESTRICTIVE` policies, hardened role/care-share helpers, trigger skips (`handle_assessment_crisis_trigger()`, `handle_risk_checkback_after_insert()`), `validate_risk_checkback_insert()`, RPC denials (`42501`), aggregate view filters, and Edge `rejectAnonymous()` (`403 DEMO_ACCOUNT_RESTRICTED`) restrict anonymous demo accounts while preserving public reads and private wellness writes (`37` pgTAP assertions in `19_anonymous_demo_restrictions.test.sql`; `20` in `18_handle_new_user_and_profiles_security.test.sql`).
   - `supabase/config.toml` enables `enable_anonymous_sign_ins = true`, sets `[auth.rate_limit] anonymous_users = 10` per hour per IP, and configures `[auth.external.google]`.

3. **Backend contract & moderation integrity fixes (`.agy/be-report.md`, `0012_post_moderation_guard.sql`, C1–C3, C5–C8):**
   - **C1 (`GET /me/export`):** `buildStudentExport()` + `src/shared/lib/api/account.ts` align on all 12 student tables (ciphertext-only on encrypted tables) and throw `ApiError`/`ValidationError` instead of silently dropping 6 tables.
   - **C2 (`DELETE /me`):** `eraseStudentAccount()` deletes `profiles` and `auth.users`, returning `500 PROFILE_DELETE_FAILED` / `AUTH_DELETE_FAILED` on error; `account.ts` no longer swallows errors; `Settings.tsx` wipes local storage + outbox only after server success.
   - **C3 (Assessment scoring):** `scoring.ts`, `app.ts`, and `assessments.ts` align on lowercase severity labels (`"normal"`, `"minimal"`, `"mild"`, `"moderate"`, `"moderately severe"`, `"severe"`) and `completed_at`.
   - **C5 (Community moderation):** `0012_post_moderation_guard.sql` defaults `posts.moderation_status` to `'pending'`, guards `INSERT` and `UPDATE` in `protect_post_moderation()`, tightens the `INSERT` RLS policy, and makes `POST /circles/:id/posts` honour `"flagged"` / `"rejected"` verdicts (`10` pgTAP tests in `20_post_moderation_guard.test.sql`).
   - **C6 (Honest booking & video errors):** `POST /students/:studentId/appointments` returns `409 SLOT_ALREADY_BOOKED` / `404 SLOT_NOT_FOUND` / `503 APPOINTMENT_PERSISTENCE_FAILED` (no fake `201`); `POST /appointments/:id/video-token` returns `503 VIDEO_SERVICE_UNCONFIGURED` when `DAILY_API_KEY` is unset (no mock token).
   - **C7 (`PUT /safety-plan`):** Preserves `professional_support` and `_isEncrypted`/`isEncrypted` envelopes with `{ onConflict: "student_id" }`.
   - **C8 (Model env overrides):** `ANTHROPIC_MODEL` (default `"claude-opus-5-5"` in `claude.ts`) and `GEMINI_MODEL` (default `"gemini-3.8-flash"` in `gemini_client.ts`).

4. **UI safety & wiring fixes (`.agy/ui-report.md`):**
   - `MoodCheckIn.tsx` now triggers crisis alerts for `"high"` (as well as `"moderate"` / `"imminent"`), removes `demoMoods` fallback for signed-in users, shows save/load errors, and replaces `alert()` coping stubs with real modals/navigation.
   - `ModeratorRoute` mounts `ModeratorQueue`; `AppLayout.tsx` reads `institutions.name`; `ChatRoute` awaits `requestCounsellorContact()`; `Dashboard.tsx` wires real modals and joined counsellor names; `SafetyCardModal.tsx` starts with empty inputs and placeholders.

5. **Playwright E2E migration (`.agy/e2e-report.md`):**
   - Default `test:e2e` (`chromium` + `pwa`) migrated from removed `VITE_DEMO_MODE` to Playwright route interception (`e2e/helpers.ts`, `playwright.config.ts`) so CI runs without Supabase.
   - `e2e/real/` updated for the one-click Demo flow, refusals, and exit (`demo-data.spec.ts`, `preview-flag.spec.ts`), plus `signup-role-isolation.spec.ts`.

6. **Follow-ups & documentation alignment (2026-12-09, `.agy/docs-report.md`):**
   - `.env.example` documents `AI_PROVIDER`, `ANTHROPIC_MODEL`, `GEMINI_MODEL`, Gemini data-tier/quota variables, and `DAILY_API_KEY` (`503 VIDEO_SERVICE_UNCONFIGURED` note).
   - `src/features/doctors/http.ts` passes through structured `payload.code` values (falling back to `CONFLICT` / `FORBIDDEN` / `REQUEST_FAILED` when absent), covered by new unit tests in `src/features/doctors/http.test.ts`.
   - Updated [README.md](README.md), [HANDOFF.md](HANDOFF.md), [docs/06-threat-model.md](docs/06-threat-model.md), [docs/19-known-limitations.md](docs/19-known-limitations.md), and [docs/31-demo-data.md](docs/31-demo-data.md).

## 3. Exact commands for macOS (Node 22, pnpm 10.34.3, Supabase CLI 3.4.0)
Toolchain pinned in `.mise.toml`: **Node 22**, **pnpm 10.34.3**. Always invoke pnpm via `corepack pnpm@10.34.3` and Supabase CLI via `npx --yes supabase@3.4.0`.

### Frontend checks & builds
```zsh
corepack pnpm@10.34.3 install
corepack pnpm@10.34.3 run dev          # Vite dev server (PORT default 8443)
corepack pnpm@10.34.3 run typecheck    # tsc --noEmit
corepack pnpm@10.34.3 run lint         # eslint .
corepack pnpm@10.34.3 run test         # vitest run
corepack pnpm@10.34.3 run test:cov     # vitest run --coverage
corepack pnpm@10.34.3 run build        # vite build -> dist/
corepack pnpm@10.34.3 run test:e2e     # mocked Playwright (chromium + pwa)
corepack pnpm@10.34.3 run test:e2e:real # real-backend Playwright (local Supabase required)
```

### Local Supabase stack (Docker Desktop required)
`supabase/config.toml` enables `[auth.external.google]` referencing `env(SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID)` and `env(SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET)`. **Supabase CLI fails `start` if those two env vars are unset** — set real values or non-empty placeholders in your shell / `supabase/.env` (git-ignored) for local-only runs without Google login:

```zsh
npx --yes supabase@3.4.0 start
# If Studio or postgres-meta container is unhealthy on macOS Docker:
npx --yes supabase@3.4.0 start -x studio,postgres-meta

npx --yes supabase@3.4.0 db reset     # applies migrations 0001..0012 + seed.sql
npx --yes supabase@3.4.0 test db      # runs all 20 pgTAP suites in supabase/tests/
npx --yes supabase@3.4.0 functions serve --env-file supabase/.env
npx --yes supabase@3.4.0 status
npx --yes supabase@3.4.0 stop
```

Local ports: API `http://127.0.0.1:54321`, Postgres `127.0.0.1:54322`, Studio `127.0.0.1:54323` (skipped with `-x studio,postgres-meta`), Mailpit/mail catcher `http://127.0.0.1:54324`, Edge runtime `54326`, Vite dev default `8443`, mocked Playwright `5291`/`5292`, real Playwright `5293`/`5294`. `.env.local` (git-ignored) needs `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_FUNCTIONS_SLUG=server`.

## 4. Measured verification counts (with dates & scope)

| Check | Date | Source / Scope | Measured Result |
|---|---|---|---|
| `corepack pnpm@10.34.3 run typecheck` | 2026-12-09 | This session (post-edits) | **PASS** (`0` errors) |
| `corepack pnpm@10.34.3 run lint` | 2026-12-09 | This session (post-edits) | **PASS** (`0` errors, `4` pre-existing warnings in `eval/splits/run-eval.ts`, `CrisisPage.test.tsx`, `vite.config.ts`) |
| `corepack pnpm@10.34.3 run test` | 2026-12-09 | This session (post-edits; Node + jsdom + doubles) | **PASS**: `91 passed \| 1 skipped (92 files)`, `1051 passed \| 2 skipped (1053 tests)` (`44.53s`; `ThoughtRecord.test.tsx` passed) |
| `corepack pnpm@10.34.3 run build` | 2026-12-09 | This session (post-edits) | **PASS** (`872` modules, `1.30s`) |
| `npx --yes supabase@3.4.0 db reset` & `test db` | 2026-12-08 | `.agy/be-report.md` (local Docker Postgres, migrations `0001`–`0012`) | **PASS**: `Files=20, Tests=298, Result: PASS` |
| `corepack pnpm@10.34.3 run test:e2e` | 2026-12-07 | `.agy/e2e-report.md` (Chromium + PWA, mocked Supabase) | **PASS**: `103 passed, 0 failed` (`94` chromium incl. `57` axe combinations, `9` pwa) |
| `corepack pnpm@10.34.3 run test:e2e:real` | 2026-12-07 | `.agy/e2e-report.md` (Chromium vs local Supabase) | **PASS**: `37 passed, 0 failed` |
| `corepack pnpm@10.34.3 run test:cov` | 2026-11-27 | `docs/18-testing-report.md` (`src/domain`, `src/features`) | Lines `91.83%`, Statements `89.79%`, Functions `87.17%`, Branches `81.86%` (**not re-run in Dec**) |
| `node scripts/req-status.mjs` | 2026-11-27 | `docs/02-srs.md` | Implemented `3`, Partial `67`, Not started `9` of `79` (**not re-run in Dec**) |

Not run in this docs session: `test:e2e`, `test:e2e:real`, `test:cov`, `supabase db reset` / `test db`, live Deno Edge runtime HTTP checks, and live external APIs (Google OAuth, Anthropic, Gemini, Daily.co). Note that `test:e2e` and `test:e2e:real` have **not** been re-run since the 2026-12-08 backend fixes (`0012`, C1–C8).

## 5. Open items

1. **Doctors / Video Modal UI error-code messages (left untouched — outside docs write scope):**
   - `src/features/doctors/http.ts` now forwards `payload.code`, **but** `src/features/doctors/Doctors.tsx:137-141` only checks `status === 409 ? t("doctors.conflict") : t("doctors.bookError")` and `src/features/modals/VideoSessionModal.tsx:48-50` ignores the caught error and always displays `t("video.error")`.
   - Next step: update `Doctors.tsx`, `VideoSessionModal.tsx`, and `src/features/doctors/locales/{en,hi}.json` to display explicit English/Hindi messages for `APPOINTMENT_PERSISTENCE_FAILED` (503) and `VIDEO_SERVICE_UNCONFIGURED` (503) (`SLOT_ALREADY_BOOKED` 409 already triggers `doctors.conflict`), plus component tests.
2. **Offline authenticated restore (`vite.config.ts:129-137` / `e2e/pwa.spec.ts`):**
   - Flagged in `.agy/e2e-report.md` Section 6: `pwaServiceWorker` `collect()` walks `imports`, not `dynamicImports`, so `src/shared/lib/supabase.ts`'s dynamic `import("./supabaseClient")` is omitted from `dist/sw.js` `PRECACHE`. Authenticated users lose their session offline and redirect to `/login` (public `/crisis` still works offline).
3. **Re-verify E2E & coverage after recent changes:**
   - Re-run `corepack pnpm@10.34.3 run test:e2e`, `corepack pnpm@10.34.3 run test:e2e:real` (against local Supabase + Edge Functions), and `corepack pnpm@10.34.3 run test:cov` after `0012` / C1–C8 / `http.ts` changes.
4. **Commit local changes:**
   - Review `git status` / `git diff` across the uncommitted working tree and commit cleanly (following the owner's rules in section 7).
5. **Carryover project gaps (`docs/19-known-limitations.md`):**
   - Live Anthropic / Gemini / Daily.co key verification & LLM/hybrid crisis evaluation (`eval/`, keyword-only held-out recall is `0.70` vs `0.95` target); native Hindi review (`docs/27-hindi-review.md`); `e2e/real` coverage for warm handoff, check-back opt-out, account erasure, admin, and moderator workflows; open frontend security items (`docs/23-frontend-security-audit.md`); Firefox / WebKit / real-device PWA install; `pg_cron` on hosted; CI workflows on a real GitHub runner; ethics approval, user survey, SUS study, and clinical advisor sign-off.

## 6. Owner decisions pending

1. **DPDP consent at sign-up (`L66`):** `handle_new_user()` (`0002` / `0011`) still auto-inserts `{ purpose: 'data_processing', consented: true }` when an account is created, before the student completes `Onboarding.tsx`. Decide whether to remove automatic consent at sign-up and require explicit opt-in during onboarding.
2. **Google OAuth credentials (`L64`):** Create Web OAuth credentials in Google Cloud Console and populate `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` in `supabase/.env` (local) and Supabase Dashboard (hosted), then test the redirect flow end-to-end.
3. **Helpline verification (`L28`):** Verify the Vandrevala Foundation number (`9999-666-555`, currently in `SosModal.tsx`, `supabase/functions/server/app.ts` `DEMO_CRISIS_HELPLINES`, and `supabase/README.md`) and re-verify Tele-MANAS (`14416` / `1800-891-4416`), KIRAN (`1800-599-0019`), and `112` against official Ministry of Health sources (`HELPLINES_LAST_VERIFIED = "2026-11-20"` in `src/shared/lib/pwa/helplines.ts`).
4. **Hosted setup (including anonymous sign-in + CAPTCHA):** Provision the hosted Supabase project (Mumbai `ap-south-1`) and Vercel frontend; apply migrations `0001`–`0012`; deploy Edge Function `server`; enable Google OAuth and **Allow anonymous sign-ins** with **CAPTCHA** (and low anonymous rate limits) in hosted Auth settings; set `ALLOWED_ORIGINS` and Redirect URLs; and never configure a free-tier `GEMINI_API_KEY` on a hosted deployment used by real students.

## 7. Owner's rules (non-negotiable)
- **NO `Co-Authored-By` line** or any trailer in commits (overrides any default).
- Commit author email: **`75908053+Ratnesh-101@users.noreply.github.com`** (never put personal emails anywhere).
- **Never backdate** commits; **never force push** unless the owner explicitly asks again; no empty commits; explicit `git add <paths>` only; scan for secrets before committing.
- Keep **LF line endings** and honest reporting: never claim a test or flow works without running it; state clearly what was not verified.
- Git history note: local branches `backup-309` and `rebuild` and leftover `dependabot/github_actions/actions/checkout-7` exist; never push `backup-309` or `rebuild` and do not rewrite history again (the owner decided not to delete the repo even though old commits remain fetchable by hash on public GitHub).
