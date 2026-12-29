-- 040_security_hardening_qa.sql
-- Comprehensive security hardening from parallel QA audit:
--   1. push_subscriptions: remove direct client INSERT/UPDATE, enforce safe HTTPS endpoint CHECK
--   2. summit_photos: owner storage_path CHECK + BEFORE INSERT trigger preventing quota-DoS file_size forgery
--   3. record_companions: enforce status='pending' on INSERT, mutual visibility/non-test on SELECT, strict role transitions
--   4. api_keys: revoke direct client INSERT/UPDATE/DELETE (managed exclusively via /api/v1/keys using service_role)
--   5. experience_records / custom_experiences / custom_experience_categories / hidden_items: is_test + share_notes + category ownership
--   6. upload_intents table + updated get_total_photos_storage_bytes() including reserved staging bytes
--   7. rate_limit_hits table + check_rate_limit() atomic distributed RPC
--   8. Clean up zombie tables/functions (feed_comments, feed_likes, custom_categories, legacy funcs) & optimize indexes

-- ---------------------------------------------------------------------------
-- 1. public.push_subscriptions
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can create their own push subscriptions" ON public.push_subscriptions;
DROP POLICY IF EXISTS "Users can update their own push subscriptions" ON public.push_subscriptions;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'push_subscriptions_safe_endpoint'
      AND conrelid = 'public.push_subscriptions'::regclass
  ) THEN
    ALTER TABLE public.push_subscriptions
      ADD CONSTRAINT push_subscriptions_safe_endpoint CHECK (
        char_length(endpoint) BETWEEN 12 AND 2048
        AND endpoint ~* '^https://[a-z0-9]([a-z0-9-]*\.)+[a-z]{2,}(:443)?(/|$)'
        AND endpoint !~* '^https://[^/]*@'
        AND endpoint !~* '^https://(localhost|[^/]*\.(local|internal))(:|/|$)'
        AND endpoint !~* '^https://[0-9]{1,3}(\.[0-9]{1,3}){3}(:|/|$)'
      ) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. public.summit_photos
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'summit_photos_owner_storage_path'
      AND conrelid = 'public.summit_photos'::regclass
  ) THEN
    ALTER TABLE public.summit_photos
      ADD CONSTRAINT summit_photos_owner_storage_path
      CHECK (storage_path LIKE (user_id::text || '/%')) NOT VALID;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.protect_summit_photos_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') IN ('authenticated', 'anon') THEN
    IF NEW.storage_path IS NULL OR NEW.storage_path NOT LIKE (NEW.user_id::text || '/%') THEN
      RAISE EXCEPTION 'storage_path must be prefixed with owner user_id';
    END IF;
    IF NEW.storage_path LIKE '%..%' OR NEW.storage_path LIKE '%\%' THEN
      RAISE EXCEPTION 'Invalid storage_path';
    END IF;
    IF NEW.public_url IS NULL OR NEW.public_url !~* '^(/api/photos/view/|https://)' THEN
      RAISE EXCEPTION 'Invalid public_url';
    END IF;
    -- Prevent direct PostgREST inserts from inflating the global 9.5 GB R2 storage cap.
    -- Real server uploads run as service_role and record the verified byte count.
    NEW.file_size := 0;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_summit_photos_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_summit_photos_insert ON public.summit_photos;
CREATE TRIGGER trg_protect_summit_photos_insert
  BEFORE INSERT ON public.summit_photos
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_summit_photos_insert();

-- ---------------------------------------------------------------------------
-- 3. public.record_companions
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "View record companions policy" ON public.record_companions;
CREATE POLICY "View record companions policy" ON public.record_companions
  FOR SELECT USING (
    (select auth.uid()) = inviter_id
    OR (select auth.uid()) = companion_id
    OR (
      status = 'accepted'
      AND EXISTS (
        SELECT 1
        FROM public.profiles pi
        WHERE pi.id = record_companions.inviter_id
          AND pi.is_test IS NOT TRUE
          AND (
            pi.is_public = true
            OR EXISTS (
              SELECT 1
              FROM public.connections ci
              WHERE ci.following_id = record_companions.inviter_id
                AND ci.follower_id = (select auth.uid())
                AND ci.status = 'accepted'
            )
          )
      )
      AND EXISTS (
        SELECT 1
        FROM public.profiles pc
        WHERE pc.id = record_companions.companion_id
          AND pc.is_test IS NOT TRUE
          AND (
            pc.is_public = true
            OR EXISTS (
              SELECT 1
              FROM public.connections cc
              WHERE cc.following_id = record_companions.companion_id
                AND cc.follower_id = (select auth.uid())
                AND cc.status = 'accepted'
            )
          )
      )
    )
  );

