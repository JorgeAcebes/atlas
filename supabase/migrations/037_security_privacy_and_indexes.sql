-- 037_security_privacy_and_indexes.sql
-- Security, RLS privacy restoration, trigger immutability hardening, IDOR/is_test fixes,
-- storage quota CHECK constraints, and missing composite indexes.

-- 1. Ensure enable_experiences exists on public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS enable_experiences boolean NOT NULL DEFAULT false;

-- 2. Restore public.profiles SELECT visibility while keeping strict isolation for stealth test profiles (is_test = true)
--    Basic profile shells remain discoverable so search/ranking/follow-requests work for private accounts,
--    while private ascents/photos/notes/experiences remain gated by table RLS and SSR checks.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public profiles are viewable by everyone" ON public.profiles;
CREATE POLICY "Public profiles are viewable by everyone" ON public.profiles
  FOR SELECT USING (
    (select auth.uid()) = id
    OR (is_test IS NOT TRUE)
  );

-- 3. Prevent end-users from self-modifying immutable flags like profiles.is_test
CREATE OR REPLACE FUNCTION public.protect_profiles_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND auth.uid() IS NOT NULL THEN
    NEW.is_test := OLD.is_test;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profiles_immutable_fields ON public.profiles;
CREATE TRIGGER trg_protect_profiles_immutable_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profiles_immutable_fields();

-- 4. Harden public.connections against self-follows, follower_id spoofing & self-acceptance
DELETE FROM public.connections WHERE follower_id = following_id;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'connections_no_self_follow'
      AND conrelid = 'public.connections'::regclass
  ) THEN
    ALTER TABLE public.connections
      ADD CONSTRAINT connections_no_self_follow CHECK (follower_id <> following_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.protect_connections_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND auth.uid() IS NOT NULL THEN
    IF NEW.follower_id IS DISTINCT FROM OLD.follower_id
       OR NEW.following_id IS DISTINCT FROM OLD.following_id THEN
      RAISE EXCEPTION 'follower_id and following_id are immutable';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status = 'accepted'
       AND (select auth.uid()) <> OLD.following_id THEN
      RAISE EXCEPTION 'Only the recipient can accept a connection request';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_connections_update ON public.connections;
CREATE TRIGGER trg_protect_connections_update
  BEFORE UPDATE ON public.connections
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_connections_update();

-- 5. Harden public.record_companions against self-invites, inverted dates, participant spoofing & inviter self-acceptance
DELETE FROM public.record_companions WHERE inviter_id = companion_id;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'record_companions_no_self_invite'
      AND conrelid = 'public.record_companions'::regclass
  ) THEN
    ALTER TABLE public.record_companions
      ADD CONSTRAINT record_companions_no_self_invite CHECK (inviter_id <> companion_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'record_companions_end_date_after_start'
      AND conrelid = 'public.record_companions'::regclass
  ) THEN
    UPDATE public.record_companions
      SET end_date = NULL
      WHERE end_date IS NOT NULL AND end_date < start_date;

    ALTER TABLE public.record_companions
      ADD CONSTRAINT record_companions_end_date_after_start CHECK (end_date IS NULL OR end_date >= start_date);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.protect_record_companions_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND auth.uid() IS NOT NULL THEN
    IF NEW.inviter_id IS DISTINCT FROM OLD.inviter_id
       OR NEW.companion_id IS DISTINCT FROM OLD.companion_id
       OR NEW.trip_group_id IS DISTINCT FROM OLD.trip_group_id
       OR NEW.record_type IS DISTINCT FROM OLD.record_type
       OR NEW.item_type IS DISTINCT FROM OLD.item_type
       OR NEW.item_id IS DISTINCT FROM OLD.item_id THEN
      RAISE EXCEPTION 'Immutable record_companions fields cannot be modified';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status IN ('accepted', 'rejected')
       AND (select auth.uid()) <> OLD.companion_id THEN
      RAISE EXCEPTION 'Only the invited companion can accept or reject a trip invitation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_record_companions_update ON public.record_companions;
CREATE TRIGGER trg_protect_record_companions_update
  BEFORE UPDATE ON public.record_companions
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_record_companions_update();

-- 6. Harden public.summit_photos.file_size against negative/huge R2 cap tampering and keep user_id / path prefix immutable
UPDATE public.summit_photos SET file_size = 0 WHERE file_size < 0;
UPDATE public.summit_photos SET file_size = 15728640 WHERE file_size > 15728640;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'summit_photos_file_size_bounds'
      AND conrelid = 'public.summit_photos'::regclass
  ) THEN
    ALTER TABLE public.summit_photos
      ADD CONSTRAINT summit_photos_file_size_bounds
      CHECK (file_size IS NULL OR (file_size >= 0 AND file_size <= 15728640));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.protect_summit_photos_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND auth.uid() IS NOT NULL THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'summit_photos.user_id is immutable';
    END IF;

    NEW.file_size := OLD.file_size;

    IF NEW.storage_path IS DISTINCT FROM OLD.storage_path
       AND NEW.storage_path NOT LIKE (OLD.user_id::text || '/%') THEN
      RAISE EXCEPTION 'summit_photos.storage_path must stay within owner prefix';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_summit_photos_update ON public.summit_photos;
CREATE TRIGGER trg_protect_summit_photos_update
  BEFORE UPDATE ON public.summit_photos
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_summit_photos_update();

