-- ==============================================================================
-- Migration: 0011_security_and_anonymous_demo.sql
-- Project: MindSahaay (Digital Mental Health Platform for Indian HEIs)
-- Description:
--   1. Prevent privilege escalation via signup user_metadata (always assign
--      'student' role and NULL institution_id in handle_new_user(), and harden
--      INSERT/UPDATE on public.profiles).
--   2. Sync public.profiles.is_anonymous from auth.users.is_anonymous and expose
--      JWT + profile anonymous-account helpers.
--   3. Restrict anonymous (one-click demo) accounts across all shared, paid,
--      clinical, booking, community, care-share, crisis escalation, and
--      institutional aggregate surfaces while preserving public reads, private
--      wellness writes, and load_demo_data()/clear_demo_data().
-- ==============================================================================

-- ==============================================================================
-- 1. Track Anonymous Account Status on public.profiles
-- ==============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_anonymous boolean NOT NULL DEFAULT false;

-- Backfill existing profiles from auth.users when auth.users.is_anonymous exists
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'auth'
         AND table_name = 'users'
         AND column_name = 'is_anonymous'
     ) THEN
    UPDATE public.profiles p
    SET is_anonymous = COALESCE(u.is_anonymous, false)
    FROM auth.users u
    WHERE u.id = p.id
      AND p.is_anonymous IS DISTINCT FROM COALESCE(u.is_anonymous, false);
  END IF;
END $$;

-- ==============================================================================
-- 2. Anonymous Detection Helpers
-- ==============================================================================

-- Reads JWT claim `is_anonymous` set by Supabase Auth for anonymous sessions.
CREATE OR REPLACE FUNCTION public.is_anonymous_user()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    CASE
      WHEN NULLIF(current_setting('request.jwt.claim.is_anonymous', true), '') IS NOT NULL
      THEN (current_setting('request.jwt.claim.is_anonymous', true))::boolean
      ELSE NULL
    END,
    CASE
      WHEN NULLIF(current_setting('request.jwt.claims', true), '') IS NOT NULL
      THEN (current_setting('request.jwt.claims', true)::jsonb ->> 'is_anonymous')::boolean
      ELSE NULL
    END,
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_anonymous_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_anonymous_user() TO anon, authenticated, service_role;

-- Checks whether a specific profile is marked anonymous (RLS-recursion safe).
CREATE OR REPLACE FUNCTION public.is_anonymous_profile(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_user_id IS NULL THEN false
    ELSE COALESCE((SELECT p.is_anonymous FROM public.profiles p WHERE p.id = p_user_id), false)
  END;
$$;

REVOKE ALL ON FUNCTION public.is_anonymous_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_anonymous_profile(uuid) TO authenticated, service_role;

-- Combined caller check: true if JWT carries is_anonymous=true OR caller's profile is anonymous.
CREATE OR REPLACE FUNCTION public.is_caller_anonymous()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_anonymous_user()
      OR COALESCE((SELECT p.is_anonymous FROM public.profiles p WHERE p.id = auth.uid()), false);
$$;

REVOKE ALL ON FUNCTION public.is_caller_anonymous() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_caller_anonymous() TO authenticated, service_role;

-- ==============================================================================
-- 3. Harden Signup Profile Creation & Profile INSERT/UPDATE Escalation Guards
-- ==============================================================================

-- Every newly signed-up user MUST be created as 'student' with NULL institution_id.
-- User-supplied raw_user_meta_data.role and raw_user_meta_data.institution_id are ignored.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_role public.user_role := 'student';
  v_alias text;
  v_locale text := 'en';
  v_institution_id uuid := NULL;
  v_is_anonymous boolean := false;
BEGIN
  v_alias := COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'alias'), ''),
    'Student-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
  );

  IF NULLIF(btrim(new.raw_user_meta_data->>'locale'), '') IS NOT NULL THEN
    v_locale := btrim(new.raw_user_meta_data->>'locale');
  END IF;

  v_is_anonymous := COALESCE((to_jsonb(new)->>'is_anonymous')::boolean, false);

  PERFORM set_config('app.internal_auth_sync', 'true', true);

  INSERT INTO public.profiles (
    id,
    role,
    alias,
    locale,
    institution_id,
    is_anonymous,
    avatar_seed,
    created_at,
    updated_at
  ) VALUES (
    new.id,
    v_role,
    v_alias,
    v_locale,
    v_institution_id,
    v_is_anonymous,
    substr(new.id::text, 1, 8),
    now(),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    updated_at = now(),
    alias = EXCLUDED.alias,
    locale = EXCLUDED.locale,
    is_anonymous = EXCLUDED.is_anonymous;

  PERFORM set_config('app.internal_auth_sync', 'false', true);

  -- Record initial consent ledger entry for DPDP Act 2023 compliance
  INSERT INTO public.consents (
    student_id,
    purpose,
    consented,
    policy_version,
    granted_at
  ) VALUES (
    new.id,
    'data_processing'::public.consent_purpose,
    true,
    '2023.1-DPDP',
    now()
  );

  RETURN new;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.internal_auth_sync', 'false', true);
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon;

-- Keep public.profiles.is_anonymous in sync if auth.users.is_anonymous changes
CREATE OR REPLACE FUNCTION public.sync_profile_is_anonymous()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_anonymous boolean := COALESCE((to_jsonb(NEW)->>'is_anonymous')::boolean, false);
BEGIN
  PERFORM set_config('app.internal_auth_sync', 'true', true);

  UPDATE public.profiles
  SET is_anonymous = v_is_anonymous,
      updated_at = now()
  WHERE id = NEW.id
    AND is_anonymous IS DISTINCT FROM v_is_anonymous;

  PERFORM set_config('app.internal_auth_sync', 'false', true);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.internal_auth_sync', 'false', true);
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_profile_is_anonymous() FROM PUBLIC, anon;

DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'auth'
         AND table_name = 'users'
         AND column_name = 'is_anonymous'
     ) THEN
    DROP TRIGGER IF EXISTS trg_sync_profile_is_anonymous ON auth.users;
    CREATE TRIGGER trg_sync_profile_is_anonymous
      AFTER UPDATE OF is_anonymous ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION public.sync_profile_is_anonymous();
  END IF;
END $$;

-- Harden profile privilege guard across BOTH INSERT and UPDATE.
CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_internal_auth_sync boolean :=
    current_setting('app.internal_auth_sync', true) = 'true' AND pg_trigger_depth() >= 2;