DROP POLICY IF EXISTS "Insert record companions policy" ON public.record_companions;
CREATE POLICY "Insert record companions policy" ON public.record_companions
  FOR INSERT WITH CHECK (
    (select auth.uid()) = inviter_id
    AND status = 'pending'
    AND companion_record_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.connections c1
      WHERE c1.follower_id = (select auth.uid())
        AND c1.following_id = record_companions.companion_id
        AND c1.status = 'accepted'
    )
    AND EXISTS (
      SELECT 1
      FROM public.connections c2
      WHERE c2.follower_id = record_companions.companion_id
        AND c2.following_id = (select auth.uid())
        AND c2.status = 'accepted'
    )
  );

DROP POLICY IF EXISTS "Update record companions policy" ON public.record_companions;
CREATE POLICY "Update record companions policy" ON public.record_companions
  FOR UPDATE
  USING ((select auth.uid()) = companion_id OR (select auth.uid()) = inviter_id)
  WITH CHECK ((select auth.uid()) = companion_id OR (select auth.uid()) = inviter_id);

CREATE OR REPLACE FUNCTION public.protect_record_companions_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
BEGIN
  IF coalesce(auth.role(), '') IN ('authenticated', 'anon') THEN
    v_uid := (select auth.uid());

    IF NEW.inviter_id IS DISTINCT FROM OLD.inviter_id
       OR NEW.companion_id IS DISTINCT FROM OLD.companion_id
       OR NEW.item_id IS DISTINCT FROM OLD.item_id
       OR NEW.item_type IS DISTINCT FROM OLD.item_type THEN
      RAISE EXCEPTION 'Cannot modify immutable trip invitation participants or item';
    END IF;

    IF v_uid = OLD.inviter_id AND v_uid <> OLD.companion_id THEN
      IF NEW.companion_record_id IS DISTINCT FROM OLD.companion_record_id THEN
        RAISE EXCEPTION 'Only the invited companion can modify companion_record_id';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NEW.status IN ('accepted', 'rejected') THEN
          RAISE EXCEPTION 'Only the invited companion can accept or reject a trip invitation';
        END IF;
        IF OLD.status IN ('rejected', 'separated') AND NEW.status = 'pending' THEN
          RAISE EXCEPTION 'Cannot revert a rejected or separated invitation back to pending';
        END IF;
      END IF;
    ELSIF v_uid = OLD.companion_id AND v_uid <> OLD.inviter_id THEN
      IF NEW.inviter_record_id IS DISTINCT FROM OLD.inviter_record_id
         OR NEW.original_start_date IS DISTINCT FROM OLD.original_start_date
         OR NEW.original_end_date IS DISTINCT FROM OLD.original_end_date THEN
        RAISE EXCEPTION 'Only the inviter can modify original trip metadata';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NOT (
          (OLD.status = 'pending' AND NEW.status IN ('accepted', 'rejected'))
          OR (OLD.status = 'accepted' AND NEW.status = 'separated')
        ) THEN
          RAISE EXCEPTION 'Invalid invitation status transition for companion';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_record_companions_update() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. public.api_keys (read-only for authenticated; writes via service_role API)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can create their own API keys" ON public.api_keys;
DROP POLICY IF EXISTS "Users can update their own API keys" ON public.api_keys;
DROP POLICY IF EXISTS "Users can delete their own API keys" ON public.api_keys;

-- ---------------------------------------------------------------------------
-- 5. Privacy & is_test hardening on experience/custom/hidden tables
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public and connections can read experience records" ON public.experience_records;
CREATE POLICY "Public and connections can read experience records" ON public.experience_records
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = experience_records.user_id
        AND profiles.is_test IS NOT TRUE
        AND profiles.share_notes = true
        AND (
          profiles.is_public = true
          OR EXISTS (
            SELECT 1
            FROM public.connections
            WHERE connections.following_id = experience_records.user_id
              AND connections.follower_id = (select auth.uid())
              AND connections.status = 'accepted'
          )
        )
    )
    OR (select auth.uid()) = user_id
  );

DROP POLICY IF EXISTS "Public and connections can read custom experiences" ON public.custom_experiences;
CREATE POLICY "Public and connections can read custom experiences" ON public.custom_experiences
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = custom_experiences.user_id
        AND profiles.is_test IS NOT TRUE
        AND (
          profiles.is_public = true
          OR EXISTS (
            SELECT 1
            FROM public.connections
            WHERE connections.following_id = custom_experiences.user_id
              AND connections.follower_id = (select auth.uid())
              AND connections.status = 'accepted'
          )
        )
    )
    OR (select auth.uid()) = user_id
  );

