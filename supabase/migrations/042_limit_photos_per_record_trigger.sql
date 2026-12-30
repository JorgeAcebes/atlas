-- 042_limit_photos_per_record_trigger.sql
-- Enforces the maximum of 4 photos per (user_id, summit_id, taken_on) record
-- atomically in PostgreSQL using a transaction-scoped advisory lock, eliminating
-- concurrent TOCTOU races across REST API v1, MCP batches, and browser uploads.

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

  PERFORM pg_advisory_xact_lock(
    hashtext('summit_photos_cap:' || NEW.user_id::text || '|' || NEW.summit_id || '|' || NEW.taken_on::text)
  );

  SELECT COUNT(*)::integer
  INTO v_count
  FROM public.summit_photos
  WHERE user_id = NEW.user_id
    AND summit_id = NEW.summit_id
    AND taken_on = NEW.taken_on;

  IF v_count >= 4 THEN
    RAISE EXCEPTION 'Maximum of 4 photos per record reached' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_max_photos_per_record() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_max_photos_per_record ON public.summit_photos;
CREATE TRIGGER trg_enforce_max_photos_per_record
  BEFORE INSERT ON public.summit_photos
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_photos_per_record();