BEGIN
  IF public.is_trusted_backend() OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role IS DISTINCT FROM 'student'::public.user_role THEN
      RAISE EXCEPTION 'Unauthorized: New profiles must have student role'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.institution_id IS NOT NULL THEN
      RAISE EXCEPTION 'Unauthorized: Users cannot self-assign institution affiliation'
        USING ERRCODE = '42501';
    END IF;

    IF NOT v_internal_auth_sync AND NEW.is_anonymous IS DISTINCT FROM public.is_anonymous_user() THEN
      RAISE EXCEPTION 'Unauthorized: Users cannot spoof anonymous status'
        USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Unauthorized: Users cannot modify their own role';
    END IF;

    IF NEW.institution_id IS DISTINCT FROM OLD.institution_id THEN
      RAISE EXCEPTION 'Unauthorized: Users cannot modify their institution affiliation'
        USING ERRCODE = '42501';
    END IF;

    IF NOT v_internal_auth_sync AND NEW.is_anonymous IS DISTINCT FROM OLD.is_anonymous THEN
      RAISE EXCEPTION 'Unauthorized: Users cannot modify their anonymous status'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_profile_role_escalation() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_role_escalation
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_role_escalation();

-- Tighten profiles INSERT RLS policy alongside trigger defense
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      id = auth.uid()
      AND role = 'student'::public.user_role
      AND institution_id IS NULL
      AND is_anonymous = public.is_anonymous_user()
    )
    OR public.is_super_admin()
  );

-- ==============================================================================
-- 4. Harden Role & Care-Share Helper Functions Against Anonymous Accounts
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT NOT public.is_anonymous_user()
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND role = 'super_admin'
        AND is_anonymous = false
    );
$$;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_counsellor_role(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user
      AND role = 'counsellor'
      AND is_anonymous = false
  );
$$;

