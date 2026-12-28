-- ==============================================================================
-- Test File: 20_post_moderation_guard.test.sql
-- Description: pgTAP tests for migration 0012_post_moderation_guard.sql (C5):
--   1. posts.moderation_status defaults to 'pending'.
--   2. Direct PostgREST/authenticated student INSERT with 'approved', 'flagged',
--      or 'rejected' is rejected with 42501.
--   3. Pending posts from a student are invisible to other students until approved.
--   4. Trusted backend (service_role) and moderators can insert 'approved' or
--      'flagged' posts and approve pending/flagged posts.
--   5. Students cannot update their own post from 'pending' to 'approved'.
-- ==============================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS "pgtap";
SELECT plan(10);

DO $$
DECLARE
  v_inst_id uuid := '93330000-0000-0000-0000-000000000001'::uuid;
  v_student_a uuid := '93331111-0000-0000-0000-000000000001'::uuid;
  v_student_b uuid := '93331111-0000-0000-0000-000000000002'::uuid;
  v_moderator uuid := '93331111-0000-0000-0000-000000000003'::uuid;
  v_circle_id uuid := '93332222-0000-0000-0000-000000000001'::uuid;
BEGIN
  INSERT INTO public.institutions (id, name, code, domain)
  VALUES (v_inst_id, 'Moderation Guard University', 'MGU', 'mgu.edu.in')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.users (id, aud, role, email) VALUES
    (v_student_a, 'authenticated', 'authenticated', 'mod-student-a@mgu.edu.in'),
    (v_student_b, 'authenticated', 'authenticated', 'mod-student-b@mgu.edu.in'),
    (v_moderator, 'authenticated', 'authenticated', 'mod-staff@mgu.edu.in')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, role, alias, locale, institution_id, is_anonymous) VALUES
    (v_student_a, 'student', 'Mod-Student-A', 'en', v_inst_id, false),
    (v_student_b, 'student', 'Mod-Student-B', 'en', v_inst_id, false),
    (v_moderator, 'moderator', 'Mod-Reviewer', 'en', v_inst_id, false)
  ON CONFLICT (id) DO UPDATE SET
    role = EXCLUDED.role,
    alias = EXCLUDED.alias,
    institution_id = EXCLUDED.institution_id,
    is_anonymous = EXCLUDED.is_anonymous;

  INSERT INTO public.circles (id, name, slug, description, is_private)
  VALUES (v_circle_id, 'Moderation Guard Circle', 'mod-guard-circle', 'Test circle', false)
  ON CONFLICT (id) DO NOTHING;
END $$;

-- -----------------------------------------------------------------------------
-- Student A acts as an authenticated PostgREST caller
-- -----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub": "93331111-0000-0000-0000-000000000001", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '93331111-0000-0000-0000-000000000001';
SET LOCAL "request.jwt.claim.role" = 'authenticated';
SET LOCAL "request.jwt.claim.is_anonymous" = 'false';

-- Test 1: Default moderation_status is 'pending'
INSERT INTO public.posts (id, circle_id, author_id, title, content)
VALUES (
  '93333333-0000-0000-0000-000000000001'::uuid,
  '93332222-0000-0000-0000-000000000001'::uuid,
  '93331111-0000-0000-0000-000000000001'::uuid,
  'Default Pending Post',
  'Should start pending'
);

SELECT is(
  (SELECT moderation_status::text FROM public.posts WHERE id = '93333333-0000-0000-0000-000000000001'::uuid),
  'pending',
  '1. Student post without explicit moderation_status defaults to pending'
);

-- Test 2: Student cannot direct-insert with moderation_status = 'approved'
PREPARE student_insert_approved AS
  INSERT INTO public.posts (circle_id, author_id, title, content, moderation_status)
  VALUES (
    '93332222-0000-0000-0000-000000000001'::uuid,
    '93331111-0000-0000-0000-000000000001'::uuid,
    'Bypass Post',
    'Trying to self-approve on insert',
    'approved'
  );

