-- 038_rls_performance_and_trigger_hardening.sql
-- Revokes public RPC execute grants from SECURITY DEFINER trigger functions,
-- aligns public.profiles.enable_experiences nullability/default with production,
-- optimizes all RLS policies with (select auth.uid()) initplan caching,
-- splits overlapping FOR ALL owner policies into INSERT/UPDATE/DELETE,
-- and adds missing foreign key covering indexes.

-- 1. Revoke direct RPC execute grants on SECURITY DEFINER trigger functions
REVOKE ALL ON FUNCTION public.protect_profiles_immutable_fields() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_connections_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_record_companions_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_summit_photos_update() FROM PUBLIC, anon, authenticated;

-- 2. Align public.profiles.enable_experiences cleanly with live non-null active state
UPDATE public.profiles SET enable_experiences = true WHERE enable_experiences IS NULL;
ALTER TABLE public.profiles ALTER COLUMN enable_experiences SET DEFAULT true;
ALTER TABLE public.profiles ALTER COLUMN enable_experiences SET NOT NULL;

-- 3. Optimize RLS policies with (select auth.uid()) and eliminate overlapping permissive SELECT policies

-- public.api_keys
DROP POLICY IF EXISTS "Users can view their own API keys" ON public.api_keys;
CREATE POLICY "Users can view their own API keys" ON public.api_keys
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can create their own API keys" ON public.api_keys;
CREATE POLICY "Users can create their own API keys" ON public.api_keys
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own API keys" ON public.api_keys;
CREATE POLICY "Users can update their own API keys" ON public.api_keys
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own API keys" ON public.api_keys;
CREATE POLICY "Users can delete their own API keys" ON public.api_keys
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.ascents (split FOR ALL owner policy to avoid duplicate SELECT evaluation)
DROP POLICY IF EXISTS "Users manage their own ascents" ON public.ascents;

DROP POLICY IF EXISTS "Public and connections can read ascents" ON public.ascents;
CREATE POLICY "Public and connections can read ascents" ON public.ascents
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = ascents.user_id
        AND profiles.share_notes = true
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

DROP POLICY IF EXISTS "Users can insert their own ascents" ON public.ascents;
CREATE POLICY "Users can insert their own ascents" ON public.ascents
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own ascents" ON public.ascents;
CREATE POLICY "Users can update their own ascents" ON public.ascents
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own ascents" ON public.ascents;
CREATE POLICY "Users can delete their own ascents" ON public.ascents
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.summit_photos (split FOR ALL owner policy to avoid duplicate SELECT evaluation)
DROP POLICY IF EXISTS "Users manage their own summit photos" ON public.summit_photos;

DROP POLICY IF EXISTS "Public and connections can read summit photos" ON public.summit_photos;
CREATE POLICY "Public and connections can read summit photos" ON public.summit_photos
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = summit_photos.user_id
        AND profiles.share_photos = true
        AND (
          profiles.is_public = true
          OR EXISTS (
            SELECT 1
            FROM public.connections
            WHERE connections.follower_id = (select auth.uid())
              AND connections.following_id = summit_photos.user_id
              AND connections.status = 'accepted'
          )
        )
    )
    OR user_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "Users can insert their own summit photos" ON public.summit_photos;
CREATE POLICY "Users can insert their own summit photos" ON public.summit_photos
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own summit photos" ON public.summit_photos;
CREATE POLICY "Users can update their own summit photos" ON public.summit_photos
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own summit photos" ON public.summit_photos;
CREATE POLICY "Users can delete their own summit photos" ON public.summit_photos
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.custom_experiences (split FOR ALL owner policy to avoid duplicate SELECT evaluation)
DROP POLICY IF EXISTS "Users can manage their own custom experiences" ON public.custom_experiences;

DROP POLICY IF EXISTS "Public and connections can read custom experiences" ON public.custom_experiences;
CREATE POLICY "Public and connections can read custom experiences" ON public.custom_experiences
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = custom_experiences.user_id
        AND profiles.is_public = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.connections
      WHERE connections.following_id = custom_experiences.user_id
        AND connections.follower_id = (select auth.uid())
        AND connections.status = 'accepted'
    )
    OR (select auth.uid()) = user_id
  );

