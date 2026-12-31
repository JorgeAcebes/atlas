-- Migration 044: QA Batch 4 Security, RLS, Privacy, Photo Trigger & Index Fixes
-- Fixes:
--   - BUG-01: Drop surviving permissive legacy policies from 022 ("... own ..." vs "... their own ...")
--             that bypassed 040's category_id ownership check and 038's initplan optimization.
--   - BUG-03: Allow inserting status='accepted' in record_companions ONLY when a reciprocal accepted
--             row already exists on the exact same trip_group_id (fixing mutual trip linking).
--   - BUG-05: Remove profiles.share_notes = true row-level gate from ascents & experience_records
--             SELECT policies so disabling "Mostrar mis notas" only hides notes, not entire maps.
--   - BUG-24: Enforce the 4-photo-per-record cap on BEFORE INSERT OR UPDATE (not just INSERT).
--   - BUG-38: Enforce case-insensitive uniqueness on profiles.username.
--   - BUG-06: Index upload_intents.expires_at for efficient expired-intent cleanup.

-- ---------------------------------------------------------------------------
-- 1. BUG-01: Drop surviving legacy policies from migration 022
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can insert own custom experiences" ON public.custom_experiences;
DROP POLICY IF EXISTS "Users can update own custom experiences" ON public.custom_experiences;
DROP POLICY IF EXISTS "Users can delete own custom experiences" ON public.custom_experiences;

DROP POLICY IF EXISTS "Users can insert own experience records" ON public.experience_records;
DROP POLICY IF EXISTS "Users can update own experience records" ON public.experience_records;
DROP POLICY IF EXISTS "Users can delete own experience records" ON public.experience_records;

-- ---------------------------------------------------------------------------
-- 2. BUG-03: Mutual companion insert support on public.record_companions
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Insert record companions policy" ON public.record_companions;
CREATE POLICY "Insert record companions policy" ON public.record_companions
  FOR INSERT WITH CHECK (
    (select auth.uid()) = inviter_id
    AND companion_record_id IS NULL
    AND (
      status = 'pending'
      OR (
        status = 'accepted'
        AND EXISTS (
          SELECT 1
          FROM public.record_companions rev
          WHERE rev.trip_group_id = record_companions.trip_group_id
            AND rev.inviter_id = record_companions.companion_id
            AND rev.companion_id = (select auth.uid())
            AND rev.status = 'accepted'
        )
      )
    )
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

-- ---------------------------------------------------------------------------
-- 3. BUG-05: Keep ascents & experience_records readable when share_notes=false
--            (notes masking is handled at presentation/field level)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public and connections can read ascents" ON public.ascents;
CREATE POLICY "Public and connections can read ascents" ON public.ascents
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = ascents.user_id
        AND profiles.is_test IS NOT TRUE
        AND (
          profiles.is_public = true
          OR EXISTS (
            SELECT 1
            FROM public.connections
            WHERE connections.follower_id = (select auth.uid())
              AND connections.following_id = ascents.user_id
              AND connections.status = 'accepted'
          )
        )
    )
    OR user_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Public and connections can read experience records" ON public.experience_records;
CREATE POLICY "Public and connections can read experience records" ON public.experience_records
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = experience_records.user_id
        AND profiles.is_test IS NOT TRUE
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

-- ---------------------------------------------------------------------------
-- 4. BUG-24: Enforce 4-photo-per-record cap on BEFORE INSERT OR UPDATE
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_max_photos_per_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NEW.user_id IS NULL OR NEW.summit_id IS NULL OR NEW.taken_on IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
     AND NEW.summit_id IS NOT DISTINCT FROM OLD.summit_id
     AND NEW.taken_on IS NOT DISTINCT FROM OLD.taken_on THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('summit_photos_cap:' || NEW.user_id::text || '|' || NEW.summit_id || '|' || NEW.taken_on::text)
  );

  SELECT COUNT(*)::integer
  INTO v_count
  FROM public.summit_photos
  WHERE user_id = NEW.user_id
    AND summit_id = NEW.summit_id
    AND taken_on = NEW.taken_on
    AND (TG_OP = 'INSERT' OR id IS DISTINCT FROM OLD.id);

  IF v_count >= 4 THEN
    RAISE EXCEPTION 'Maximum of 4 photos per record reached' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_max_photos_per_record() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_max_photos_per_record ON public.summit_photos;
CREATE TRIGGER trg_enforce_max_photos_per_record
  BEFORE INSERT OR UPDATE ON public.summit_photos
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_photos_per_record();

-- ---------------------------------------------------------------------------
-- 5. BUG-38 & BUG-06: Case-insensitive username uniqueness + upload_intents expiry index
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_username_lower_unique
  ON public.profiles (lower(username))
  WHERE username IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_upload_intents_expires_at
  ON public.upload_intents (expires_at);

-- ---------------------------------------------------------------------------
-- 6. BUG-07: Index rate_limit_hits.hit_at for fast periodic pruning
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_hit_at
  ON public.rate_limit_hits (hit_at);

-- ---------------------------------------------------------------------------
-- 7. BUG-16: Escape underscore wildcard in handle_new_user() is_test detection
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_email text;
  v_base_username text;
  v_username text;
  v_exists boolean;
  v_is_test boolean := false;
  v_enable_peaks boolean := false;
  v_attempts int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = new.id) THEN
    RETURN new;
  END IF;

  v_email := coalesce(new.email, '');
  v_base_username := split_part(v_email, '@', 1);
  v_base_username := lower(regexp_replace(v_base_username, '[^a-zA-Z0-9_]', '', 'g'));

  -- Determine is_test from user metadata or email/username convention (literal underscore)
  IF (coalesce(new.raw_user_meta_data->>'is_test', 'false') = 'true')
     OR (v_email ILIKE '%@test.%')
     OR (v_email ILIKE '%@e2e.%')
     OR (v_email ILIKE '%@example.com')
     OR (v_base_username ~* '^(test|qa)_') THEN
    v_is_test := true;
  END IF;

  -- Only enable peaks on signup when explicitly requested (e.g. registering from /picos)
  IF lower(coalesce(new.raw_user_meta_data->>'enable_peaks', 'false')) = 'true' THEN
    v_enable_peaks := true;
  END IF;

  -- Eliminar números del final
  v_base_username := regexp_replace(v_base_username, '[0-9]+$', '');

  IF length(v_base_username) < 3 THEN
    v_base_username := 'user';
  END IF;

  v_base_username := left(v_base_username, 16);
  v_username := v_base_username;

  LOOP
    SELECT EXISTS(SELECT 1 FROM public.profiles WHERE username = v_username) INTO v_exists;

    IF NOT v_exists THEN
      BEGIN
        INSERT INTO public.profiles (id, username, is_public, is_test, enable_peaks)
        VALUES (new.id, v_username, true, v_is_test, v_enable_peaks);
        RETURN new;
      EXCEPTION WHEN unique_violation THEN
        IF EXISTS (SELECT 1 FROM public.profiles WHERE id = new.id) THEN
          RETURN new;
        END IF;
      END;
    END IF;

    v_attempts := v_attempts + 1;
    v_username := v_base_username || lpad(floor(random() * 10000)::text, 4, '0');

    IF v_attempts > 50 THEN
      v_username := v_base_username || substr(new.id::text, 1, 8);
      BEGIN
        INSERT INTO public.profiles (id, username, is_public, is_test, enable_peaks)
        VALUES (new.id, v_username, true, v_is_test, v_enable_peaks);
      EXCEPTION WHEN unique_violation THEN
        NULL;
      END;
      RETURN new;
    END IF;
  END LOOP;
END;
$function$;