SELECT throws_ok(
  'student_insert_approved',
  '42501',
  NULL,
  '2. Student cannot insert a post with moderation_status = approved'
);

-- Test 3: Student cannot direct-insert with moderation_status = 'flagged'
PREPARE student_insert_flagged AS
  INSERT INTO public.posts (circle_id, author_id, title, content, moderation_status)
  VALUES (
    '93332222-0000-0000-0000-000000000001'::uuid,
    '93331111-0000-0000-0000-000000000001'::uuid,
    'Flagged Spoof',
    'Trying to set flagged directly',
    'flagged'
  );

SELECT throws_ok(
  'student_insert_flagged',
  '42501',
  NULL,
  '3. Student cannot insert a post with moderation_status = flagged'
);

-- Test 4: Student cannot update their own pending post to 'approved'
PREPARE student_self_approve_update AS
  UPDATE public.posts
  SET moderation_status = 'approved'
  WHERE id = '93333333-0000-0000-0000-000000000001'::uuid;

SELECT throws_matching(
  'student_self_approve_update',
  'Unauthorized.*moderator',
  '4. Student cannot update own pending post to approved'
);

-- -----------------------------------------------------------------------------
-- Student B cannot see Student A's pending post
-- -----------------------------------------------------------------------------
SET LOCAL "request.jwt.claims" = '{"sub": "93331111-0000-0000-0000-000000000002", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '93331111-0000-0000-0000-000000000002';

SELECT is_empty(
  'SELECT * FROM public.posts WHERE id = ''93333333-0000-0000-0000-000000000001''::uuid',
  '5. Other students cannot view pending posts'
);

-- -----------------------------------------------------------------------------
-- Trusted backend (service_role) CAN insert approved and flagged posts
-- -----------------------------------------------------------------------------
SET LOCAL ROLE service_role;

PREPARE backend_insert_approved AS
  INSERT INTO public.posts (id, circle_id, author_id, title, content, moderation_status)
  VALUES (
    '93333333-0000-0000-0000-000000000002'::uuid,
    '93332222-0000-0000-0000-000000000001'::uuid,
    '93331111-0000-0000-0000-000000000001'::uuid,
    'Backend Approved Post',
    'Clean peer reflection',
    'approved'
  );

SELECT lives_ok('backend_insert_approved', '6. Trusted backend (service_role) can insert approved post');

PREPARE backend_insert_flagged AS
  INSERT INTO public.posts (id, circle_id, author_id, title, content, moderation_status)
  VALUES (
    '93333333-0000-0000-0000-000000000003'::uuid,
    '93332222-0000-0000-0000-000000000001'::uuid,
    '93331111-0000-0000-0000-000000000001'::uuid,
    'Backend Flagged Post',
    'Flagged by classifier',
    'flagged'
  );

SELECT lives_ok('backend_insert_flagged', '7. Trusted backend (service_role) can insert flagged post');

-- Student B can now see the backend-approved post, but NOT the flagged post
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub": "93331111-0000-0000-0000-000000000002", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '93331111-0000-0000-0000-000000000002';

SELECT isnt_empty(
  'SELECT * FROM public.posts WHERE id = ''93333333-0000-0000-0000-000000000002''::uuid',
  '8. Student B can view trusted-backend approved post'
);

SELECT is_empty(
  'SELECT * FROM public.posts WHERE id = ''93333333-0000-0000-0000-000000000003''::uuid',
  '9. Student B cannot view trusted-backend flagged post'
);

-- -----------------------------------------------------------------------------
-- Moderator can approve pending post
-- -----------------------------------------------------------------------------
SET LOCAL "request.jwt.claims" = '{"sub": "93331111-0000-0000-0000-000000000003", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '93331111-0000-0000-0000-000000000003';

PREPARE moderator_approve_pending AS
  UPDATE public.posts
  SET moderation_status = 'approved'
  WHERE id = '93333333-0000-0000-0000-000000000001'::uuid;

SELECT lives_ok('moderator_approve_pending', '10. Moderator can approve a pending post');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
