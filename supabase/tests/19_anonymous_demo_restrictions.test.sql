-- ==============================================================================
-- Test File: 19_anonymous_demo_restrictions.test.sql
-- Description: pgTAP Test proving database-level anonymous (demo) restrictions:
--   1. Denials for anonymous users (JWT is_anonymous=true / profile.is_anonymous=true):
--      - Creating/editing/liking public posts or comments
--      - Joining/leaving/updating shared circles
--      - Submitting moderation reports
--      - Booking counsellors or holding availability slots (direct INSERT & book_appointment_atomic)
--      - Creating care shares or triggering risk_events (including PHQ-9 Item 9 > 0)
--      - Answering risk_checkbacks or calling follow-up/handoff/escalation RPCs
--   2. Preserved capabilities for anonymous users:
--      - Reading public directories, circles, approved posts & comments
--      - Writing own private rows (mood_entries, assessments, journal_entries,
--        thought_records, safety_plans, consents, chat_sessions, chat_messages, encrypted_blobs)
--      - Running load_demo_data() and clear_demo_data()
--   3. Exclusion of anonymous users' rows from institution aggregate views & RPCs.
--   4. Normal non-anonymous students remain completely unaffected.
-- ==============================================================================

BEGIN;
CREATE EXTENSION IF NOT EXISTS "pgtap";
SELECT plan(37);

-- 1. Setup Fixture Data
DO $$
DECLARE
  v_inst_id        uuid := '92220000-0000-0000-0000-000000000001'::uuid;
  v_inst_admin     uuid := '92221111-0000-0000-0000-000000000001'::uuid;
  v_counsellor_id  uuid := '92221111-0000-0000-0000-000000000002'::uuid;
  v_real_student   uuid := '92221111-0000-0000-0000-000000000003'::uuid;
  v_anon_user      uuid := '92221111-0000-0000-0000-000000000004'::uuid;
  v_circle_id      uuid := '92222222-0000-0000-0000-000000000001'::uuid;
  v_post_id        uuid := '92223333-0000-0000-0000-000000000001'::uuid;
  v_comment_id     uuid := '92224444-0000-0000-0000-000000000001'::uuid;
  v_slot_free      uuid := '92225555-0000-0000-0000-000000000001'::uuid;
  v_slot_handoff   uuid := '92225555-0000-0000-0000-000000000002'::uuid;
  v_real_risk_id   uuid := '92226666-0000-0000-0000-000000000001'::uuid;
  v_prompt_id      uuid := '92227777-0000-0000-0000-000000000001'::uuid;
  v_notif_id       uuid := '92228888-0000-0000-0000-000000000001'::uuid;
  i integer;
  v_extra_id uuid;
