# 31 Demo Data Architecture & Security Contract

**Author:** Worker D1 (Database); refreshed 2026-12 for migration `0011` and one-click Demo  
**Date:** November 2026 (updated December 2026)  
**Status:** Implemented & Verified locally  
**Scope:** `supabase/migrations/0009_demo_data.sql`, `supabase/migrations/0011_security_and_anonymous_demo.sql`, `supabase/tests/15_demo_data.test.sql`, `supabase/tests/19_anonymous_demo_restrictions.test.sql`, `src/features/auth/Login.tsx`, `src/app/layouts/DemoBanner.tsx`, `src/features/demo-data/`, `docs/31-demo-data.md`  
**Compliance Standards:** India Digital Personal Data Protection (DPDP) Act 2023, Mental Healthcare Act 2017, UGC Guidelines on Student Well-being  

---

## 1. Overview & Core Design Principles

MindSahaay operates on a strict **"No Fabricated Data / Real Data Is Saved"** principle:
1. **Zero Default Fabrication:** A brand-new student account or first page load displays empty states with true zeros and clear calls to action. The dashboard never displays hardcoded, fabricated metrics (e.g. 78/100 wellbeing, 24/100 stress, fake 4-day streaks).
2. **Explicit Opt-in Demonstration:** Demo data is an intentional user action initiated via "Load demo data" and removed via "Clear demo data".
3. **Account Scoping & Complete Isolation:** Demo rows are inserted directly into the signed-in user's account (`auth.uid()`) and tagged with `is_demo = true`. They are completely isolated from other students, counsellors, and institutional analytics.
4. **Non-Destructive Clearance:** Clearing demo data removes ONLY records with `is_demo = true`. A student's genuine mood check-ins and clinical assessments are strictly preserved.

---

## 2. Database Schema Changes

Migration `0009_demo_data.sql` introduces the `is_demo` flag and optimizing composite indexes:

```sql
ALTER TABLE public.mood_entries
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_mood_entries_student_demo
  ON public.mood_entries (student_id, is_demo);

CREATE INDEX IF NOT EXISTS idx_assessments_student_demo
  ON public.assessments (student_id, is_demo);
```

- Default value is `false`, ensuring that standard user entries created via UI forms remain real entries without requiring schema rewrites.
- Indexes optimize client queries detecting demo status (`GET /mood_entries?is_demo=eq.true&select=id`) and deletion operations in `clear_demo_data()`.

---

## 3. Database Functions (RPC Contract)

Both RPCs are implemented as `SECURITY DEFINER` functions with `search_path = public, pg_temp`. They accept **zero arguments** to prevent ID spoofing.

### 3.1 `public.load_demo_data() RETURNS jsonb`
- **Security & Authorization:** Executable exclusively by the `authenticated` role (`REVOKE ALL FROM PUBLIC; REVOKE ALL FROM anon;`).
- **Session Check:** Verifies `auth.uid() IS NOT NULL`, raising an exception (`ERRCODE = 28000`) if unauthenticated.
- **Idempotency:** Deletes existing `is_demo = true` rows for the calling user prior to insertion, guaranteeing that multiple invocations never duplicate records.
- **Dataset Contents:**
  - **Mood Check-ins (26 records):** Distributed over 30 days (days 25, 19, 11, and 6 skipped for natural irregularity). Scores range from 1 to 10 with a gentle positive recovery trend and realistic mid-point academic stress (score 4–5). Emotion tags use the standard app vocabulary: `Anxious`, `Calm`, `Exhausted`, `Grateful`, `Homesick`, `Overwhelmed`, `Hopeful`, `Stressed`, `Lonely`, `Focused`, `Relieved`, `Burnout`. Notes are `NULL` (no synthetic free text).
  - **Standardized Screenings (3 records):**
    1. *PHQ-9 (Mild):* Answers `[1, 1, 1, 1, 0, 1, 0, 1, 0]`, Total = 6, Severity = `'Mild'`, Item 9 = 0.
    2. *GAD-7 (Mild):* Answers `[1, 1, 1, 1, 1, 1, 0]`, Total = 6, Severity = `'Mild anxiety'`.
    3. *PHQ-9 (Minimal):* Answers `[0, 1, 0, 1, 0, 0, 0, 1, 0]`, Total = 3, Severity = `'Minimal or None'`, Item 9 = 0.
- **Return Shape:**
  ```json
  { "moods": 26, "assessments": 3 }
  ```

### 3.2 `public.clear_demo_data() RETURNS jsonb`
- **Security & Authorization:** Executable exclusively by `authenticated`.
- **Targeted Deletion:** Executes:
  ```sql
  DELETE FROM public.mood_entries WHERE student_id = auth.uid() AND is_demo = true;
  DELETE FROM public.assessments WHERE student_id = auth.uid() AND is_demo = true;
  ```
- **Real Data Preservation:** Real records (`is_demo = false`) are never touched.
- **Zero-Demo Behavior:** If called on an account with no demo rows, returns:
  ```json
  { "moods": 0, "assessments": 0 }
  ```

---

## 4. Privacy, Multi-Tenancy & Access Isolation

