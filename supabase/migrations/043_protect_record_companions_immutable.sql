-- Migration 043: Harden protect_record_companions_update()
-- Prevents authenticated/anon callers from mutating trip_group_id or record_type
-- (blocking feed-card hijacking across public trip groups) and blocks inviters
-- from reverting an already accepted invitation back to pending.
-- Uses CREATE OR REPLACE FUNCTION directly (no DROP TRIGGER/POLICY).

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
       OR NEW.item_type IS DISTINCT FROM OLD.item_type
       OR NEW.trip_group_id IS DISTINCT FROM OLD.trip_group_id
       OR NEW.record_type IS DISTINCT FROM OLD.record_type THEN
      RAISE EXCEPTION 'Cannot modify immutable trip invitation participants, group, or item';
    END IF;

    IF v_uid = OLD.inviter_id AND v_uid <> OLD.companion_id THEN
      IF NEW.companion_record_id IS DISTINCT FROM OLD.companion_record_id THEN
        RAISE EXCEPTION 'Only the invited companion can modify companion_record_id';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NEW.status IN ('accepted', 'rejected') THEN
          RAISE EXCEPTION 'Only the invited companion can accept or reject a trip invitation';
        END IF;
        IF OLD.status IN ('accepted', 'rejected', 'separated') AND NEW.status = 'pending' THEN
          RAISE EXCEPTION 'Cannot revert an accepted, rejected, or separated invitation back to pending';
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