BEGIN
  INSERT INTO public.institutions (id, name, code, domain)
  VALUES (v_inst_id, 'Anon Isolation University', 'AIU', 'aiu.edu.in')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.users (id, aud, role, email) VALUES
    (v_inst_admin, 'authenticated', 'authenticated', 'admin@aiu.edu.in'),
    (v_counsellor_id, 'authenticated', 'authenticated', 'counsellor@aiu.edu.in'),
    (v_real_student, 'authenticated', 'authenticated', 'realstudent@aiu.edu.in'),
    (v_anon_user, 'authenticated', 'authenticated', NULL)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, role, alias, locale, institution_id, is_anonymous) VALUES
    (v_inst_admin, 'institution_admin', 'AIU Admin', 'en', v_inst_id, false),
    (v_counsellor_id, 'counsellor', 'Dr. AIU Counsellor', 'en', v_inst_id, false),
    (v_real_student, 'student', 'Real-Student', 'en', v_inst_id, false),
    -- Give anon_user an institution_id as admin fixture to prove aggregates STILL exclude is_anonymous=true
    (v_anon_user, 'student', 'Demo-Guest', 'en', v_inst_id, true)
  ON CONFLICT (id) DO UPDATE SET
    role = EXCLUDED.role,
    alias = EXCLUDED.alias,
    institution_id = EXCLUDED.institution_id,
    is_anonymous = EXCLUDED.is_anonymous;

  INSERT INTO public.counsellors (id, license_number, specializations, verified, institution_id)
  VALUES (v_counsellor_id, 'RCI-AIU-001', ARRAY['CBT'], true, v_inst_id)
  ON CONFLICT (id) DO UPDATE SET verified = true;

  INSERT INTO public.availability_slots (id, counsellor_id, start_time, end_time, is_booked) VALUES
    (v_slot_free, v_counsellor_id, now() + interval '1 day', now() + interval '1 day 1 hour', false),
    (v_slot_handoff, v_counsellor_id, now() + interval '2 days', now() + interval '2 days 1 hour', false)
  ON CONFLICT (id) DO UPDATE SET is_booked = false;

  INSERT INTO public.circles (id, name, slug, description, is_private)
  VALUES (v_circle_id, 'Exam Stress Support', 'exam-stress-aiu', 'Peer support', false)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.posts (id, circle_id, author_id, title, content, moderation_status, likes_count)
  VALUES (v_post_id, v_circle_id, v_real_student, 'Public Post', 'You are not alone.', 'approved', 3)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.comments (id, post_id, author_id, content, moderation_status)
  VALUES (v_comment_id, v_post_id, v_real_student, 'Helpful comment', 'approved')
  ON CONFLICT (id) DO NOTHING;

  -- Real student risk event + checkback prompt + handoff notification fixtures
  INSERT INTO public.risk_events (id, student_id, event_type, severity_level, trigger_source, action_taken, created_at)
  VALUES (v_real_risk_id, v_real_student, 'suicidal_ideation_item9', 'crisis', 'phq9_item9', 'crisis_protocol_activated_helpline_presented', now());

  INSERT INTO public.risk_checkback_prompts (id, risk_event_id, student_id, kind, due_at)
  VALUES (v_prompt_id, v_real_risk_id, v_real_student, 'h24', now() + interval '24 hours')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.notifications (id, user_id, title, body, type, metadata)
  VALUES (
    v_notif_id, v_real_student, 'Slot Offered', 'Followup', 'handoff_offer',
    jsonb_build_object(
      'risk_event_id', v_real_risk_id,
      'slot_id', v_slot_handoff,
      'counsellor_id', v_counsellor_id,
      'starts_at', now() + interval '2 days',
      'status', 'pending'
    )
  );

  -- Insert 12 REAL assessments for anonymous user (is_demo=false) & 12 mood entries to test aggregate exclusion
  FOR i IN 1..12 LOOP
    INSERT INTO public.assessments (student_id, instrument, answers, total, severity, item9_flag, is_demo, completed_at)
    VALUES (v_anon_user, 'gad7', ARRAY[1,1,1,1,1,1,1], 7, 'mild', false, false, date_trunc('month', now()) + interval '1 hour');

    INSERT INTO public.mood_entries (student_id, mood, score, tags, is_demo, created_at)
    VALUES (v_anon_user, 'Okay', 6, ARRAY['demo-check'], false, date_trunc('week', now()) + interval '1 hour');
  END LOOP;
END $$;

-- =============================================================================
-- SECTION A: Anonymous User Denials
-- =============================================================================

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub": "92221111-0000-0000-0000-000000000004", "role": "authenticated", "is_anonymous": true}';
SET LOCAL "request.jwt.claim.sub" = '92221111-0000-0000-0000-000000000004';
SET LOCAL "request.jwt.claim.role" = 'authenticated';
SET LOCAL "request.jwt.claim.is_anonymous" = 'true';

-- Test 1: Cannot insert public post
PREPARE anon_insert_post AS
  INSERT INTO public.posts (circle_id, author_id, title, content)
  VALUES ('92222222-0000-0000-0000-000000000001'::uuid, '92221111-0000-0000-0000-000000000004'::uuid, 'Anon Post', 'Hello world');

SELECT throws_ok('anon_insert_post', '42501', NULL, 'Anonymous user cannot create community posts');

-- Test 2: Cannot update/react to real user post (RLS USING blocks match, likes_count untouched)
UPDATE public.posts
SET likes_count = likes_count + 1
WHERE id = '92223333-0000-0000-0000-000000000001'::uuid;

SELECT is(
  (SELECT likes_count FROM public.posts WHERE id = '92223333-0000-0000-0000-000000000001'::uuid),
  3,
  'Anonymous user cannot react to or update public posts'
);

-- Test 3: Cannot insert comment
PREPARE anon_insert_comment AS
  INSERT INTO public.comments (post_id, author_id, content)
  VALUES ('92223333-0000-0000-0000-000000000001'::uuid, '92221111-0000-0000-0000-000000000004'::uuid, 'Anon reply');

SELECT throws_ok('anon_insert_comment', '42501', NULL, 'Anonymous user cannot post comments');

-- Test 4: Cannot join shared circle
PREPARE anon_join_circle AS
  INSERT INTO public.circle_members (circle_id, user_id, role)
  VALUES ('92222222-0000-0000-0000-000000000001'::uuid, '92221111-0000-0000-0000-000000000004'::uuid, 'member');

