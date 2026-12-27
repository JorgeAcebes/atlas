-- 039_default_enable_peaks_false.sql
-- Cambia el valor por defecto de profiles.enable_peaks a false SOLO para nuevos registros.
-- Los usuarios existentes conservan su valor actual intacto.
-- Si un usuario se registra desde /picos, el cliente envía raw_user_meta_data.enable_peaks = true.

ALTER TABLE public.profiles
  ALTER COLUMN enable_peaks SET DEFAULT false;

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

  -- Determine is_test from user metadata or email/username convention
  IF (coalesce(new.raw_user_meta_data->>'is_test', 'false') = 'true')
     OR (v_email ILIKE '%@test.%')
     OR (v_email ILIKE '%@e2e.%')
     OR (v_email ILIKE '%@example.com')
     OR (v_base_username ILIKE 'test_%')
     OR (v_base_username ILIKE 'qa_%') THEN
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