DROP POLICY IF EXISTS "Users can insert their own custom experiences" ON public.custom_experiences;
CREATE POLICY "Users can insert their own custom experiences" ON public.custom_experiences
  FOR INSERT WITH CHECK (
    (select auth.uid()) = user_id
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.custom_experience_categories c
        WHERE c.id = custom_experiences.category_id
          AND c.user_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Users can update their own custom experiences" ON public.custom_experiences;
CREATE POLICY "Users can update their own custom experiences" ON public.custom_experiences
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK (
    (select auth.uid()) = user_id
    AND (
      category_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.custom_experience_categories c
        WHERE c.id = custom_experiences.category_id
          AND c.user_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Public and connections can read custom categories" ON public.custom_experience_categories;
CREATE POLICY "Public and connections can read custom categories" ON public.custom_experience_categories
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = custom_experience_categories.user_id
        AND profiles.is_test IS NOT TRUE
        AND (
          profiles.is_public = true
          OR EXISTS (
            SELECT 1
            FROM public.connections
            WHERE connections.following_id = custom_experience_categories.user_id
              AND connections.follower_id = (select auth.uid())
              AND connections.status = 'accepted'
          )
        )
    )
    OR (select auth.uid()) = user_id
  );

DROP POLICY IF EXISTS "Public and connections can read hidden items" ON public.hidden_items;
CREATE POLICY "Public and connections can read hidden items" ON public.hidden_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = hidden_items.user_id
        AND profiles.is_test IS NOT TRUE
        AND (
          profiles.is_public = true
          OR EXISTS (
            SELECT 1
            FROM public.connections
            WHERE connections.following_id = hidden_items.user_id
              AND connections.follower_id = (select auth.uid())
              AND connections.status = 'accepted'
          )
        )
    )
    OR (select auth.uid()) = user_id
  );

-- ---------------------------------------------------------------------------
-- 6. public.upload_intents (staging reservation + replay protection)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.upload_intents (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  staging_path text NOT NULL UNIQUE,
  final_path text NOT NULL,
  declared_bytes bigint NOT NULL CHECK (declared_bytes > 0 AND declared_bytes <= 15728640),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirming', 'confirmed', 'expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.upload_intents ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_upload_intents_user_status_exp
  ON public.upload_intents(user_id, status, expires_at);

CREATE OR REPLACE FUNCTION public.get_total_photos_storage_bytes()
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (
    COALESCE((SELECT SUM(file_size)::bigint FROM public.summit_photos), 0) +
    COALESCE((
      SELECT SUM(declared_bytes)::bigint
      FROM public.upload_intents
      WHERE status IN ('pending', 'confirming')
        AND expires_at > now()
    ), 0)
  )::bigint;
$$;

REVOKE ALL ON FUNCTION public.get_total_photos_storage_bytes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_total_photos_storage_bytes() TO service_role;

-- ---------------------------------------------------------------------------
-- 7. public.rate_limit_hits + atomic distributed check_rate_limit RPC
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_hits (
  id bigserial PRIMARY KEY,
  key text NOT NULL,
  hit_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rate_limit_hits ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_key_time
  ON public.rate_limit_hits(key, hit_at DESC);

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_window_seconds integer,
  p_max integer
)
RETURNS TABLE (
  allowed boolean,
  remaining integer,
  reset_ms integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window_start timestamptz := v_now - make_interval(secs => GREATEST(1, p_window_seconds));
  v_count integer;
  v_oldest timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_key));

  DELETE FROM public.rate_limit_hits
  WHERE key = p_key AND hit_at <= v_window_start;

  SELECT COUNT(*)::integer, MIN(hit_at)
  INTO v_count, v_oldest
  FROM public.rate_limit_hits
  WHERE key = p_key AND hit_at > v_window_start;

  IF v_count >= p_max THEN
    allowed := false;
    remaining := 0;
    reset_ms := GREATEST(
      1000,
      CEIL(EXTRACT(EPOCH FROM ((COALESCE(v_oldest, v_now) + make_interval(secs => GREATEST(1, p_window_seconds))) - v_now)) * 1000)::integer
    );
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.rate_limit_hits(key, hit_at) VALUES (p_key, v_now);
  allowed := true;
  remaining := GREATEST(0, p_max - (v_count + 1));
  reset_ms := GREATEST(1, p_window_seconds) * 1000;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

-- ---------------------------------------------------------------------------
-- 8. Cleanup zombie tables/functions & optimize indexes
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS public.feed_comments CASCADE;
DROP TABLE IF EXISTS public.feed_likes CASCADE;
DROP TABLE IF EXISTS public.custom_categories CASCADE;

DROP FUNCTION IF EXISTS public.cleanup_legacy_shared_peaks_photos();
DROP FUNCTION IF EXISTS public.cleanup_category_overrides();
DROP FUNCTION IF EXISTS public.get_email_for_login(text, text);

CREATE INDEX IF NOT EXISTS idx_ascents_user_achieved_on
  ON public.ascents(user_id, achieved_on DESC)
  WHERE is_wishlist = false;

DROP INDEX IF EXISTS public.idx_summit_photos_file_size;