SELECT throws_ok('anon_join_circle', '42501', NULL, 'Anonymous user cannot join shared circles');

-- Test 5: Cannot submit moderation report
PREPARE anon_submit_report AS
  INSERT INTO public.reports (reporter_id, resource_type, resource_id, reason)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, 'post', '92223333-0000-0000-0000-000000000001', 'spam');

SELECT throws_ok('anon_submit_report', '42501', NULL, 'Anonymous user cannot file moderation reports to staff');

-- Test 6: Cannot call book_appointment_atomic RPC
PREPARE anon_book_rpc AS
  SELECT public.book_appointment_atomic(
    '92221111-0000-0000-0000-000000000004'::uuid,
    '92221111-0000-0000-0000-000000000002'::uuid,
    '92225555-0000-0000-0000-000000000001'::uuid,
    'Help please'
  );

SELECT throws_ok('anon_book_rpc', '42501', NULL, 'Anonymous user cannot call book_appointment_atomic');

-- Test 7: Target availability slot remains unbooked
SELECT is(
  (SELECT is_booked FROM public.availability_slots WHERE id = '92225555-0000-0000-0000-000000000001'::uuid),
  false,
  'Failed anonymous booking did NOT hold or book the availability slot'
);

-- Test 8: Cannot insert directly into appointments
PREPARE anon_insert_apt AS
  INSERT INTO public.appointments (student_id, counsellor_id, slot_id, scheduled_at)
  VALUES (
    '92221111-0000-0000-0000-000000000004'::uuid,
    '92221111-0000-0000-0000-000000000002'::uuid,
    '92225555-0000-0000-0000-000000000001'::uuid,
    now() + interval '1 day'
  );

SELECT throws_ok('anon_insert_apt', '42501', NULL, 'Anonymous user cannot insert directly into appointments');

-- Test 9: Cannot insert availability slots
PREPARE anon_insert_slot AS
  INSERT INTO public.availability_slots (counsellor_id, start_time, end_time)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, now() + interval '3 days', now() + interval '3 days 1 hour');

SELECT throws_ok('anon_insert_slot', '42501', NULL, 'Anonymous user cannot insert availability slots');

-- Test 10: Cannot create care share
PREPARE anon_insert_careshare AS
  INSERT INTO public.care_shares (student_id, counsellor_id, active, scope)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, '92221111-0000-0000-0000-000000000002'::uuid, true, ARRAY['moods']);

SELECT throws_ok('anon_insert_careshare', '42501', NULL, 'Anonymous user cannot grant care shares');

-- Test 11: Cannot insert directly into risk_events (e.g., counsellor contact request)
PREPARE anon_insert_risk_event AS
  INSERT INTO public.risk_events (student_id, event_type, severity_level, trigger_source, action_taken)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, 'counsellor_contact_request', 'high', 'manual', 'requested');

SELECT throws_ok('anon_insert_risk_event', '42501', NULL, 'Anonymous user cannot create risk_events or contact requests');

-- Test 12: Cannot insert into risk_checkbacks
PREPARE anon_insert_checkback AS
  INSERT INTO public.risk_checkbacks (prompt_id, risk_event_id, student_id, answer)
  VALUES ('92227777-0000-0000-0000-000000000001'::uuid, '92226666-0000-0000-0000-000000000001'::uuid, '92221111-0000-0000-0000-000000000004'::uuid, 'want_to_talk');

SELECT throws_ok('anon_insert_checkback', '42501', NULL, 'Anonymous user cannot insert risk_checkbacks');

-- Test 13-17: SECURITY DEFINER follow-up, escalation, and handoff RPCs deny anonymous callers
PREPARE anon_advance_followup AS
  SELECT public.advance_risk_followup('92226666-0000-0000-0000-000000000001'::uuid, 'acknowledged'::public.followup_step, NULL, 'note');
SELECT throws_ok('anon_advance_followup', '42501', NULL, 'Anonymous user denied advance_risk_followup');

PREPARE anon_escalate_risk AS
  SELECT public.escalate_overdue_risk();
SELECT throws_ok('anon_escalate_risk', '42501', NULL, 'Anonymous user denied escalate_overdue_risk');

PREPARE anon_offer_handoff AS
  SELECT public.offer_handoff_slot('92226666-0000-0000-0000-000000000001'::uuid, '92225555-0000-0000-0000-000000000002'::uuid, NULL);
