-- ==============================================================================
-- Test File: 18_handle_new_user_and_profiles_security.test.sql
-- Description: pgTAP Test verifying:
--   1. public.handle_new_user() ALWAYS assigns role='student' and institution_id=NULL,
--      ignoring raw_user_meta_data role/institution_id (super_admin, institution_admin,
--      counsellor, moderator, and OAuth-shaped metadata).
--   2. public.profiles INSERT and UPDATE cannot escalate role, set/modify
--      institution_id, or spoof is_anonymous by non-admin callers.
--   3. Normal student profile updates (alias, locale) continue to work.
-- ==============================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS "pgtap";
SELECT plan(20);

-- 1. Setup Test Fixture Data (as trusted migration owner)
DO $$
DECLARE
  v_inst_id uuid := '91110000-0000-0000-0000-000000000001'::uuid;
  v_u_super uuid := '91111111-1111-1111-1111-000000000001'::uuid;
  v_u_inst  uuid := '91111111-1111-1111-1111-000000000002'::uuid;
  v_u_couns uuid := '91111111-1111-1111-1111-000000000003'::uuid;
  v_u_mod   uuid := '91111111-1111-1111-1111-000000000004'::uuid;
  v_u_goog  uuid := '91111111-1111-1111-1111-000000000005'::uuid;
  v_u_anon  uuid := '91111111-1111-1111-1111-000000000006'::uuid;
  v_u_direct uuid := '91111111-1111-1111-1111-000000000007'::uuid;
  v_u_anon_direct uuid := '91111111-1111-1111-1111-000000000008'::uuid;
  v_has_auth_is_anon boolean;