-- 7. Fix get_user_ranking IDOR (ignore untrusted p_follower, enforce auth.uid()) and exclude exp-/custom- in peaks mode
CREATE OR REPLACE FUNCTION public.get_user_ranking(
  p_summit_ids text[] default null,
  p_following_only boolean default false,
  p_follower uuid default null,
  p_mode text default 'countries'
) RETURNS TABLE (
  user_id uuid,
  username text,
  avatar_url text,
  ascents_count bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_effective_follower uuid := (select auth.uid());
BEGIN
  IF p_following_only = true AND v_effective_follower IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id AS user_id,
    p.username,
    p.avatar_url,
    count(distinct a.summit_id) AS ascents_count
  FROM public.profiles p
  LEFT JOIN public.ascents a ON p.id = a.user_id
    AND a.is_wishlist = false
    AND (p_summit_ids is null or a.summit_id = any(p_summit_ids))
    AND (
      (p_mode = 'countries' and a.summit_id like 'country-%') or
      (
        p_mode = 'peaks'
        and a.summit_id not like 'country-%'
        and a.summit_id not like 'region-%'
        and a.summit_id not like 'exp-%'
        and a.summit_id not like 'custom-%'
      )
    )
  WHERE
    (p.is_test IS NOT TRUE)
    AND (
      p_following_only = false
      or p.id = v_effective_follower
      or p.id in (
        select c.following_id
        from public.connections c
        where c.follower_id = v_effective_follower and c.status = 'accepted'
      )
    )
  GROUP BY p.id, p.username, p.avatar_url
  HAVING count(distinct a.summit_id) > 0
  ORDER BY ascents_count desc, p.username asc;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_ranking(text[], boolean, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_ranking(text[], boolean, uuid, text) TO authenticated, anon;

-- 8. Enforce is_test isolation in get_collective_summits and get_user_completed_summits
CREATE OR REPLACE FUNCTION public.get_collective_summits(
  p_mode text default 'countries',
  p_following_only boolean default false
)
RETURNS TABLE (
  summit_id text,
  visitor_ids uuid[],
  visitor_usernames text[],
  visitor_avatars text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
BEGIN
  IF p_following_only = true AND v_uid IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    sub.summit_id,
    array_agg(sub.id) AS visitor_ids,
    array_agg(sub.username) AS visitor_usernames,
    array_agg(sub.avatar_url) AS visitor_avatars
  FROM (
    SELECT DISTINCT
      a.summit_id,
      p.id,
      p.username,
      coalesce(p.avatar_url, '') AS avatar_url
    FROM public.ascents a
    JOIN public.profiles p ON p.id = a.user_id
    WHERE a.is_wishlist = false
      AND (p.is_test IS NOT TRUE)
      AND (
        (p_mode = 'countries' AND a.summit_id LIKE 'country-%')
        OR (
          p_mode = 'peaks'
          AND a.summit_id NOT LIKE 'country-%'
          AND a.summit_id NOT LIKE 'region-%'
          AND a.summit_id NOT LIKE 'exp-%'
          AND a.summit_id NOT LIKE 'custom-%'
        )
      )
      AND (
        (p_following_only = false AND p.is_public = true)
        OR p.id = v_uid
        OR p.id IN (
          SELECT c.following_id
          FROM public.connections c
          WHERE c.follower_id = v_uid AND c.status = 'accepted'
        )
      )
  ) sub
  GROUP BY sub.summit_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_collective_summits(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_collective_summits(text, boolean) TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.get_user_completed_summits(p_user_id uuid)
RETURNS TABLE (summit_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT DISTINCT a.summit_id
  FROM public.ascents a
  JOIN public.profiles p ON p.id = a.user_id
  WHERE a.user_id = p_user_id
    AND a.is_wishlist = false
    AND (p.is_test IS NOT TRUE OR p.id = (select auth.uid()));
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_completed_summits(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_completed_summits(uuid) TO authenticated, anon;

-- 9. Harden api_keys scopes constraint and remove duplicate key_hash index
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'api_keys_valid_scopes'
      AND conrelid = 'public.api_keys'::regclass
  ) THEN
    DELETE FROM public.api_keys
      WHERE NOT (scopes <@ ARRAY['read', 'photos:write', 'records:write']::text[] AND cardinality(scopes) > 0);

    ALTER TABLE public.api_keys
      ADD CONSTRAINT api_keys_valid_scopes
      CHECK (scopes <@ ARRAY['read', 'photos:write', 'records:write']::text[] AND cardinality(scopes) > 0);
  END IF;
END $$;

DROP INDEX IF EXISTS public.idx_api_keys_key_hash;

-- 10. Composite indexes for hot queries and ON DELETE CASCADE performance
CREATE INDEX IF NOT EXISTS idx_summit_photos_user_summit_taken
  ON public.summit_photos(user_id, summit_id, taken_on);

CREATE INDEX IF NOT EXISTS idx_summit_photos_user_created
  ON public.summit_photos(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_connections_following_status
  ON public.connections(following_id, status);

CREATE INDEX IF NOT EXISTS idx_connections_follower_status
  ON public.connections(follower_id, status);

CREATE INDEX IF NOT EXISTS idx_experience_records_user_exp_date
  ON public.experience_records(user_id, experience_id, achieved_on);

CREATE INDEX IF NOT EXISTS idx_experience_records_user_date
  ON public.experience_records(user_id, achieved_on DESC);

CREATE INDEX IF NOT EXISTS idx_custom_experiences_user
  ON public.custom_experiences(user_id);

CREATE INDEX IF NOT EXISTS idx_custom_experience_categories_user
  ON public.custom_experience_categories(user_id);

CREATE INDEX IF NOT EXISTS idx_record_companions_inviter_item_status
  ON public.record_companions(inviter_id, item_id, status);

CREATE INDEX IF NOT EXISTS idx_record_companions_companion_status
  ON public.record_companions(companion_id, status);