REVOKE ALL ON FUNCTION public.is_counsellor_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_counsellor_role(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_verified_counsellor(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.counsellors c
    JOIN public.profiles p ON p.id = c.id
    WHERE c.id = p_id
      AND c.verified = true
      AND p.role = 'counsellor'
      AND p.is_anonymous = false
  );
$$;

REVOKE ALL ON FUNCTION public.is_verified_counsellor(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_verified_counsellor(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_institution_admin(p_institution_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT NOT public.is_anonymous_user()
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND role = 'institution_admin'
        AND institution_id = p_institution_id
        AND is_anonymous = false
    );
$$;

REVOKE ALL ON FUNCTION public.is_institution_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_institution_admin(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_moderator()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT NOT public.is_anonymous_user()
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND role IN ('moderator', 'super_admin')
        AND is_anonymous = false
    );
$$;

REVOKE ALL ON FUNCTION public.is_moderator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_moderator() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_joinable_circle(p_circle_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT NOT public.is_caller_anonymous()
    AND EXISTS (
      SELECT 1 FROM public.circles c
      WHERE c.id = p_circle_id AND (c.is_private = false OR public.is_moderator())
    );
$$;

REVOKE ALL ON FUNCTION public.is_joinable_circle(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_joinable_circle(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_active_care_share(
  p_student_id uuid,
  p_counsellor_id uuid,
  p_scope_item text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (public.is_trusted_backend() OR NOT public.is_anonymous_user())
    AND NOT public.is_anonymous_profile(p_student_id)
    AND NOT public.is_anonymous_profile(p_counsellor_id)
    AND EXISTS (
      SELECT 1 FROM public.care_shares cs
      WHERE cs.student_id = p_student_id
        AND cs.counsellor_id = p_counsellor_id
        AND cs.active = true
        AND cs.revoked_at IS NULL
        AND (cs.expires_at IS NULL OR cs.expires_at > now())
        AND (p_scope_item = ANY(cs.scope) OR 'all' = ANY(cs.scope))
        AND EXISTS (
          SELECT 1 FROM public.counsellors c
          WHERE c.id = cs.counsellor_id AND c.verified = true
        )
    );
$$;

REVOKE ALL ON FUNCTION public.has_active_care_share(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_care_share(uuid, uuid, text) TO authenticated, service_role;

-- ==============================================================================
-- 5. Restrictive RLS Policies Blocking Anonymous Actions Across Shared/Staff Surfaces
-- ==============================================================================
-- Anonymous users retain read access to public content (institutions, verified
-- counsellors, availability slots, circles, approved posts/comments) and full
-- read/write access to their own private rows (mood_entries, assessments,
-- journal_entries, thought_records, safety_plans, consents, chat_sessions,
-- chat_messages, encrypted_blobs, own profile/audit_log).

-- 5.1 Community Circles, Members, Posts, Comments, Reports
DROP POLICY IF EXISTS "restrict_anon_circles_insert" ON public.circles;
CREATE POLICY "restrict_anon_circles_insert" ON public.circles AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_circles_update" ON public.circles;
CREATE POLICY "restrict_anon_circles_update" ON public.circles AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_circles_delete" ON public.circles;
CREATE POLICY "restrict_anon_circles_delete" ON public.circles AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_circle_members_select" ON public.circle_members;
CREATE POLICY "restrict_anon_circle_members_select" ON public.circle_members AS RESTRICTIVE
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR NOT public.is_anonymous_profile(user_id));
DROP POLICY IF EXISTS "restrict_anon_circle_members_insert" ON public.circle_members;
CREATE POLICY "restrict_anon_circle_members_insert" ON public.circle_members AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_circle_members_update" ON public.circle_members;
CREATE POLICY "restrict_anon_circle_members_update" ON public.circle_members AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_circle_members_delete" ON public.circle_members;
CREATE POLICY "restrict_anon_circle_members_delete" ON public.circle_members AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_posts_select" ON public.posts;
CREATE POLICY "restrict_anon_posts_select" ON public.posts AS RESTRICTIVE
  FOR SELECT TO authenticated USING (author_id = auth.uid() OR NOT public.is_anonymous_profile(author_id));
DROP POLICY IF EXISTS "restrict_anon_posts_insert" ON public.posts;
CREATE POLICY "restrict_anon_posts_insert" ON public.posts AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_posts_update" ON public.posts;
CREATE POLICY "restrict_anon_posts_update" ON public.posts AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_posts_delete" ON public.posts;
CREATE POLICY "restrict_anon_posts_delete" ON public.posts AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_comments_select" ON public.comments;
CREATE POLICY "restrict_anon_comments_select" ON public.comments AS RESTRICTIVE
  FOR SELECT TO authenticated USING (author_id = auth.uid() OR NOT public.is_anonymous_profile(author_id));
DROP POLICY IF EXISTS "restrict_anon_comments_insert" ON public.comments;
CREATE POLICY "restrict_anon_comments_insert" ON public.comments AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_comments_update" ON public.comments;
CREATE POLICY "restrict_anon_comments_update" ON public.comments AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_comments_delete" ON public.comments;
CREATE POLICY "restrict_anon_comments_delete" ON public.comments AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_reports_insert" ON public.reports;
CREATE POLICY "restrict_anon_reports_insert" ON public.reports AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_reports_update" ON public.reports;
CREATE POLICY "restrict_anon_reports_update" ON public.reports AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_reports_delete" ON public.reports;
CREATE POLICY "restrict_anon_reports_delete" ON public.reports AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

-- 5.2 Booking, Slots, Counsellors, Session Notes, Institutions
DROP POLICY IF EXISTS "restrict_anon_appointments_insert" ON public.appointments;
CREATE POLICY "restrict_anon_appointments_insert" ON public.appointments AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_appointments_update" ON public.appointments;
CREATE POLICY "restrict_anon_appointments_update" ON public.appointments AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_appointments_delete" ON public.appointments;
CREATE POLICY "restrict_anon_appointments_delete" ON public.appointments AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_availability_slots_insert" ON public.availability_slots;
CREATE POLICY "restrict_anon_availability_slots_insert" ON public.availability_slots AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_availability_slots_update" ON public.availability_slots;
CREATE POLICY "restrict_anon_availability_slots_update" ON public.availability_slots AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_availability_slots_delete" ON public.availability_slots;
CREATE POLICY "restrict_anon_availability_slots_delete" ON public.availability_slots AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_counsellors_insert" ON public.counsellors;
CREATE POLICY "restrict_anon_counsellors_insert" ON public.counsellors AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_counsellors_update" ON public.counsellors;
CREATE POLICY "restrict_anon_counsellors_update" ON public.counsellors AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_counsellors_delete" ON public.counsellors;
CREATE POLICY "restrict_anon_counsellors_delete" ON public.counsellors AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_session_notes_all" ON public.session_notes;
CREATE POLICY "restrict_anon_session_notes_all" ON public.session_notes AS RESTRICTIVE
  FOR ALL TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_institutions_insert" ON public.institutions;
CREATE POLICY "restrict_anon_institutions_insert" ON public.institutions AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_institutions_update" ON public.institutions;
CREATE POLICY "restrict_anon_institutions_update" ON public.institutions AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_institutions_delete" ON public.institutions;
CREATE POLICY "restrict_anon_institutions_delete" ON public.institutions AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

-- 5.3 Care Shares, Risk Events, Crisis Follow-up, Check-backs, Notifications, Backups
DROP POLICY IF EXISTS "restrict_anon_care_shares_insert" ON public.care_shares;
CREATE POLICY "restrict_anon_care_shares_insert" ON public.care_shares AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_care_shares_update" ON public.care_shares;
CREATE POLICY "restrict_anon_care_shares_update" ON public.care_shares AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_care_shares_delete" ON public.care_shares;
CREATE POLICY "restrict_anon_care_shares_delete" ON public.care_shares AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_risk_events_insert" ON public.risk_events;
CREATE POLICY "restrict_anon_risk_events_insert" ON public.risk_events AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_events_update" ON public.risk_events;
CREATE POLICY "restrict_anon_risk_events_update" ON public.risk_events AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_events_delete" ON public.risk_events;
CREATE POLICY "restrict_anon_risk_events_delete" ON public.risk_events AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_risk_followups_insert" ON public.risk_followups;
CREATE POLICY "restrict_anon_risk_followups_insert" ON public.risk_followups AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_followups_update" ON public.risk_followups;
CREATE POLICY "restrict_anon_risk_followups_update" ON public.risk_followups AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_followups_delete" ON public.risk_followups;
CREATE POLICY "restrict_anon_risk_followups_delete" ON public.risk_followups AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_risk_checkback_prompts_insert" ON public.risk_checkback_prompts;
CREATE POLICY "restrict_anon_risk_checkback_prompts_insert" ON public.risk_checkback_prompts AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_checkback_prompts_update" ON public.risk_checkback_prompts;
CREATE POLICY "restrict_anon_risk_checkback_prompts_update" ON public.risk_checkback_prompts AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_checkback_prompts_delete" ON public.risk_checkback_prompts;
CREATE POLICY "restrict_anon_risk_checkback_prompts_delete" ON public.risk_checkback_prompts AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_risk_checkbacks_insert" ON public.risk_checkbacks;
CREATE POLICY "restrict_anon_risk_checkbacks_insert" ON public.risk_checkbacks AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_checkbacks_update" ON public.risk_checkbacks;
CREATE POLICY "restrict_anon_risk_checkbacks_update" ON public.risk_checkbacks AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_risk_checkbacks_delete" ON public.risk_checkbacks;
CREATE POLICY "restrict_anon_risk_checkbacks_delete" ON public.risk_checkbacks AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_notifications_insert" ON public.notifications;
CREATE POLICY "restrict_anon_notifications_insert" ON public.notifications AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());

DROP POLICY IF EXISTS "restrict_anon_backup_counsellors_insert" ON public.institution_backup_counsellors;
CREATE POLICY "restrict_anon_backup_counsellors_insert" ON public.institution_backup_counsellors AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_backup_counsellors_update" ON public.institution_backup_counsellors;
CREATE POLICY "restrict_anon_backup_counsellors_update" ON public.institution_backup_counsellors AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_caller_anonymous()) WITH CHECK (NOT public.is_caller_anonymous());
DROP POLICY IF EXISTS "restrict_anon_backup_counsellors_delete" ON public.institution_backup_counsellors;
CREATE POLICY "restrict_anon_backup_counsellors_delete" ON public.institution_backup_counsellors AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_caller_anonymous());

-- ==============================================================================
-- 6. Assessment Crisis & Check-back Trigger Guards for Anonymous Users
-- ==============================================================================

-- Anonymous users may still submit private PHQ-9 assessments (and see local
-- helpline UI when item9_flag = true), but must NEVER generate risk_events
-- or crisis audit entries visible to staff.
CREATE OR REPLACE FUNCTION public.handle_assessment_crisis_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.instrument = 'phq9'
     AND NEW.item9_flag = true
     AND COALESCE(NEW.is_demo, false) = false
     AND NOT public.is_anonymous_user()
     AND NOT public.is_anonymous_profile(NEW.student_id) THEN
    INSERT INTO public.risk_events (
      student_id,
      event_type,
      severity_level,
      trigger_source,
      action_taken,
      payload,
      created_at
    ) VALUES (
      NEW.student_id,
      'suicidal_ideation_item9',
      'crisis'::public.risk_severity,
      'phq9_item9'::public.risk_trigger,
      'crisis_protocol_activated_helpline_presented',
      jsonb_build_object(
        'assessment_id', NEW.id,
        'total_score', NEW.total,
        'item9_score', NEW.answers[9],
        'helpline_telemanas', '14416',
        'helpline_kiran', '1800-599-0019',
        'emergency_services', '112'
      ),
      now()
    );

    PERFORM public.log_audit_event(
      NEW.student_id,
      'CRISIS_PROTOCOL_ACTIVATED',
      'assessments',
      NEW.id::text,
      jsonb_build_object(
        'reason', 'PHQ-9 item 9 non-zero',
        'total', NEW.total
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_assessment_crisis_trigger() FROM PUBLIC, anon;

-- Defense in depth: reject anonymous checkback inserts before prompt/event lookup
CREATE OR REPLACE FUNCTION public.validate_risk_checkback_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prompt public.risk_checkback_prompts%ROWTYPE;
  v_event public.risk_events%ROWTYPE;
BEGIN
  IF NOT public.is_trusted_backend()
     AND (public.is_caller_anonymous() OR public.is_anonymous_profile(NEW.student_id)) THEN
    RAISE EXCEPTION 'Forbidden: Demo accounts cannot submit risk checkbacks'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prompt
  FROM public.risk_checkback_prompts
  WHERE id = NEW.prompt_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced checkback prompt does not exist';
  END IF;

  IF v_prompt.student_id <> NEW.student_id THEN
    RAISE EXCEPTION 'Checkback prompt does not belong to the inserting student';
  END IF;

  IF v_prompt.risk_event_id <> NEW.risk_event_id THEN
    RAISE EXCEPTION 'Checkback prompt does not belong to the referenced risk event';
  END IF;

  SELECT * INTO v_event
  FROM public.risk_events
  WHERE id = NEW.risk_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced risk event does not exist';
  END IF;

  IF v_event.student_id <> NEW.student_id THEN
    RAISE EXCEPTION 'Risk event does not belong to the inserting student';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_risk_checkback_insert() FROM PUBLIC, anon;

-- Defense in depth: anonymous profiles never emit staff notifications via check-backs
CREATE OR REPLACE FUNCTION public.handle_risk_checkback_after_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current_step public.followup_step;
BEGIN
  IF public.is_anonymous_profile(NEW.student_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.answer = 'want_to_talk' THEN
    SELECT step INTO v_current_step
    FROM public.risk_followups
    WHERE risk_event_id = NEW.risk_event_id
    ORDER BY seq DESC
    LIMIT 1;

    IF v_current_step IS DISTINCT FROM 'closed' THEN
      PERFORM set_config('app.checkback_reopen', 'true', true);

      INSERT INTO public.risk_followups (
        risk_event_id,
        step,
        actor_id,
        note,
        created_at
      ) VALUES (
        NEW.risk_event_id,
        'open',
        NEW.student_id,
        'Student responded want_to_talk via check-back prompt',
        NEW.answered_at
      );

      PERFORM set_config('app.checkback_reopen', 'false', true);
    END IF;

    INSERT INTO public.notifications (
      user_id,
      title,
      body,
      type,
      metadata,
      created_at
    )
    SELECT
      cs.counsellor_id,
      'Check-back response received',
      'A student has requested follow-up support.',
      'checkback_want_to_talk',
      jsonb_build_object('risk_event_id', NEW.risk_event_id),
      NEW.answered_at
    FROM public.care_shares cs
    JOIN public.counsellors c ON c.id = cs.counsellor_id
    JOIN public.profiles cp ON cp.id = cs.counsellor_id
    WHERE cs.student_id = NEW.student_id
      AND cs.active = true
      AND cs.revoked_at IS NULL
      AND (cs.expires_at IS NULL OR cs.expires_at > now())
      AND ('risk_events' = ANY(cs.scope) OR 'all' = ANY(cs.scope))
      AND c.verified = true
      AND cp.is_anonymous = false;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_risk_checkback_after_insert() FROM PUBLIC, anon;

-- ==============================================================================
-- 7. Harden SECURITY DEFINER RPCs Granted to authenticated
-- ==============================================================================

-- 7.1 book_appointment_atomic: forbid anonymous callers and anonymous target students
CREATE OR REPLACE FUNCTION public.book_appointment_atomic(
  p_student_id uuid,
  p_counsellor_id uuid,
  p_slot_id uuid,
  p_notes text DEFAULT NULL,
  p_meeting_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_slot public.availability_slots%ROWTYPE;
  v_appointment public.appointments%ROWTYPE;
  v_meeting_url text;
  v_scheduled_at timestamptz;
BEGIN
  IF NOT public.is_trusted_backend() AND public.is_caller_anonymous() THEN
    RAISE EXCEPTION 'Forbidden: Demo accounts cannot book counsellors or hold slots'
      USING ERRCODE = '42501';
  END IF;

  IF public.is_anonymous_profile(p_student_id) THEN
    RAISE EXCEPTION 'Forbidden: Demo accounts cannot book counsellors or hold slots'
      USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NULL OR (auth.uid() <> p_student_id AND NOT public.is_super_admin()) THEN
    RAISE EXCEPTION 'Unauthorized: Student identity mismatch or missing authentication';
  END IF;

  IF p_slot_id IS NOT NULL THEN
    SELECT * INTO v_slot
    FROM public.availability_slots
    WHERE id = p_slot_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Availability slot not found';
    END IF;

    IF v_slot.is_booked THEN
      RAISE EXCEPTION 'Slot is already booked';
    END IF;

    IF v_slot.counsellor_id <> p_counsellor_id THEN
      RAISE EXCEPTION 'Slot does not belong to the specified counsellor';
    END IF;

    UPDATE public.availability_slots
    SET is_booked = true
    WHERE id = p_slot_id;

    v_scheduled_at := v_slot.start_time;
  ELSE
    v_scheduled_at := now() + interval '1 day';
  END IF;

  v_meeting_url := COALESCE(
    p_meeting_url,
    'https://meet.mindsahaay.org/consultation/' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
  );

  INSERT INTO public.appointments (
    student_id,
    counsellor_id,
    slot_id,
    scheduled_at,
    status,
    meeting_url,
    notes,
    created_at
  ) VALUES (
    p_student_id,
    p_counsellor_id,
    p_slot_id,
    v_scheduled_at,
    'confirmed'::public.appointment_status,
    v_meeting_url,
    p_notes,
    now()
  )
  RETURNING * INTO v_appointment;

  INSERT INTO public.notifications (
    user_id,
    title,
    body,
    type,
    metadata
  ) VALUES (
    p_counsellor_id,
    'New Consultation Scheduled',
    'A student has scheduled a wellness consultation.',
    'appointment_booked',
    jsonb_build_object(
      'appointment_id', v_appointment.id,
      'slot_id', p_slot_id,
      'scheduled_at', v_scheduled_at
    )
  );

  PERFORM public.log_audit_event(
    p_student_id,
    'APPOINTMENT_BOOKED_ATOMIC',
    'appointments',
    v_appointment.id::text,
    jsonb_build_object(
      'counsellor_id', p_counsellor_id,
      'slot_id', p_slot_id,
      'scheduled_at', v_scheduled_at
    )
  );

  RETURN to_jsonb(v_appointment);
END;
$$;

REVOKE ALL ON FUNCTION public.book_appointment_atomic(uuid, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.book_appointment_atomic(uuid, uuid, uuid, text, text) TO authenticated, service_role;

-- 7.2 advance_risk_followup
CREATE OR REPLACE FUNCTION public.advance_risk_followup(
  p_event_id uuid,
  p_step public.followup_step,
  p_closure_reason text DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS public.risk_followups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event public.risk_events%ROWTYPE;
  v_new_row public.risk_followups%ROWTYPE;
  v_caller uuid := auth.uid();
BEGIN
  IF NOT public.is_trusted_backend() AND public.is_caller_anonymous() THEN
    RAISE EXCEPTION 'Forbidden: Demo accounts cannot advance clinical follow-ups'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_event
  FROM public.risk_events
  WHERE id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Risk event not found';
  END IF;

  IF public.is_anonymous_profile(v_event.student_id) THEN
    RAISE EXCEPTION 'Forbidden: Anonymous accounts cannot participate in clinical follow-ups'
      USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_super_admin()
    OR (
      v_caller IS NOT NULL
      AND public.is_verified_counsellor(v_caller)
      AND public.has_active_care_share(v_event.student_id, v_caller, 'risk_events')
    )
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Caller is not an authorized counsellor or admin for this student';
  END IF;

  IF p_step = 'open' THEN
    RAISE EXCEPTION 'Cannot advance followup step to open directly';
  END IF;

  INSERT INTO public.risk_followups (
    risk_event_id,
    step,
    actor_id,
    closure_reason,
    note
  ) VALUES (
    p_event_id,
    p_step,
    v_caller,
    p_closure_reason,
    p_note
  )
  RETURNING * INTO v_new_row;

  PERFORM public.log_audit_event(
    v_caller,
    'advance_risk_followup',
    'risk_events',
    p_event_id::text,
    jsonb_build_object(
      'step', p_step,
      'closure_reason', p_closure_reason,
      'followup_id', v_new_row.id
    )
  );

  RETURN v_new_row;
END;
$$;

REVOKE ALL ON FUNCTION public.advance_risk_followup(uuid, public.followup_step, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_risk_followup(uuid, public.followup_step, text, text) TO authenticated, service_role;

-- 7.3 escalate_overdue_risk
CREATE OR REPLACE FUNCTION public.escalate_overdue_risk()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c_crisis_threshold CONSTANT interval := interval '4 hours';
  c_high_threshold CONSTANT interval := interval '12 hours';
  c_level2_delay CONSTANT interval := interval '2 hours';

  v_caller uuid := auth.uid();
  v_notifications_count integer := 0;
  v_rec RECORD;
  v_counsellor RECORD;
  v_backup_counsellor_id uuid;
  v_age interval;
  v_l1_threshold interval;
  v_l2_threshold interval;
  v_notified_l1 boolean;
  v_notified_l2 boolean;
BEGIN
  IF NOT public.is_trusted_backend() THEN
    IF public.is_caller_anonymous() THEN
      RAISE EXCEPTION 'Forbidden: Demo accounts cannot escalate risk events'
        USING ERRCODE = '42501';
    END IF;

    IF v_caller IS NULL OR NOT public.is_verified_counsellor(v_caller) THEN
      RAISE EXCEPTION 'Unauthorized: Caller is not authorized to escalate overdue risk';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.care_shares cs
      JOIN public.counsellors c ON c.id = cs.counsellor_id
      JOIN public.profiles sp ON sp.id = cs.student_id
      WHERE cs.counsellor_id = v_caller
        AND cs.active = true
        AND cs.revoked_at IS NULL
        AND (cs.expires_at IS NULL OR cs.expires_at > now())
        AND ('risk_events' = ANY(cs.scope) OR 'all' = ANY(cs.scope))
        AND c.verified = true
        AND sp.is_anonymous = false
    ) THEN
      RAISE EXCEPTION 'Unauthorized: Caller is not authorized to escalate overdue risk';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('escalate_overdue_risk'));

  FOR v_rec IN
    WITH latest_followup AS (
      SELECT DISTINCT ON (risk_event_id)
        id AS followup_id,
        risk_event_id,
        step,
        created_at AS step_at
      FROM public.risk_followups
      ORDER BY risk_event_id, seq DESC
    )
    SELECT
      re.id AS risk_event_id,
      re.student_id,
      re.severity_level,
      p.institution_id,
      lf.followup_id,
      lf.step_at
    FROM public.risk_events re
    JOIN latest_followup lf ON lf.risk_event_id = re.id
    JOIN public.profiles p ON p.id = re.student_id
    WHERE re.resolved = false
      AND lf.step = 'open'
      AND re.severity_level IN ('high', 'crisis')
      AND p.is_anonymous = false
      AND (
        public.is_trusted_backend()
        OR (
          v_caller IS NOT NULL
          AND public.has_active_care_share(re.student_id, v_caller, 'risk_events')
        )
      )
  LOOP
    v_age := now() - v_rec.step_at;

    IF v_rec.severity_level = 'crisis' THEN
      v_l1_threshold := c_crisis_threshold;
    ELSE
      v_l1_threshold := c_high_threshold;
    END IF;
    v_l2_threshold := v_l1_threshold + c_level2_delay;

    v_notified_l1 := false;
    v_notified_l2 := false;

    IF v_age >= v_l1_threshold THEN
      FOR v_counsellor IN
        SELECT DISTINCT cs.counsellor_id
        FROM public.care_shares cs
        JOIN public.counsellors c ON c.id = cs.counsellor_id
        JOIN public.profiles cp ON cp.id = cs.counsellor_id
        WHERE cs.student_id = v_rec.student_id
          AND cs.active = true
          AND cs.revoked_at IS NULL
          AND (cs.expires_at IS NULL OR cs.expires_at > now())
          AND ('risk_events' = ANY(cs.scope) OR 'all' = ANY(cs.scope))
          AND c.verified = true
          AND cp.is_anonymous = false
      LOOP
        IF NOT EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.user_id = v_counsellor.counsellor_id
            AND n.type = 'risk_overdue'
            AND (n.metadata->>'risk_event_id')::uuid = v_rec.risk_event_id
            AND (n.metadata->>'level')::int = 1
            AND (
              (n.metadata->>'followup_id')::uuid = v_rec.followup_id
              OR (n.metadata->>'followup_id' IS NULL AND n.created_at >= v_rec.step_at)
            )
        ) THEN
          INSERT INTO public.notifications (
            user_id,
            title,
            body,
            type,
            metadata
          ) VALUES (
            v_counsellor.counsellor_id,
            'Overdue Risk Event',
            'A student risk event requires urgent follow-up.',
            'risk_overdue',
            jsonb_build_object(
              'risk_event_id', v_rec.risk_event_id,
              'severity_level', v_rec.severity_level,
              'level', 1,
              'followup_id', v_rec.followup_id,
              'step_at', v_rec.step_at
            )
          );
          v_notifications_count := v_notifications_count + 1;
          v_notified_l1 := true;
        END IF;
      END LOOP;

      IF v_notified_l1 THEN
        PERFORM public.log_audit_event(
          auth.uid(),
          'escalate_overdue_risk',
          'risk_events',
          v_rec.risk_event_id::text,
          jsonb_build_object(
            'level', 1,
            'severity_level', v_rec.severity_level,
            'followup_id', v_rec.followup_id
          )
        );
      END IF;
    END IF;

    IF v_age >= v_l2_threshold THEN
      v_backup_counsellor_id := NULL;
      IF v_rec.institution_id IS NOT NULL THEN
        SELECT counsellor_id INTO v_backup_counsellor_id
        FROM public.institution_backup_counsellors
        WHERE institution_id = v_rec.institution_id;
      END IF;

      IF v_backup_counsellor_id IS NOT NULL AND NOT public.is_anonymous_profile(v_backup_counsellor_id) THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.user_id = v_backup_counsellor_id
            AND n.type = 'risk_overdue'
            AND (n.metadata->>'risk_event_id')::uuid = v_rec.risk_event_id
            AND (n.metadata->>'level')::int = 2
            AND (
              (n.metadata->>'followup_id')::uuid = v_rec.followup_id
              OR (n.metadata->>'followup_id' IS NULL AND n.created_at >= v_rec.step_at)
            )
        ) THEN
          INSERT INTO public.notifications (
            user_id,
            title,
            body,
            type,
            metadata
          ) VALUES (
            v_backup_counsellor_id,
            'Overdue Risk Event - Backup Escalation',
            'A student risk event has exceeded the primary follow-up threshold.',
            'risk_overdue',
            jsonb_build_object(
              'risk_event_id', v_rec.risk_event_id,
              'severity_level', v_rec.severity_level,
              'level', 2,
              'followup_id', v_rec.followup_id,
              'step_at', v_rec.step_at
            )
          );
          v_notifications_count := v_notifications_count + 1;
          v_notified_l2 := true;
        END IF;

        IF v_notified_l2 THEN
          PERFORM public.log_audit_event(
            auth.uid(),
            'escalate_overdue_risk',
            'risk_events',
            v_rec.risk_event_id::text,
            jsonb_build_object(
              'level', 2,
              'severity_level', v_rec.severity_level,
              'backup_counsellor_id', v_backup_counsellor_id,
              'followup_id', v_rec.followup_id
            )
          );
        END IF;
      END IF;
    END IF;
  END LOOP;

  RETURN v_notifications_count;
END;
$$;

REVOKE ALL ON FUNCTION public.escalate_overdue_risk() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.escalate_overdue_risk() TO authenticated, service_role;

-- 7.4 offer_handoff_slot
CREATE OR REPLACE FUNCTION public.offer_handoff_slot(
  p_event_id uuid,
  p_slot_id uuid,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_event public.risk_events%ROWTYPE;
  v_slot public.availability_slots%ROWTYPE;
  v_current_step public.followup_step;
  v_counsellor_alias text;
  v_notification_id uuid;
BEGIN
  IF NOT public.is_trusted_backend() AND public.is_caller_anonymous() THEN
    RAISE EXCEPTION 'Forbidden: Demo accounts cannot offer handoff slots'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller IS NULL OR NOT public.is_verified_counsellor(v_caller) THEN
    RAISE EXCEPTION 'Unauthorized: Caller is not a verified counsellor';
  END IF;

  SELECT * INTO v_event
  FROM public.risk_events
  WHERE id = p_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Risk event not found';
  END IF;

  IF public.is_anonymous_profile(v_event.student_id) THEN
    RAISE EXCEPTION 'Forbidden: Cannot offer handoff slot for anonymous account'
      USING ERRCODE = '42501';
  END IF;

  IF v_event.resolved THEN
    RAISE EXCEPTION 'Cannot offer handoff slot for resolved risk event';
  END IF;

  SELECT step INTO v_current_step
  FROM public.risk_followups
  WHERE risk_event_id = p_event_id
  ORDER BY seq DESC
  LIMIT 1;

  IF v_current_step = 'closed' THEN
    RAISE EXCEPTION 'Cannot offer handoff slot for closed risk event';
  END IF;

  IF NOT public.has_active_care_share(v_event.student_id, v_caller, 'risk_events') THEN
    RAISE EXCEPTION 'Unauthorized: Counsellor lacks active care share scoped to risk_events for this student';
  END IF;

  SELECT * INTO v_slot
  FROM public.availability_slots
  WHERE id = p_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Availability slot not found';
  END IF;

  IF v_slot.counsellor_id <> v_caller THEN
    RAISE EXCEPTION 'Slot does not belong to the calling counsellor';
  END IF;

  IF v_slot.is_booked THEN
    RAISE EXCEPTION 'Slot is already booked';
  END IF;

  IF v_slot.start_time <= now() THEN
    RAISE EXCEPTION 'Slot is in the past';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.notifications
    WHERE type = 'handoff_offer'
      AND (metadata->>'slot_id')::uuid = p_slot_id
      AND COALESCE(metadata->>'status', 'pending') = 'pending'
      AND created_at >= now() - interval '24 hours'
  ) THEN
    RAISE EXCEPTION 'Slot already has an active pending handoff offer';
  END IF;

  IF p_note IS NOT NULL AND length(p_note) > 500 THEN
    RAISE EXCEPTION 'Note must not exceed 500 characters';
  END IF;

  SELECT alias INTO v_counsellor_alias
  FROM public.profiles
  WHERE id = v_caller;

  INSERT INTO public.notifications (
    user_id,
    title,
    body,
    type,
    metadata
  ) VALUES (
    v_event.student_id,
    'Session Slot Offered',
    'Your counsellor has offered a consultation session slot.',
    'handoff_offer',
    jsonb_build_object(
      'risk_event_id', p_event_id,
      'slot_id', p_slot_id,
      'starts_at', v_slot.start_time,
      'counsellor_alias', COALESCE(v_counsellor_alias, 'Campus Counsellor'),
      'counsellor_id', v_caller,
      'note', p_note,
      'status', 'pending'
    )
  )
  RETURNING id INTO v_notification_id;

  PERFORM public.log_audit_event(
    v_caller,
    'offer_handoff_slot',
    'risk_events',
    p_event_id::text,
    jsonb_build_object(
      'slot_id', p_slot_id,
      'starts_at', v_slot.start_time,
      'notification_id', v_notification_id
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'notification_id', v_notification_id,
    'slot_id', p_slot_id,
    'risk_event_id', p_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.offer_handoff_slot(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.offer_handoff_slot(uuid, uuid, text) TO authenticated, service_role;

-- 7.5 accept_handoff_offer
CREATE OR REPLACE FUNCTION public.accept_handoff_offer(
  p_notification_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_notif public.notifications%ROWTYPE;
  v_event public.risk_events%ROWTYPE;
  v_slot public.availability_slots%ROWTYPE;
  v_event_id uuid;
  v_slot_id uuid;
  v_counsellor_id uuid;
  v_starts_at timestamptz;
  v_note text;
  v_current_step public.followup_step;
  v_appointment_json jsonb;
  v_appointment_id uuid;
  v_existing_apt public.appointments%ROWTYPE;
  v_transition_applied boolean := false;
BEGIN
  IF NOT public.is_trusted_backend() AND public.is_caller_anonymous() THEN
    RAISE EXCEPTION 'Forbidden: Demo accounts cannot accept handoff slot offers'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: Authentication required';
  END IF;

  SELECT * INTO v_notif
  FROM public.notifications
  WHERE id = p_notification_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Notification not found';
  END IF;

  IF v_notif.user_id <> v_caller THEN
    RAISE EXCEPTION 'Unauthorized: Notification belongs to another student';
  END IF;

  IF v_notif.type <> 'handoff_offer' THEN
    RAISE EXCEPTION 'Invalid notification type for handoff acceptance';
  END IF;

  IF (v_notif.metadata->>'status') = 'accepted' THEN
    v_appointment_id := (v_notif.metadata->>'appointment_id')::uuid;
    IF v_appointment_id IS NOT NULL THEN
      SELECT * INTO v_existing_apt
      FROM public.appointments
      WHERE id = v_appointment_id;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', true,
          'appointment', to_jsonb(v_existing_apt),
          'already_accepted', true
        );
      END IF;
    END IF;
  END IF;

  IF (v_notif.metadata->>'status') = 'declined' THEN
    RAISE EXCEPTION 'Offer has been declined';
  END IF;

  IF v_notif.created_at < now() - interval '24 hours' THEN
    RAISE EXCEPTION 'Offer has expired (24 hours limit exceeded)';
  END IF;

  v_starts_at := (v_notif.metadata->>'starts_at')::timestamptz;
  IF v_starts_at IS NOT NULL AND v_starts_at <= now() THEN
    RAISE EXCEPTION 'Slot is in the past';
  END IF;

  v_event_id := (v_notif.metadata->>'risk_event_id')::uuid;
  v_slot_id := (v_notif.metadata->>'slot_id')::uuid;
  v_counsellor_id := (v_notif.metadata->>'counsellor_id')::uuid;
  v_note := v_notif.metadata->>'note';

  IF v_event_id IS NULL OR v_slot_id IS NULL OR v_counsellor_id IS NULL THEN
    RAISE EXCEPTION 'Malformed handoff offer notification metadata';
  END IF;

  SELECT * INTO v_event
  FROM public.risk_events
  WHERE id = v_event_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Risk event not found';
  END IF;

  IF v_event.student_id <> v_caller THEN
    RAISE EXCEPTION 'Unauthorized: Risk event does not belong to the calling student';
  END IF;

  IF v_event.resolved THEN
    RAISE EXCEPTION 'Cannot accept offer for resolved risk event';
  END IF;

  SELECT * INTO v_slot
  FROM public.availability_slots
  WHERE id = v_slot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Availability slot not found';
  END IF;

  IF v_slot.counsellor_id <> v_counsellor_id THEN
    RAISE EXCEPTION 'Slot does not belong to the offering counsellor';
  END IF;

  IF v_slot.is_booked THEN
    RAISE EXCEPTION 'Slot is already booked';
  END IF;

  v_appointment_json := public.book_appointment_atomic(
    p_student_id := v_caller,
    p_counsellor_id := v_counsellor_id,
    p_slot_id := v_slot_id,
    p_notes := 'Handoff consultation for risk event ' || v_event_id::text
  );
  v_appointment_id := (v_appointment_json->>'id')::uuid;

  SELECT step INTO v_current_step
  FROM public.risk_followups
  WHERE risk_event_id = v_event_id
  ORDER BY seq DESC
  LIMIT 1;

  IF v_current_step = 'contacted' THEN
    INSERT INTO public.risk_followups (
      risk_event_id,
      step,
      actor_id,
      note
    ) VALUES (
      v_event_id,
      'handed_off',
      v_counsellor_id,
      COALESCE(v_note, 'Student accepted warm handoff session slot.')
    );
    v_transition_applied := true;
  ELSE
    v_transition_applied := false;
  END IF;

  PERFORM set_config('app.allow_notification_system_update', 'true', true);

  UPDATE public.notifications
  SET read = true,
      metadata = metadata || jsonb_build_object(
        'status', 'accepted',
        'appointment_id', v_appointment_id,
        'accepted_at', now()
      )
  WHERE id = p_notification_id;

  PERFORM set_config('app.allow_notification_system_update', 'false', true);

  PERFORM public.log_audit_event(
    v_caller,
    'accept_handoff_offer',
    'risk_events',
    v_event_id::text,
    jsonb_build_object(
      'notification_id', p_notification_id,
      'slot_id', v_slot_id,
      'appointment_id', v_appointment_id,
      'transition_applied', v_transition_applied,
      'current_step', v_current_step
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'appointment', v_appointment_json,
    'transition_applied', v_transition_applied
  );
END;
$$;

REVOKE ALL ON FUNCTION public.accept_handoff_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_handoff_offer(uuid) TO authenticated, service_role;

-- 7.6 decline_handoff_offer
CREATE OR REPLACE FUNCTION public.decline_handoff_offer(
  p_notification_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_notif public.notifications%ROWTYPE;
  v_event_id uuid;
BEGIN
  IF NOT public.is_trusted_backend() AND public.is_caller_anonymous() THEN
    RAISE EXCEPTION 'Forbidden: Demo accounts cannot decline handoff slot offers'
      USING ERRCODE = '42501';
  END IF;

  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: Authentication required';
  END IF;

  SELECT * INTO v_notif
  FROM public.notifications
  WHERE id = p_notification_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Notification not found';
  END IF;

  IF v_notif.user_id <> v_caller THEN
    RAISE EXCEPTION 'Unauthorized: Notification belongs to another student';
  END IF;

  IF v_notif.type <> 'handoff_offer' THEN
    RAISE EXCEPTION 'Invalid notification type';
  END IF;

  IF (v_notif.metadata->>'status') = 'accepted' THEN
    RAISE EXCEPTION 'Cannot decline an already accepted offer';
  END IF;

  IF (v_notif.metadata->>'status') = 'declined' THEN
    RETURN true;
  END IF;

  v_event_id := (v_notif.metadata->>'risk_event_id')::uuid;

  PERFORM set_config('app.allow_notification_system_update', 'true', true);

  UPDATE public.notifications
  SET read = true,
      metadata = metadata || jsonb_build_object(
        'status', 'declined',
        'declined_at', now()
      )
  WHERE id = p_notification_id;

  PERFORM set_config('app.allow_notification_system_update', 'false', true);

  IF v_event_id IS NOT NULL THEN
    PERFORM public.log_audit_event(
      v_caller,
      'decline_handoff_offer',
      'risk_events',
      v_event_id::text,
      jsonb_build_object('notification_id', p_notification_id)
    );
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.decline_handoff_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_handoff_offer(uuid) TO authenticated, service_role;

-- ==============================================================================
-- 8. Exclude Anonymous Users From Institutional Aggregates & Clinical Risk Queue
-- ==============================================================================

CREATE OR REPLACE VIEW public.institution_assessment_aggregates
WITH (security_invoker = true) AS
SELECT
  p.institution_id,
  i.name AS institution_name,
  i.code AS institution_code,
  a.instrument,
  a.severity,
  date_trunc('month', a.completed_at)::date AS report_month,
  count(*)::integer AS sample_size,
  round(avg(a.total), 2) AS mean_score,
  sum(CASE WHEN a.item9_flag THEN 1 ELSE 0 END)::integer AS crisis_indicators
FROM public.assessments a
JOIN public.profiles p ON p.id = a.student_id
JOIN public.institutions i ON i.id = p.institution_id
WHERE a.is_demo = false
  AND p.is_anonymous = false
GROUP BY
  p.institution_id,
  i.name,
  i.code,
  a.instrument,
  a.severity,
  date_trunc('month', a.completed_at)
HAVING count(*) >= 10;

CREATE OR REPLACE VIEW public.institution_mood_aggregates
WITH (security_invoker = true) AS
SELECT
  p.institution_id,
  i.name AS institution_name,
  m.mood,
  date_trunc('week', m.created_at)::date AS report_week,
  count(*)::integer AS sample_size,
  round(avg(m.score), 2) AS avg_intensity
FROM public.mood_entries m
JOIN public.profiles p ON p.id = m.student_id
JOIN public.institutions i ON i.id = p.institution_id
WHERE m.is_demo = false
  AND p.is_anonymous = false
GROUP BY
  p.institution_id,
  i.name,
  m.mood,
  date_trunc('week', m.created_at)
HAVING count(*) >= 10;

CREATE OR REPLACE VIEW public.institution_risk_aggregates
WITH (security_invoker = true) AS
SELECT
  p.institution_id,
  i.name AS institution_name,
  r.severity_level,
  date_trunc('month', r.created_at)::date AS report_month,
  count(*)::integer AS incident_count
FROM public.risk_events r
JOIN public.profiles p ON p.id = r.student_id
JOIN public.institutions i ON i.id = p.institution_id
WHERE p.is_anonymous = false
GROUP BY
  p.institution_id,
  i.name,
  r.severity_level,
  date_trunc('month', r.created_at)
HAVING count(*) >= 10;

CREATE OR REPLACE VIEW public.risk_queue
WITH (security_invoker = true) AS
SELECT
  re.id,
  re.student_id,
  COALESCE(p.alias, public.get_student_alias_for_care(re.student_id)) AS alias,
  re.severity_level,
  re.event_type,
  re.trigger_source,
  jsonb_strip_nulls(jsonb_build_object(
    'offline', re.payload -> 'offline',
    'detected_at', re.payload -> 'detected_at'
  )) AS payload,
  re.created_at,
  re.resolved,
  rf.step AS current_step,
  rf.created_at AS current_step_at,
  CASE
    WHEN re.resolved = false
     AND rf.step = 'open'
     AND (
       (re.severity_level = 'crisis' AND rf.created_at <= now() - interval '4 hours')
       OR
       (re.severity_level = 'high' AND rf.created_at <= now() - interval '12 hours')
     )
    THEN true
    ELSE false
  END AS is_overdue,
  CASE
    WHEN re.severity_level = 'crisis' THEN 4
    WHEN re.severity_level = 'high' THEN 12
    ELSE NULL
  END AS overdue_threshold_hours
FROM public.risk_events re
LEFT JOIN public.profiles p ON p.id = re.student_id
LEFT JOIN LATERAL (
  SELECT rf_inner.step, rf_inner.created_at
  FROM public.risk_followups rf_inner
  WHERE rf_inner.risk_event_id = re.id
  ORDER BY rf_inner.seq DESC
  LIMIT 1
) rf ON true
WHERE COALESCE(p.is_anonymous, false) = false;

CREATE OR REPLACE FUNCTION public.get_institution_wellbeing_summary(p_institution_id uuid)
RETURNS TABLE (
  instrument public.assessment_instrument,
  severity_band text,
  report_month date,
  sample_size integer,
  mean_score numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (
    public.is_super_admin() OR
    public.is_institution_admin(p_institution_id)
  ) THEN
    RAISE EXCEPTION 'Access Denied: Only designated institution administrators may access anonymized aggregates.';
  END IF;

  RETURN QUERY
  SELECT
    a.instrument,
    a.severity AS severity_band,
    date_trunc('month', a.completed_at)::date AS report_month,
    count(*)::integer AS sample_size,
    round(avg(a.total), 2) AS mean_score
  FROM public.assessments a
  JOIN public.profiles p ON p.id = a.student_id
  WHERE p.institution_id = p_institution_id
    AND a.is_demo = false
    AND p.is_anonymous = false
  GROUP BY a.instrument, a.severity, date_trunc('month', a.completed_at)
  HAVING count(*) >= 10;
END;
$$;

REVOKE ALL ON FUNCTION public.get_institution_wellbeing_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_institution_wellbeing_summary(uuid) TO authenticated, service_role;

GRANT SELECT ON public.institution_assessment_aggregates TO authenticated;
GRANT SELECT ON public.institution_mood_aggregates TO authenticated;
GRANT SELECT ON public.institution_risk_aggregates TO authenticated;
GRANT SELECT ON public.risk_queue TO authenticated;
