-- 041_qa_fixes_rls_is_test.sql
-- Ensures stealth isolation for test accounts (profiles.is_test IS NOT TRUE)
-- on public.ascents and public.summit_photos SELECT policies, matching the
-- hardening already applied to experience/custom/hidden/companion tables in 040.

DROP POLICY IF EXISTS "Public and connections can read ascents" ON public.ascents;
CREATE POLICY "Public and connections can read ascents" ON public.ascents
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = ascents.user_id
        AND profiles.is_test IS NOT TRUE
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

DROP POLICY IF EXISTS "Public and connections can read summit photos" ON public.summit_photos;
CREATE POLICY "Public and connections can read summit photos" ON public.summit_photos
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE profiles.id = summit_photos.user_id
        AND profiles.is_test IS NOT TRUE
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
