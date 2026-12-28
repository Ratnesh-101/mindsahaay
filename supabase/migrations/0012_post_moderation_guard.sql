-- ==============================================================================
-- Migration: 0012_post_moderation_guard.sql
-- Project: MindSahaay (Digital Mental Health Platform for Indian HEIs)
-- Description:
--   C5 Moderation Guard:
--   1. Change posts.moderation_status default from 'approved' to 'pending'.
--   2. Guard INSERT as well as UPDATE on public.posts so non-moderator,
--      non-trusted-backend callers (including direct PostgREST student inserts)
--      must start with moderation_status = 'pending' and cannot self-approve or
--      alter moderation_status.
--   3. Preserve existing UPDATE error message ('Unauthorized: Only moderators
--      can update moderation status') expected by existing pgTAP suite 07.
-- ==============================================================================

-- 1. Default new posts to 'pending' instead of 'approved'
ALTER TABLE public.posts
  ALTER COLUMN moderation_status SET DEFAULT 'pending'::public.moderation_status;

-- 2. Guard INSERT and UPDATE on moderation_status
CREATE OR REPLACE FUNCTION public.protect_post_moderation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'posts' AND TG_OP = 'INSERT' THEN
    IF NEW.moderation_status IS DISTINCT FROM 'pending'::public.moderation_status THEN
      IF NOT (public.is_trusted_backend() OR public.is_moderator()) THEN
        RAISE EXCEPTION 'Unauthorized: Student posts must start with pending moderation status'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.moderation_status IS DISTINCT FROM OLD.moderation_status THEN
      IF NOT (public.is_trusted_backend() OR public.is_moderator()) THEN
        RAISE EXCEPTION 'Unauthorized: Only moderators can update moderation status';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_post_moderation() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_protect_post_moderation ON public.posts;
CREATE TRIGGER trg_protect_post_moderation
  BEFORE INSERT OR UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.protect_post_moderation();

-- 3. Tighten posts INSERT RLS policy as defense in depth
DROP POLICY IF EXISTS "Students can create circle posts" ON public.posts;
CREATE POLICY "Students can create circle posts"
  ON public.posts FOR INSERT
  TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND (
      moderation_status = 'pending'::public.moderation_status
      OR public.is_moderator()
      OR public.is_trusted_backend()
    )
  );
