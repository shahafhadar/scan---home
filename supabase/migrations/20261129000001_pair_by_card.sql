-- Pairing by the card in the box, and a device identity only its device can change.
--
-- Two holes closed (docs/device-cards.md):
--
--  1. Registration was unsigned and a new secret for a known serial reset the
--     device and took the new key. The serial is the WiFi MAC -- on the air for
--     anyone to read -- so anyone could unpair any scanner, or move it into
--     their own household. A known serial now keeps its key. The only ways to
--     change it are an owner releasing the device in the app (a short window,
--     for older firmware whose factory reset mints a new secret) or the owner's
--     signing key (a card manifest with allow_rekey).
--
--  2. Any signed-in person could list every unclaimed device on the service
--     and adopt one. Adoption now takes the code printed on the card that comes
--     in the box: proof of holding the product, not of being signed in.
--
-- A factory reset on current firmware keeps the device's identity and tells
-- the server, signed, to forget the household (device_reset). The card in the
-- box then pairs it again -- for the same household or for the next owner.

-- ------------------------------------------------------------------ cards

-- One card per device, issued by firmware/tools/device-card.sh and signed with
-- the owner's key. Only the hash is kept: the code is a credential, and a copy
-- of this table should not be one.
CREATE TABLE public.device_cards (
  serial     text PRIMARY KEY,
  code_hash  text UNIQUE NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  -- From the signed manifest. A card is replaced only by a newer manifest, so
  -- a captured old one cannot be replayed to bring back an old code.
  issued_at  timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.device_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_cards FROM PUBLIC, anon, authenticated;

-- Until when a registration with a different secret is accepted for this
-- serial. Null almost always.
ALTER TABLE public.devices ADD COLUMN rekey_until timestamptz;

-- The normalised form of a code as typed or scanned: case and separators
-- are not part of it.
CREATE FUNCTION public.normalise_code(p_code text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g') $$;
REVOKE ALL ON FUNCTION public.normalise_code(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.card_code_hash(p_code text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT encode(sha256(convert_to(public.normalise_code(p_code), 'UTF8')), 'hex') $$;
REVOKE ALL ON FUNCTION public.card_code_hash(text) FROM PUBLIC, anon, authenticated;

-- Server only: the route has already checked the owner's signature.
CREATE FUNCTION public.device_provision_card(
  p_serial      text,
  p_code_hash   text,
  p_issued_at   timestamptz,
  p_allow_rekey boolean DEFAULT false
)
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  previous timestamptz;
BEGIN
  SELECT issued_at INTO previous FROM public.device_cards WHERE serial = p_serial FOR UPDATE;
  IF previous IS NOT NULL AND previous >= p_issued_at THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale');
  END IF;

  BEGIN
    INSERT INTO public.device_cards (serial, code_hash, issued_at)
         VALUES (p_serial, p_code_hash, p_issued_at)
    ON CONFLICT (serial) DO UPDATE SET code_hash = EXCLUDED.code_hash, issued_at = EXCLUDED.issued_at;
  EXCEPTION WHEN unique_violation THEN
    -- The same code on two devices: only possible by reusing one.
    RETURN jsonb_build_object('ok', false, 'error', 'code_in_use');
  END;

  IF p_allow_rekey THEN
    UPDATE public.devices SET rekey_until = now() + interval '30 minutes' WHERE serial = p_serial;
  END IF;

  INSERT INTO public.security_events (event, meta)
       VALUES ('device_card_issued',
               jsonb_build_object('serial', p_serial, 'replaced', previous IS NOT NULL, 'allow_rekey', p_allow_rekey));
  RETURN jsonb_build_object('ok', true, 'replaced', previous IS NOT NULL);
END
$$;
REVOKE ALL ON FUNCTION public.device_provision_card(text, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------ registration

/*
 * First boot, and every boot until the device hears back.
 *
 * New serial            -> a new device: remember it and its key.
 * Same serial, same key -> a retry because our reply was lost, or a boot
 *                          after a reset. Nothing changes.
 * Same serial, new key  -> refused, unless the owner opened a window for it
 *                          (release_device, or a card with allow_rekey). This
 *                          is the call anyone can make, so it can never take
 *                          a device away from the household it belongs to.
 *
 * The claim token that used to ride on this call is ignored: no firmware sent
 * one, and a token accepted here could be guessed from anywhere. The
 * parameter stays only so a server still passing it keeps working while this
 * migration and the code that stops passing it are deployed.
 */
CREATE OR REPLACE FUNCTION public.device_register(
  p_serial       text,
  p_secret_hash  text,
  p_firmware     text DEFAULT NULL,
  p_pairing_code text DEFAULT NULL,
  p_claim_token  text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  dev     public.devices%ROWTYPE;
  code    text;
  created boolean := false;
  attempt int := 0;
BEGIN
  SELECT * INTO dev FROM public.devices WHERE serial = p_serial FOR UPDATE;

  IF FOUND AND dev.secret_hash <> p_secret_hash THEN
    IF dev.rekey_until IS NULL OR dev.rekey_until < now() THEN
      RETURN jsonb_build_object('error', 'identity_conflict');
    END IF;
    LOOP
      BEGIN
        UPDATE public.devices
           SET secret_hash = p_secret_hash,
               pairing_code = public.random_code(),
               household_id = NULL,
               target_list_id = NULL,
               status = 'unclaimed',
               name = NULL,
               firmware_version = coalesce(p_firmware, firmware_version),
               pending_command = NULL,
               rekey_until = NULL
         WHERE id = dev.id
        RETURNING * INTO dev;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        attempt := attempt + 1;
        IF attempt > 5 THEN RAISE; END IF;
      END;
    END LOOP;
    -- Scans recorded under the old key must not replay into a new owner.
    DELETE FROM public.scans WHERE device_id = dev.id AND list_item_id IS NULL;
    INSERT INTO public.security_events (event, meta)
         VALUES ('device_rekeyed', jsonb_build_object('serial', dev.serial));
  ELSIF NOT FOUND THEN
    -- Take the device's own code when it is free: it may already be showing
    -- it on its setup page. Otherwise fall back to one that is unused.
    code := CASE WHEN p_pairing_code ~ '^[A-Z2-9]{6}$' THEN p_pairing_code ELSE public.random_code() END;
    LOOP
      INSERT INTO public.devices (serial, secret_hash, pairing_code, firmware_version)
           VALUES (p_serial, p_secret_hash, code, p_firmware)
      ON CONFLICT (pairing_code) DO NOTHING
      RETURNING * INTO dev;
      EXIT WHEN FOUND;
      attempt := attempt + 1;
      IF attempt > 5 THEN
        RAISE EXCEPTION 'could not allocate a pairing code';
      END IF;
      code := public.random_code();
    END LOOP;
    created := true;
  END IF;

  RETURN jsonb_build_object(
    'pairing_code', dev.pairing_code,
    'status', dev.status,
    'claimed', dev.status = 'active',
    'created', created
  );
END
$$;
REVOKE ALL ON FUNCTION public.device_register(text, text, text, text, text) FROM PUBLIC, anon, authenticated;

/*
 * A factory reset, reported by the device itself (signed, so only the device
 * can make it). Forgets the household and the held scans, mints a new pairing
 * code, and leaves the key alone -- the card in the box pairs it again.
 */
CREATE FUNCTION public.device_reset(p_device_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  dev     public.devices%ROWTYPE;
  attempt int := 0;
BEGIN
  LOOP
    BEGIN
      UPDATE public.devices
         SET pairing_code = public.random_code(),
             household_id = NULL,
             target_list_id = NULL,
             status = 'unclaimed',
             name = NULL,
             pending_command = NULL
       WHERE id = p_device_id
      RETURNING * INTO dev;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      attempt := attempt + 1;
      IF attempt > 5 THEN RAISE; END IF;
    END;
  END LOOP;
  IF dev.id IS NULL THEN
    RAISE EXCEPTION 'unknown device %', p_device_id;
  END IF;

  DELETE FROM public.scans WHERE device_id = dev.id AND list_item_id IS NULL;
  INSERT INTO public.security_events (event, meta)
       VALUES ('device_reset', jsonb_build_object('serial', dev.serial));
  RETURN jsonb_build_object('pairing_code', dev.pairing_code, 'status', dev.status);
END
$$;
REVOKE ALL ON FUNCTION public.device_reset(uuid) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------- pairing

-- The household a person adds devices to: one they own or are a member of
-- (a viewer cannot add devices), owners' first. Until there is a chosen
-- "current household" this is the same choice everywhere.
CREATE FUNCTION public.my_device_household()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.household_id
    FROM public.household_members m
   WHERE m.user_id = auth.uid()
     AND m.role <> 'viewer'
     AND public.is_active_user()
   ORDER BY (m.role = 'owner') DESC, m.joined_at
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.my_device_household() FROM PUBLIC, anon, authenticated;

-- Failed attempts to pair, per person per hour. Both ways of pairing count.
CREATE FUNCTION public.pairing_attempts_left()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT count(*) < 10
    FROM public.security_events
   WHERE event = 'pairing_failed' AND user_id = auth.uid() AND at > now() - interval '1 hour'
$$;
REVOKE ALL ON FUNCTION public.pairing_attempts_left() FROM PUBLIC, anon, authenticated;

-- Binds an unclaimed device to the caller's household. Shared by both ways in.
CREATE FUNCTION public.bind_device(p_device_id uuid, p_household uuid, p_name text, p_event text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  replayed int;
  dev_serial text;
BEGIN
  UPDATE public.devices
     SET household_id = p_household,
         target_list_id = (SELECT id FROM public.lists WHERE household_id = p_household AND is_active LIMIT 1),
         status = 'active',
         rekey_until = NULL,
         name = coalesce(nullif(btrim(p_name), ''), name)
   WHERE id = p_device_id
  RETURNING serial INTO dev_serial;

  replayed := public.device_replay_held_scans(p_device_id);
  INSERT INTO public.security_events (event, user_id, meta)
       VALUES (p_event, auth.uid(), jsonb_build_object('serial', dev_serial));
  RETURN jsonb_build_object('ok', true, 'device_id', p_device_id, 'replayed_scans', replayed);
END
$$;
REVOKE ALL ON FUNCTION public.bind_device(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- The way in: the code on the card from the box, scanned (the QR opens
-- /pair/<code>) or typed.
CREATE FUNCTION public.claim_device_by_card(p_code text, p_name text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  household uuid := public.my_device_household();
  card      public.device_cards%ROWTYPE;
  dev       public.devices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF household IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'אין לכם הרשאה להוסיף מכשירים לבית הזה');
  END IF;
  IF NOT public.pairing_attempts_left() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'יותר מדי ניסיונות. נסו שוב בעוד שעה.');
  END IF;

  SELECT * INTO card FROM public.device_cards WHERE code_hash = public.card_code_hash(p_code);
  IF NOT FOUND THEN
    INSERT INTO public.security_events (event, user_id) VALUES ('pairing_failed', auth.uid());
    RETURN jsonb_build_object('ok', false, 'error', 'הקוד לא מוכר. בדקו שהוא זהה לקוד שעל הכרטיס.');
  END IF;

  SELECT * INTO dev FROM public.devices WHERE serial = card.serial FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error',
      'הסורק עוד לא התחבר לשרת. חברו אותו לרשת הבית דרך עמוד ההגדרה שלו, ונסו שוב.');
  END IF;
  IF dev.household_id = household THEN
    RETURN jsonb_build_object('ok', true, 'device_id', dev.id, 'replayed_scans', 0, 'already', true);
  END IF;
  IF dev.household_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error',
      'הסורק משויך לבית אחר. כדי להעביר אותו, אפסו אותו (החזקת הכפתור 10 שניות) ונסו שוב.');
  END IF;
  IF dev.status = 'disabled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'המכשיר הזה חסום');
  END IF;

  RETURN public.bind_device(dev.id, household, p_name, 'device_paired_by_card');
END
$$;
REVOKE ALL ON FUNCTION public.claim_device_by_card(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_device_by_card(text, text) TO authenticated;

-- The fallback: the six-character code the device shows on its setup page,
-- which only someone on the device's own WiFi can read. Now counted against
-- the same attempt limit, and only for a device nobody has.
CREATE OR REPLACE FUNCTION public.claim_device(p_code text, p_name text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  household uuid := public.my_device_household();
  dev       public.devices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF household IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'אין לכם הרשאה להוסיף מכשירים לבית הזה');
  END IF;
  IF NOT public.pairing_attempts_left() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'יותר מדי ניסיונות. נסו שוב בעוד שעה.');
  END IF;

  SELECT * INTO dev FROM public.devices WHERE pairing_code = public.normalise_code(p_code) FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.security_events (event, user_id) VALUES ('pairing_failed', auth.uid());
    RETURN jsonb_build_object('ok', false, 'error', 'לא נמצא מכשיר עם הקוד הזה');
  END IF;
  IF dev.household_id = household THEN
    RETURN jsonb_build_object('ok', true, 'device_id', dev.id, 'replayed_scans', 0, 'already', true);
  END IF;
  IF dev.household_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'המכשיר כבר משויך לחשבון אחר');
  END IF;
  IF dev.status = 'disabled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'המכשיר הזה חסום');
  END IF;

  RETURN public.bind_device(dev.id, household, p_name, 'device_paired_by_code');
END
$$;

-- Releasing a device in the app also opens a short window in which a new key
-- is accepted: what older firmware sends after its own factory reset.
CREATE OR REPLACE FUNCTION public.release_device(p_device_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh uuid;
BEGIN
  SELECT household_id INTO hh FROM public.devices WHERE id = p_device_id;
  IF hh IS NULL OR NOT public.is_household_owner(hh) THEN
    RAISE EXCEPTION 'only an owner can release a device' USING ERRCODE = '42501';
  END IF;
  UPDATE public.devices
     SET household_id = NULL, target_list_id = NULL, status = 'unclaimed', pending_command = NULL, name = NULL,
         rekey_until = now() + interval '30 minutes'
   WHERE id = p_device_id;
  INSERT INTO public.security_events (event, user_id, meta)
       VALUES ('device_released', auth.uid(), jsonb_build_object('device', p_device_id));
END
$$;

-- ----------------------------------------------------- the old ways in, gone

-- Listed every unclaimed device on the service to anyone signed in.
DROP FUNCTION public.adopt_device(text, text);
DROP FUNCTION public.list_adoptable_devices();
DROP FUNCTION public.adopt_window();
-- A code from the app typed into the device's setup page: the setup page
-- never had the field, and the only consumer was the unsigned registration.
DROP FUNCTION public.create_claim_token();
DROP FUNCTION public.apply_claim_token(uuid, text);
-- public.claim_tokens is left in place, unused, until it is deliberately removed.