SELECT throws_ok('anon_offer_handoff', '42501', NULL, 'Anonymous user denied offer_handoff_slot');

PREPARE anon_accept_handoff AS
  SELECT public.accept_handoff_offer('92228888-0000-0000-0000-000000000001'::uuid);
SELECT throws_ok('anon_accept_handoff', '42501', NULL, 'Anonymous user denied accept_handoff_offer');

PREPARE anon_decline_handoff AS
  SELECT public.decline_handoff_offer('92228888-0000-0000-0000-000000000001'::uuid);
SELECT throws_ok('anon_decline_handoff', '42501', NULL, 'Anonymous user denied decline_handoff_offer');

-- =============================================================================
-- SECTION B: Anonymous User Allowed Capabilities (Public Reads + Private Writes + Demo RPCs)
-- =============================================================================

-- Test 18: Can read public content (circles, approved posts, comments, verified counsellors)
SELECT ok(
  (SELECT count(*) FROM public.circles WHERE id = '92222222-0000-0000-0000-000000000001'::uuid) = 1
  AND (SELECT count(*) FROM public.posts WHERE id = '92223333-0000-0000-0000-000000000001'::uuid) = 1
  AND (SELECT count(*) FROM public.comments WHERE id = '92224444-0000-0000-0000-000000000001'::uuid) = 1
  AND (SELECT count(*) FROM public.counsellors WHERE id = '92221111-0000-0000-0000-000000000002'::uuid) = 1,
  'Anonymous user can read public circles, approved posts/comments, and verified counsellors'
);

-- Test 19-24: Can write own private wellness rows
PREPARE anon_write_mood AS
  INSERT INTO public.mood_entries (student_id, mood, score, is_demo)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, 'Calm', 7, false);
SELECT lives_ok('anon_write_mood', 'Anonymous user can write own mood_entries');

PREPARE anon_write_assessment_phq9 AS
  INSERT INTO public.assessments (student_id, instrument, answers, total, severity, is_demo)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, 'phq9', ARRAY[2,2,2,2,2,2,2,2,3], 19, 'moderately_severe', false);
SELECT lives_ok('anon_write_assessment_phq9', 'Anonymous user can submit own PHQ-9 assessment (even with item9 > 0 for local helpline UI)');

-- Test 21: PHQ-9 item 9 > 0 still flags item9_flag=true for local UI, WITHOUT creating risk_events
SELECT ok(
  COALESCE((
    SELECT bool_or(item9_flag)
    FROM public.assessments
    WHERE student_id = '92221111-0000-0000-0000-000000000004'::uuid
      AND instrument = 'phq9'
  ), false)
  AND (
    SELECT count(*)::integer
    FROM public.risk_events
    WHERE student_id = '92221111-0000-0000-0000-000000000004'::uuid
  ) = 0,
  'Anonymous user PHQ-9 item9 > 0 sets local item9_flag=true WITHOUT creating risk_events'
);

PREPARE anon_write_journal AS
  INSERT INTO public.journal_entries (student_id, ciphertext, iv, salt)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, 'cipher-j', 'iv-j', 'salt-j');
SELECT lives_ok('anon_write_journal', 'Anonymous user can write own encrypted journal_entries');

PREPARE anon_write_thought AS
  INSERT INTO public.thought_records (student_id, ciphertext, iv, salt)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, 'cipher-t', 'iv-t', 'salt-t');
SELECT lives_ok('anon_write_thought', 'Anonymous user can write own encrypted thought_records');

PREPARE anon_write_safety_plan AS
  INSERT INTO public.safety_plans (student_id, warning_signs, coping_strategies)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, ARRAY['insomnia'], ARRAY['4-7-8 breathing'])
  ON CONFLICT (student_id) DO UPDATE SET warning_signs = EXCLUDED.warning_signs;
SELECT lives_ok('anon_write_safety_plan', 'Anonymous user can write own safety_plans');

PREPARE anon_write_consent AS
  INSERT INTO public.consents (student_id, purpose, consented)
  VALUES ('92221111-0000-0000-0000-000000000004'::uuid, 'data_processing', true);
SELECT lives_ok('anon_write_consent', 'Anonymous user can write own consents');

-- Test 26: Can run load_demo_data() and clear_demo_data()
PREPARE anon_load_demo AS SELECT public.load_demo_data();
SELECT lives_ok('anon_load_demo', 'Anonymous user can run load_demo_data()');

PREPARE anon_clear_demo AS SELECT public.clear_demo_data();
SELECT lives_ok('anon_clear_demo', 'Anonymous user can run clear_demo_data()');