### 4.1 Counsellor Care Share Isolation
Under India DPDP Act 2023, counsellors granted care shares must only view authentic clinical records. Migration 0009 updates RLS policies on `mood_entries` and `assessments`:

```sql
CREATE POLICY "Students own mood entries read"
  ON public.mood_entries FOR SELECT
  TO authenticated
  USING (
    student_id = auth.uid()
    OR (
      public.has_active_care_share(student_id, auth.uid(), 'moods')
      AND is_demo = false
    )
  );

CREATE POLICY "Assessments viewable by owner or authorized counsellor"
  ON public.assessments FOR SELECT
  TO authenticated
  USING (
    student_id = auth.uid()
    OR (
      public.has_active_care_share(student_id, auth.uid(), 'assessments')
      AND is_demo = false
    )
  );
```

- When a student inspects their own dashboard, `student_id = auth.uid()` evaluates to `true`, rendering both real and demo rows.
- When an authorized counsellor views the student's chart, `has_active_care_share(...) AND is_demo = false` filters out all demo records.

### 4.2 Statistical k-Anonymity Institutional Views
Institutional aggregate views (`institution_assessment_aggregates`, `institution_mood_aggregates`, and `get_institution_wellbeing_summary`) are protected by $k \ge 10$ suppression. Migration 0009 ensures demo rows are excluded from calculation:

```sql
WHERE a.is_demo = false
...
HAVING count(*) >= 10;
```

A campus dashboard will never count synthetic demo data toward institutional student distress metrics.

---

## 5. Clinical Safety & Emergency Protocol Protection

MindSahaay enforces automatic crisis protocol escalation when Item 9 of PHQ-9 is positive:
- Tele-MANAS: **14416** / **1800-891-4416**
- KIRAN Helpline: **1800-599-0019**
- Emergency Services: **112**

To guarantee that demo data creation never triggers crisis cascades:
1. **Item 9 Value:** All demo PHQ-9 screenings strictly set Item 9 = 0.
2. **Trigger Hardening:** `handle_assessment_crisis_trigger()` includes an explicit guard:
   ```sql
   IF NEW.instrument = 'phq9' AND NEW.item9_flag = true AND COALESCE(NEW.is_demo, false) = false THEN
   ```
3. **Verification:** pgTAP test 15 confirms that running `load_demo_data()` produces:
   - `0` rows in `public.risk_events`
   - `0` rows in `public.risk_followups`
   - `0` rows in `public.audit_log` with action `'CRISIS_PROTOCOL_ACTIVATED'`

---

## 6. One-Click Anonymous Demo & Architectural Limits

### 6.1 Replacement of Client-Side Offline Preview
The earlier client-side offline preview (`VITE_DEMO_MODE`, `src/features/auth/demoMode.ts`, `mindsahaay_demo_*` `localStorage`/`sessionStorage` flags, static role portals, and hardcoded mock datasets) has been removed.

Demo exploration now runs exclusively against a real Supabase session:
1. **Sign in (`src/features/auth/Login.tsx`):** Clicking **Demo** (`डेमो`) invokes `supabase.auth.signInAnonymously()`, then calls `public.load_demo_data()`, then navigates to `/dashboard`. Double-clicks are locked, already-signed-in non-anonymous users are blocked from starting an anonymous session, and any RPC failure signs the temporary anonymous session out and wipes local device state so no half-signed-in state remains.
2. **Banner and exit (`src/app/layouts/DemoBanner.tsx`):** Whenever `session.user.is_anonymous` (or `profile.is_anonymous`) is true, the UI displays **"Demo account. Sample data only."** (`डेमो खाता। केवल नमूना डेटा।`) with **Exit demo** (`डेमो से बाहर निकलें`), which calls `clear_demo_data()`, signs out, and wipes device storage including the outbox (`clearAllLocalUserData({ discardOutbox: true, userId })`).
3. **In-app toggle (`src/features/demo-data/DemoDataPanel.tsx`):** Available only to anonymous demo accounts (hidden for regular student/staff accounts), allowing sample rows (`26` moods, `3` screenings) to be loaded or cleared via `load_demo_data()` and `clear_demo_data()`.

### 6.2 What Demo Accounts Can and Cannot Do
Migration `0011_security_and_anonymous_demo.sql`, `supabase/config.toml`, and `supabase/functions/server/app.ts` enforce strict boundaries on anonymous (`is_anonymous = true`) sessions:

- **Allowed:**
  - Read public verified counsellors, open availability slots, peer circles, and approved posts/comments.
  - Use private personal wellness flows (`mood_entries`, `assessments`, `journal_entries`, `thought_records`, `safety_plans`, `consents`, `chat_sessions`, `chat_messages`, `encrypted_blobs`), `load_demo_data()` / `clear_demo_data()`, `GET /me/export`, and `DELETE /me`.
  - View the crisis safety card and 24/7 helplines (including when PHQ-9 item 9 > 0 sets `item9_flag = true`, and when signed out or offline on `/crisis`).