DROP POLICY IF EXISTS "Users can insert their own custom experiences" ON public.custom_experiences;
CREATE POLICY "Users can insert their own custom experiences" ON public.custom_experiences
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own custom experiences" ON public.custom_experiences;
CREATE POLICY "Users can update their own custom experiences" ON public.custom_experiences
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own custom experiences" ON public.custom_experiences;
CREATE POLICY "Users can delete their own custom experiences" ON public.custom_experiences
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.experience_records (split FOR ALL owner policy to avoid duplicate SELECT evaluation)
DROP POLICY IF EXISTS "Users can manage their own experience records" ON public.experience_records;

DROP POLICY IF EXISTS "Public and connections can read experience records" ON public.experience_records;
CREATE POLICY "Public and connections can read experience records" ON public.experience_records
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = experience_records.user_id
        AND profiles.is_public = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.connections
      WHERE connections.following_id = experience_records.user_id
        AND connections.follower_id = (select auth.uid())
        AND connections.status = 'accepted'
    )
    OR (select auth.uid()) = user_id
  );

DROP POLICY IF EXISTS "Users can insert their own experience records" ON public.experience_records;
CREATE POLICY "Users can insert their own experience records" ON public.experience_records
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own experience records" ON public.experience_records;
CREATE POLICY "Users can update their own experience records" ON public.experience_records
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own experience records" ON public.experience_records;
CREATE POLICY "Users can delete their own experience records" ON public.experience_records
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.profiles
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "Users can insert their own profile" ON public.profiles
  FOR INSERT WITH CHECK ((select auth.uid()) = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles
  FOR UPDATE
  USING ((select auth.uid()) = id)
  WITH CHECK ((select auth.uid()) = id);

-- public.connections
DROP POLICY IF EXISTS "Users can view their connections" ON public.connections;
CREATE POLICY "Users can view their connections" ON public.connections
  FOR SELECT USING ((select auth.uid()) = follower_id OR (select auth.uid()) = following_id);

DROP POLICY IF EXISTS "Users can follow others" ON public.connections;
CREATE POLICY "Users can follow others" ON public.connections
  FOR INSERT WITH CHECK (
    (select auth.uid()) = follower_id
    AND (
      (
        status = 'accepted'
        AND EXISTS (
          SELECT 1
          FROM public.profiles
          WHERE profiles.id = connections.following_id
            AND profiles.is_public = true
        )
      )
      OR status = 'pending'
    )
  );

DROP POLICY IF EXISTS "Users can update connection requests they received" ON public.connections;
CREATE POLICY "Users can update connection requests they received" ON public.connections
  FOR UPDATE USING ((select auth.uid()) = following_id);

DROP POLICY IF EXISTS "Users can delete connections they are part of" ON public.connections;
CREATE POLICY "Users can delete connections they are part of" ON public.connections
  FOR DELETE USING ((select auth.uid()) = follower_id OR (select auth.uid()) = following_id);

-- public.custom_categories (guarded for clean replay when legacy table is absent)
DO $$
BEGIN
  IF to_regclass('public.custom_categories') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can manage their own custom categories" ON public.custom_categories;
    CREATE POLICY "Users can manage their own custom categories" ON public.custom_categories
      FOR ALL
      USING ((select auth.uid()) = user_id)
      WITH CHECK ((select auth.uid()) = user_id);
  END IF;
END $$;

-- public.custom_experience_categories
DROP POLICY IF EXISTS "Public and connections can read custom categories" ON public.custom_experience_categories;
CREATE POLICY "Public and connections can read custom categories" ON public.custom_experience_categories
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = custom_experience_categories.user_id
        AND profiles.is_public = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.connections
      WHERE connections.following_id = custom_experience_categories.user_id
        AND connections.follower_id = (select auth.uid())
        AND connections.status = 'accepted'
    )
    OR (select auth.uid()) = user_id
  );