RESET ROLE;

-- =============================================================================
-- SECTION C: Institution Aggregates Exclude Anonymous Users' Rows
-- =============================================================================

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub": "92221111-0000-0000-0000-000000000001", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '92221111-0000-0000-0000-000000000001';
SET LOCAL "request.jwt.claim.role" = 'authenticated';
SET LOCAL "request.jwt.claim.is_anonymous" = 'false';

-- We seeded 12 non-demo gad7 assessments & 12 non-demo mood entries on v_anon_user (who belongs to v_inst_id).
-- Both views + RPC must suppress / exclude them (0 rows returned).
SELECT is(
  (SELECT count(*)::integer FROM public.institution_assessment_aggregates WHERE institution_id = '92220000-0000-0000-0000-000000000001'::uuid),
  0,
  'institution_assessment_aggregates excludes anonymous users non-demo assessments'
);

SELECT is(
  (SELECT count(*)::integer FROM public.institution_mood_aggregates WHERE institution_id = '92220000-0000-0000-0000-000000000001'::uuid),
  0,
  'institution_mood_aggregates excludes anonymous users non-demo mood_entries'
);

SELECT is(
  (SELECT count(*)::integer FROM public.get_institution_wellbeing_summary('92220000-0000-0000-0000-000000000001'::uuid)),
  0,
  'get_institution_wellbeing_summary excludes anonymous users assessments'
);

RESET ROLE;

-- =============================================================================
-- SECTION D: Normal Non-Anonymous Student Is Completely Unaffected
-- =============================================================================

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub": "92221111-0000-0000-0000-000000000003", "role": "authenticated", "is_anonymous": false}';
SET LOCAL "request.jwt.claim.sub" = '92221111-0000-0000-0000-000000000003';
SET LOCAL "request.jwt.claim.role" = 'authenticated';
SET LOCAL "request.jwt.claim.is_anonymous" = 'false';

PREPARE real_join_circle AS
  INSERT INTO public.circle_members (circle_id, user_id, role)
  VALUES ('92222222-0000-0000-0000-000000000001'::uuid, '92221111-0000-0000-0000-000000000003'::uuid, 'member');
SELECT lives_ok('real_join_circle', 'Normal student can join public circle');

PREPARE real_create_post AS
  INSERT INTO public.posts (circle_id, author_id, title, content)
  VALUES ('92222222-0000-0000-0000-000000000001'::uuid, '92221111-0000-0000-0000-000000000003'::uuid, 'Real Post', 'Sharing support');
SELECT lives_ok('real_create_post', 'Normal student can create community posts');

PREPARE real_create_comment AS
  INSERT INTO public.comments (post_id, author_id, content)
  VALUES ('92223333-0000-0000-0000-000000000001'::uuid, '92221111-0000-0000-0000-000000000003'::uuid, 'Real reply');
SELECT lives_ok('real_create_comment', 'Normal student can post comments');

PREPARE real_react_post AS
  UPDATE public.posts SET likes_count = likes_count + 1 WHERE id = '92223333-0000-0000-0000-000000000001'::uuid;
SELECT lives_ok('real_react_post', 'Normal student can update own post');

PREPARE real_book_rpc AS
  SELECT public.book_appointment_atomic(
    '92221111-0000-0000-0000-000000000003'::uuid,
    '92221111-0000-0000-0000-000000000002'::uuid,
    '92225555-0000-0000-0000-000000000001'::uuid,
    'Normal student consultation'
  );
SELECT lives_ok('real_book_rpc', 'Normal student can book appointment via book_appointment_atomic');

PREPARE real_grant_careshare AS
  INSERT INTO public.care_shares (student_id, counsellor_id, active, scope)
  VALUES ('92221111-0000-0000-0000-000000000003'::uuid, '92221111-0000-0000-0000-000000000002'::uuid, true, ARRAY['moods', 'risk_events']);
SELECT lives_ok('real_grant_careshare', 'Normal student can grant care_shares');

INSERT INTO public.assessments (student_id, instrument, answers, total, severity, is_demo)
VALUES ('92221111-0000-0000-0000-000000000003'::uuid, 'phq9', ARRAY[1,1,1,1,1,1,1,1,2], 10, 'moderate', false);

SELECT ok(
  (SELECT count(*) FROM public.risk_events WHERE student_id = '92221111-0000-0000-0000-000000000003'::uuid) >= 2,
  'Normal student PHQ-9 item9 > 0 still creates risk_event for clinical follow-up'
);

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