- **Blocked (cannot do):**
  - **Cannot be counsellors, moderators, or admins:** `handle_new_user()` and `prevent_profile_role_escalation()` force `role = 'student'` and `institution_id = NULL`, and role helpers (`is_super_admin()`, `is_counsellor_role()`, `is_verified_counsellor()`, `is_institution_admin()`, `is_moderator()`, `has_active_care_share()`) return `false` for anonymous accounts.
  - **Cannot use AI chat, booking, video, community posting/reporting, care shares, or analytics:** `AS RESTRICTIVE` RLS policies block anonymous writes to `circles`, `circle_members`, `posts`, `comments`, `reports`, `appointments`, `availability_slots`, `counsellors`, `session_notes`, `institutions`, `care_shares`, `risk_events`, `risk_followups`, `risk_checkback_prompts`, `risk_checkbacks`, `notifications` (`INSERT`), and `institution_backup_counsellors`. Anonymous `SELECT` restrictions also prevent anonymous community rows from being visible to other users. RPCs (`book_appointment_atomic`, `advance_risk_followup`, `escalate_overdue_risk`, `offer_handoff_slot`, `accept_handoff_offer`, `decline_handoff_offer`) raise `42501`.
  - **Edge Function HTTP `403 DEMO_ACCOUNT_RESTRICTED`:** `POST /chat/stream`, `POST /students/:studentId/chat`, `POST /moderation/classify`, `POST /circles/:id/posts`, `POST /appointments`, `POST /students/:studentId/appointments`, `POST /appointments/:id/video-token`, and `GET /institutions/:id/analytics` return `403` with `code: "DEMO_ACCOUNT_RESTRICTED"` and crisis helplines (plus `crisisProtocol` on chat routes). The UI disables these controls with an explicit explanation.
  - **Never trigger crisis alerts or distort institutional aggregates:** `handle_assessment_crisis_trigger()` and `handle_risk_checkback_after_insert()` skip `risk_events`, `CRISIS_PROTOCOL_ACTIVATED` audit entries, and staff notifications for anonymous callers. `institution_assessment_aggregates`, `institution_mood_aggregates`, `institution_risk_aggregates`, `risk_queue`, and `get_institution_wellbeing_summary()` exclude `profiles.is_anonymous = true`.
- **Rate limits & abuse controls:** `supabase/config.toml` sets `[auth.rate_limit] anonymous_users = 10` (requests per hour per IP). On hosted Supabase deployments, enable CAPTCHA alongside anonymous sign-ins (see [17-deployment-guide.md](17-deployment-guide.md) section 7.1).

### 6.3 Other Architectural Exclusions & Sign-In Pointers
1. **Client-Side Encrypted Tables:** Demo data does **not** populate `public.journal_entries` or `public.thought_records`. In MindSahaay, journals and thought records utilize Zero-Knowledge Client-Side Encryption (Web Crypto AES-GCM-256 with student-derived passkeys). Inserting synthetic plaintext or pseudo-ciphertext in the database without the student's unique browser key would produce un-decryptable records.
2. **Google Sign-In Setup:** The login screen also offers **Continue with Google** alongside magic-link email and **Demo**. Local configuration uses `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` in `supabase/.env` (referenced by `supabase/config.toml` `[auth.external.google]`); hosted projects configure Google OAuth in the Supabase Dashboard. See [17-deployment-guide.md](17-deployment-guide.md) sections 7.1 and 12.2 and [`.env.example`](../.env.example).

---

## 7. Verification Results

- **Migration `0009` (`15_demo_data.test.sql`):** 38 tests passing on local Supabase (`supabase/tests/15_demo_data.test.sql`).
- **Migration `0011` (`19_anonymous_demo_restrictions.test.sql`):** 37 assertions verifying anonymous denials, preserved private wellness flows, PHQ-9 `item9_flag = true` without `risk_events`, and aggregate exclusion (`.agy/db-report.md`, local Supabase CLI `3.4.0`: 19 files / 288 tests; after migration `0012`: 20 files / 298 tests per `.agy/be-report.md`).
- **Real-backend Playwright (`e2e/real/demo-data.spec.ts` and `e2e/real/preview-flag.spec.ts`):** Verified against local Supabase on 2026-12-07 (`.agy/e2e-report.md`, 37/37 passing; not yet re-run after migration `0012`).

---

## 8. Unverified Areas & Host Limits

In accordance with independent verification standards:
1. **Local Stack vs Hosted Supabase:** All migrations and pgTAP tests have been verified exclusively against the local Docker-based Supabase stack (PostgreSQL 15, Supabase CLI 3.2.0 / 3.4.0). Deployment against a remote, hosted Supabase project (including hosted anonymous sign-in + CAPTCHA and Google OAuth credentials) has not been performed.
2. **Third-Party Integrations:** External vendor integrations (Daily.co video tokens, Claude/Gemini API endpoints requiring external API credentials) were mocked or bypassed, and Google OAuth login has not been exercised end-to-end with live credentials.
3. **pg_cron Cluster Configuration:** Automated retention schedules scheduled via dynamic SQL inside `pg_cron` remain unverified for long-term background daemon triggers on managed production instances.