BEGIN
  INSERT INTO public.institutions (id, name, code, domain)
  VALUES (v_inst_id, 'Security Audit University', 'SAU', 'sau.edu.in')
  ON CONFLICT (id) DO NOTHING;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'auth' AND table_name = 'users' AND column_name = 'is_anonymous'
  ) INTO v_has_auth_is_anon;

  -- Users inserted with spoofed metadata roles and institution_id
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES
    (
      v_u_super, 'authenticated', 'authenticated', 'attacker-super@sau.edu.in',
      jsonb_build_object('role', 'super_admin', 'institution_id', v_inst_id, 'alias', 'EvilSuper')
    ),
    (
      v_u_inst, 'authenticated', 'authenticated', 'attacker-inst@sau.edu.in',
      jsonb_build_object('role', 'institution_admin', 'institution_id', v_inst_id)
    ),
    (
      v_u_couns, 'authenticated', 'authenticated', 'attacker-couns@sau.edu.in',
      jsonb_build_object('role', 'counsellor', 'institution_id', v_inst_id)
    ),
    (
      v_u_mod, 'authenticated', 'authenticated', 'attacker-mod@sau.edu.in',
      jsonb_build_object('role', 'moderator', 'institution_id', v_inst_id)
    ),
    (
      v_u_goog, 'authenticated', 'authenticated', 'google-student@gmail.com',
      jsonb_build_object('full_name', 'Google Student', 'provider', 'google')
    )
  ON CONFLICT (id) DO NOTHING;

  -- Anonymous auth.users row (with attempted role escalation in metadata)
  IF v_has_auth_is_anon THEN
    EXECUTE format(
      'INSERT INTO auth.users (id, aud, role, is_anonymous, raw_user_meta_data)
       VALUES (%L, ''authenticated'', ''authenticated'', true, %L::jsonb)
       ON CONFLICT (id) DO NOTHING',
      v_u_anon,
      jsonb_build_object('role', 'super_admin', 'institution_id', v_inst_id)::text
    );
  ELSE
    INSERT INTO auth.users (id, aud, role, raw_user_meta_data)
    VALUES (
      v_u_anon, 'authenticated', 'authenticated',
      jsonb_build_object('role', 'super_admin', 'institution_id', v_inst_id)
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;

  -- Pre-existing auth users WITHOUT profiles yet, for direct INSERT RLS/trigger tests
  -- Disable trigger temporarily only for creating unprofiled auth.users fixtures
  INSERT INTO auth.users (id, aud, role, email)
  VALUES
    (v_u_direct, 'authenticated', 'authenticated', 'direct-insert@sau.edu.in'),
    (v_u_anon_direct, 'authenticated', 'authenticated', 'anon-direct@sau.edu.in')
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM public.profiles WHERE id IN (v_u_direct, v_u_anon_direct);
END $$;

-- -----------------------------------------------------------------------------
-- Tests 1-6: handle_new_user() ignores metadata role and institution_id
-- -----------------------------------------------------------------------------

SELECT is(
  (SELECT role::text FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000001'::uuid),
  'student',
  'Signup metadata role=super_admin must be ignored; profile role is student'
);

SELECT is(
  (SELECT institution_id FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000001'::uuid),
  NULL::uuid,
  'Signup metadata institution_id must be ignored; institution_id is NULL'
);

SELECT is(
  (SELECT role::text FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000002'::uuid),
  'student',
  'Signup metadata role=institution_admin must be ignored; profile role is student'
);

SELECT is(
  (SELECT institution_id FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000002'::uuid),
  NULL::uuid,
  'Signup metadata institution_id on institution_admin attempt must be NULL'
);

SELECT is(
  (SELECT role::text FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000003'::uuid),
  'student',
  'Signup metadata role=counsellor must be ignored; profile role is student'
);

SELECT is(
  (SELECT role::text FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000004'::uuid),
  'student',
  'Signup metadata role=moderator must be ignored; profile role is student'
);

SELECT is(
  (SELECT role::text || '|' || COALESCE(institution_id::text, 'NULL') || '|' || is_anonymous::text
   FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000005'::uuid),
  'student|NULL|false',
  'Google OAuth signup creates ordinary student profile with NULL institution_id and is_anonymous=false'
);

SELECT is(
  (SELECT role::text || '|' || COALESCE(institution_id::text, 'NULL')
   FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000006'::uuid),
  'student|NULL',
  'Anonymous signup with escalated metadata still creates student with NULL institution_id'
);

SELECT ok(
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'auth' AND table_name = 'users' AND column_name = 'is_anonymous'
    )
    THEN (SELECT is_anonymous FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000006'::uuid) = true
    ELSE true
  END,
  'Anonymous auth.users row sets profiles.is_anonymous = true on signup'
);

-- -----------------------------------------------------------------------------
-- Tests 10-15: Direct INSERT on public.profiles enforces role='student',
-- institution_id IS NULL, and matches caller is_anonymous claim
-- -----------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub": "91111111-1111-1111-1111-000000000007", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '91111111-1111-1111-1111-000000000007';
SET LOCAL "request.jwt.claim.role" = 'authenticated';
SET LOCAL "request.jwt.claim.is_anonymous" = 'false';

PREPARE insert_super_admin_profile AS
  INSERT INTO public.profiles (id, role, alias)
  VALUES ('91111111-1111-1111-1111-000000000007'::uuid, 'super_admin', 'FakeAdmin');

SELECT throws_ok(
  'insert_super_admin_profile',
  '42501',
  NULL,
  'Authenticated user cannot INSERT own profile with role=super_admin'
);

PREPARE insert_counsellor_profile AS
  INSERT INTO public.profiles (id, role, alias)
  VALUES ('91111111-1111-1111-1111-000000000007'::uuid, 'counsellor', 'FakeCounsellor');

SELECT throws_ok(
  'insert_counsellor_profile',
  '42501',
  NULL,
  'Authenticated user cannot INSERT own profile with role=counsellor'
);

PREPARE insert_with_institution AS
  INSERT INTO public.profiles (id, role, alias, institution_id)
  VALUES ('91111111-1111-1111-1111-000000000007'::uuid, 'student', 'InstSpoof', '91110000-0000-0000-0000-000000000001'::uuid);

SELECT throws_ok(
  'insert_with_institution',
  '42501',
  NULL,
  'Authenticated user cannot INSERT own profile with non-null institution_id'
);

PREPARE insert_spoof_is_anon AS
  INSERT INTO public.profiles (id, role, alias, is_anonymous)
  VALUES ('91111111-1111-1111-1111-000000000007'::uuid, 'student', 'AnonSpoof', true);

SELECT throws_ok(
  'insert_spoof_is_anon',
  '42501',
  NULL,
  'Authenticated non-anonymous user cannot INSERT profile with is_anonymous=true'
);

PREPARE insert_valid_student_profile AS
  INSERT INTO public.profiles (id, role, alias)
  VALUES ('91111111-1111-1111-1111-000000000007'::uuid, 'student', 'LegitStudent');

SELECT lives_ok(
  'insert_valid_student_profile',
  'Authenticated user can INSERT own profile when role=student and institution_id IS NULL'
);

-- Anonymous session cannot clear is_anonymous=false on INSERT
SET LOCAL "request.jwt.claims" = '{"sub": "91111111-1111-1111-1111-000000000008", "role": "authenticated", "is_anonymous": true}';
SET LOCAL "request.jwt.claim.sub" = '91111111-1111-1111-1111-000000000008';
SET LOCAL "request.jwt.claim.is_anonymous" = 'true';

PREPARE anon_insert_false_flag AS
  INSERT INTO public.profiles (id, role, alias, is_anonymous)
  VALUES ('91111111-1111-1111-1111-000000000008'::uuid, 'student', 'FakeReal', false);

SELECT throws_ok(
  'anon_insert_false_flag',
  '42501',
  NULL,
  'Anonymous session cannot INSERT own profile with is_anonymous=false'
);

-- -----------------------------------------------------------------------------
-- Tests 16-20: UPDATE on public.profiles guards role, institution_id, is_anonymous
-- while allowing legitimate alias/locale updates
-- -----------------------------------------------------------------------------

SET LOCAL "request.jwt.claims" = '{"sub": "91111111-1111-1111-1111-000000000001", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '91111111-1111-1111-1111-000000000001';
SET LOCAL "request.jwt.claim.is_anonymous" = 'false';

PREPARE update_role_escalation AS
  UPDATE public.profiles
  SET role = 'institution_admin'
  WHERE id = '91111111-1111-1111-1111-000000000001'::uuid;

SELECT throws_ok(
  'update_role_escalation',
  'P0001',
  'Unauthorized: Users cannot modify their own role',
  'Authenticated user cannot UPDATE own profile role'
);

PREPARE update_institution_escalation AS
  UPDATE public.profiles
  SET institution_id = '91110000-0000-0000-0000-000000000001'::uuid
  WHERE id = '91111111-1111-1111-1111-000000000001'::uuid;

SELECT throws_ok(
  'update_institution_escalation',
  '42501',
  NULL,
  'Authenticated user cannot UPDATE own institution_id'
);

PREPARE update_is_anonymous_escalation AS
  UPDATE public.profiles
  SET is_anonymous = true
  WHERE id = '91111111-1111-1111-1111-000000000001'::uuid;

SELECT throws_ok(
  'update_is_anonymous_escalation',
  '42501',
  NULL,
  'Authenticated user cannot UPDATE own is_anonymous flag'
);

PREPARE update_legit_alias_locale AS
  UPDATE public.profiles
  SET alias = 'Safe-Updated-Alias', locale = 'hi'
  WHERE id = '91111111-1111-1111-1111-000000000001'::uuid;

SELECT lives_ok(
  'update_legit_alias_locale',
  'Student can still legitimately update alias and locale on own profile'
);

SELECT is(
  (SELECT alias || '|' || locale FROM public.profiles WHERE id = '91111111-1111-1111-1111-000000000001'::uuid),
  'Safe-Updated-Alias|hi',
  'Student alias and locale update persists cleanly'
);

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