DROP POLICY IF EXISTS "Users can insert their own custom categories" ON public.custom_experience_categories;
CREATE POLICY "Users can insert their own custom categories" ON public.custom_experience_categories
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own custom categories" ON public.custom_experience_categories;
CREATE POLICY "Users can update their own custom categories" ON public.custom_experience_categories
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own custom categories" ON public.custom_experience_categories;
CREATE POLICY "Users can delete their own custom categories" ON public.custom_experience_categories
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.hidden_items
DROP POLICY IF EXISTS "Public and connections can read hidden items" ON public.hidden_items;
CREATE POLICY "Public and connections can read hidden items" ON public.hidden_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = hidden_items.user_id
        AND profiles.is_public = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.connections
      WHERE connections.following_id = hidden_items.user_id
        AND connections.follower_id = (select auth.uid())
        AND connections.status = 'accepted'
    )
    OR (select auth.uid()) = user_id
  );

DROP POLICY IF EXISTS "Users can insert their own hidden items" ON public.hidden_items;
CREATE POLICY "Users can insert their own hidden items" ON public.hidden_items
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own hidden items" ON public.hidden_items;
CREATE POLICY "Users can delete their own hidden items" ON public.hidden_items
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.push_subscriptions
DROP POLICY IF EXISTS "Users can view their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can view their own push subscriptions" ON public.push_subscriptions
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can create their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can create their own push subscriptions" ON public.push_subscriptions
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can update their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can update their own push subscriptions" ON public.push_subscriptions
  FOR UPDATE
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can delete their own push subscriptions" ON public.push_subscriptions
  FOR DELETE USING ((select auth.uid()) = user_id);

-- public.record_companions
DROP POLICY IF EXISTS "View record companions policy" ON public.record_companions;
CREATE POLICY "View record companions policy" ON public.record_companions
  FOR SELECT USING (
    (select auth.uid()) = inviter_id
    OR (select auth.uid()) = companion_id
    OR (
      status = 'accepted'
      AND (
        EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = record_companions.companion_id
            AND p.is_public = true
        )
        OR EXISTS (
          SELECT 1
          FROM public.connections c
          WHERE c.following_id = record_companions.companion_id
            AND c.follower_id = (select auth.uid())
            AND c.status = 'accepted'
        )
      )
    )
  );

DROP POLICY IF EXISTS "Insert record companions policy" ON public.record_companions;
CREATE POLICY "Insert record companions policy" ON public.record_companions
  FOR INSERT WITH CHECK (
    (select auth.uid()) = inviter_id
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
  FOR UPDATE USING ((select auth.uid()) = companion_id OR (select auth.uid()) = inviter_id);

DROP POLICY IF EXISTS "Delete record companions policy" ON public.record_companions;
CREATE POLICY "Delete record companions policy" ON public.record_companions
  FOR DELETE USING ((select auth.uid()) = inviter_id OR (select auth.uid()) = companion_id);

-- public.feed_comments & public.feed_likes (guarded for clean replay when legacy tables are absent)
DO $$
BEGIN
  IF to_regclass('public.feed_comments') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can insert their own comments" ON public.feed_comments;
    CREATE POLICY "Users can insert their own comments" ON public.feed_comments
      FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

    DROP POLICY IF EXISTS "Users can delete their own comments" ON public.feed_comments;
    CREATE POLICY "Users can delete their own comments" ON public.feed_comments
      FOR DELETE USING ((select auth.uid()) = user_id);
  END IF;

  IF to_regclass('public.feed_likes') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can insert their own likes" ON public.feed_likes;
    CREATE POLICY "Users can insert their own likes" ON public.feed_likes
      FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

    DROP POLICY IF EXISTS "Users can delete their own likes" ON public.feed_likes;
    CREATE POLICY "Users can delete their own likes" ON public.feed_likes
      FOR DELETE USING ((select auth.uid()) = user_id);
  END IF;
END $$;

-- 4. Covering indexes for unindexed foreign keys
CREATE INDEX IF NOT EXISTS idx_custom_experiences_category_id
  ON public.custom_experiences(category_id);

DO $$
BEGIN
  IF to_regclass('public.custom_categories') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_custom_categories_user_id
      ON public.custom_categories(user_id);
  END IF;
  IF to_regclass('public.feed_comments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_feed_comments_user_id
      ON public.feed_comments(user_id);
  END IF;
END $$;
