-- Several lists per household (docs/plans.md).
--
-- Until now a household had the one list made with it, and nothing in the app
-- made another. Now it may keep as many open lists as its plan allows. One of
-- them is the main list (lists.is_active): where a scan goes unless its
-- scanner or its product says otherwise, and the list the app opens first.
-- A scanner may fill a list of its own.
--
-- Every change to a list goes through the functions here, so the rules live
-- in one place: the plan's limit, a viewer changes nothing, the last open
-- list stays, and nothing sends scans to an archived list.
--
--  1. The app no longer writes lists, or a device's list, directly.
--  2. create_list, rename_list, set_active_list, archive_list, restore_list.
--  3. set_device_list: which list a scanner fills; NULL is the main list.
--  4. A scanner follows the main list unless it was given one: pairing no
--     longer pins it to the list that happened to be main at the time.
--  5. A list target must be an open list of the same household.

-- ----------------------------------------------------------- closed writes

REVOKE INSERT, UPDATE ON public.lists FROM authenticated;
REVOKE UPDATE (target_list_id) ON public.devices FROM authenticated;

-- Changing lists, or where a scanner sends scans: owners and members of the
-- household, not viewers. One message for "not yours" and "no such thing".
CREATE FUNCTION public.assert_can_change_lists(p_household_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
BEGIN
  IF p_household_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.my_writable_household_ids() AS w(id) WHERE w.id = p_household_id) THEN
    RAISE EXCEPTION 'only an owner or member of the household can change its lists' USING ERRCODE = '42501';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.assert_can_change_lists(uuid) FROM PUBLIC, anon, authenticated;

-- A list's name: trimmed, inner spaces folded, 1 to 40 characters.
CREATE FUNCTION public.clean_list_name(p_name text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE
  cleaned text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
BEGIN
  IF char_length(cleaned) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'a list name is 1 to 40 characters' USING ERRCODE = '22023';
  END IF;
  RETURN cleaned;
END
$$;
REVOKE ALL ON FUNCTION public.clean_list_name(text) FROM PUBLIC, anon, authenticated;

-- Room for one more open list under the household's plan, or 'plan_limit'.
-- The screen matches on that message, as it does for invites.
CREATE FUNCTION public.assert_room_for_list(p_household_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
DECLARE
  lim int := public.plan_limit(p_household_id, 'lists');
BEGIN
  IF lim IS NOT NULL
     AND (SELECT count(*) FROM public.lists WHERE household_id = p_household_id AND archived_at IS NULL) >= lim
  THEN
    RAISE EXCEPTION 'plan_limit' USING ERRCODE = 'P0001', HINT = 'lists';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.assert_room_for_list(uuid) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------- the lists
--
-- Each function below takes the household's list lock (advisory, key 5)
-- before it reads what it decides on, so two changes at once cannot both
-- squeeze into the last place, or both archive "the other" list.

CREATE FUNCTION public.create_list(p_household_id uuid, p_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  cleaned text := public.clean_list_name(p_name);
  new_id  uuid;
BEGIN
  PERFORM public.assert_can_change_lists(p_household_id);
  PERFORM pg_advisory_xact_lock(hashtextextended(p_household_id::text, 5));
  PERFORM public.assert_room_for_list(p_household_id);
  INSERT INTO public.lists (household_id, name, is_active)
       VALUES (p_household_id, cleaned,
               -- A household always has a main list; this is only ever true
               -- if something else went wrong before.
               NOT EXISTS (SELECT 1 FROM public.lists WHERE household_id = p_household_id AND is_active))
  RETURNING id INTO new_id;
  RETURN new_id;
END
$$;

CREATE FUNCTION public.rename_list(p_list_id uuid, p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  cleaned text := public.clean_list_name(p_name);
BEGIN
  PERFORM public.assert_can_change_lists((SELECT household_id FROM public.lists WHERE id = p_list_id));
  UPDATE public.lists SET name = cleaned WHERE id = p_list_id;
END
$$;

-- The main list: where scans go unless the scanner or the product says
-- otherwise, and the list the app opens first.
CREATE FUNCTION public.set_active_list(p_list_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh uuid := (SELECT household_id FROM public.lists WHERE id = p_list_id);
BEGIN
  PERFORM public.assert_can_change_lists(hh);
  PERFORM pg_advisory_xact_lock(hashtextextended(hh::text, 5));
  IF (SELECT archived_at FROM public.lists WHERE id = p_list_id) IS NOT NULL THEN
    RAISE EXCEPTION 'an archived list cannot be the main list' USING ERRCODE = '22023';
  END IF;
  -- One main list per household (lists_one_active_per_household): the old
  -- one steps down first.
  UPDATE public.lists SET is_active = false WHERE household_id = hh AND is_active AND id <> p_list_id;
  UPDATE public.lists SET is_active = true WHERE id = p_list_id AND NOT is_active;
END
$$;

-- Archived, not deleted: its items stay, and it can come back. The last open
-- list cannot go, since scans need somewhere to land. Scanners and products
-- that sent scans to it fall back to the main list; if it was the main list,
-- the oldest open list takes over.
CREATE FUNCTION public.archive_list(p_list_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  l public.lists%ROWTYPE;
BEGIN
  PERFORM public.assert_can_change_lists((SELECT household_id FROM public.lists WHERE id = p_list_id));
  SELECT * INTO l FROM public.lists WHERE id = p_list_id;
  PERFORM pg_advisory_xact_lock(hashtextextended(l.household_id::text, 5));
  SELECT * INTO l FROM public.lists WHERE id = p_list_id;
  IF l.archived_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lists
                  WHERE household_id = l.household_id AND archived_at IS NULL AND id <> l.id) THEN
    RAISE EXCEPTION 'last_list' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.devices SET target_list_id = NULL WHERE target_list_id = l.id;
  UPDATE public.household_products SET target_list_id = NULL WHERE target_list_id = l.id;
  IF l.is_active THEN
    UPDATE public.lists SET is_active = false WHERE id = l.id;
    UPDATE public.lists SET is_active = true
     WHERE id = (SELECT id FROM public.lists
                  WHERE household_id = l.household_id AND archived_at IS NULL AND id <> l.id
                  ORDER BY created_at, id LIMIT 1);
  END IF;
  UPDATE public.lists SET archived_at = now() WHERE id = l.id;
END
$$;

-- Bringing a list back is adding an open list, so it needs room in the plan.
CREATE FUNCTION public.restore_list(p_list_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh uuid := (SELECT household_id FROM public.lists WHERE id = p_list_id);
BEGIN
  PERFORM public.assert_can_change_lists(hh);
  PERFORM pg_advisory_xact_lock(hashtextextended(hh::text, 5));
  IF (SELECT archived_at FROM public.lists WHERE id = p_list_id) IS NULL THEN
    RETURN;
  END IF;
  PERFORM public.assert_room_for_list(hh);
  UPDATE public.lists SET archived_at = NULL WHERE id = p_list_id;
END
$$;

-- Which list a scanner fills: one of its household's open lists, or NULL for
-- the main list, whichever that is at the time.
CREATE FUNCTION public.set_device_list(p_device_id uuid, p_list_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh uuid := (SELECT household_id FROM public.devices WHERE id = p_device_id);
BEGIN
  PERFORM public.assert_can_change_lists(hh);
  PERFORM pg_advisory_xact_lock(hashtextextended(hh::text, 5));
  IF p_list_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.lists WHERE id = p_list_id AND household_id = hh AND archived_at IS NULL) THEN
    RAISE EXCEPTION 'not an open list of this household' USING ERRCODE = '22023';
  END IF;
  UPDATE public.devices SET target_list_id = p_list_id WHERE id = p_device_id;
END
$$;

REVOKE ALL ON FUNCTION public.create_list(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rename_list(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_active_list(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.archive_list(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.restore_list(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_device_list(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_list(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rename_list(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_active_list(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.archive_list(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.restore_list(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_device_list(uuid, uuid) TO authenticated;

-- ------------------------------------------------- scanners follow the main list

-- Pairing used to set the scanner's list to the household's main list of the
-- moment. With one list that was the same thing as following it; with
-- several, a scanner paired before the main list changed would keep filling
-- the old one. A scanner that was never given a list follows the main list.
UPDATE public.devices d
   SET target_list_id = NULL
  FROM public.lists l
 WHERE l.id = d.target_list_id AND l.is_active;

-- As in 20261214000001_household_plans.sql, but the scanner follows the main
-- list (target_list_id NULL) instead of being pinned to it.
CREATE OR REPLACE FUNCTION public.bind_device(p_device_id uuid, p_household uuid, p_name text, p_event text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  replayed   int;
  dev_serial text;
  lim        int;
BEGIN
  -- One pairing at a time per household, so two cannot both fit in the last place.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_household::text, 3));
  lim := public.plan_limit(p_household, 'devices');
  IF lim IS NOT NULL
     AND (SELECT count(*) FROM public.devices WHERE household_id = p_household AND id <> p_device_id) >= lim
  THEN
    RETURN jsonb_build_object(
      'ok', false, 'reason', 'plan_limit', 'limit', 'devices', 'max', lim,
      'error', CASE WHEN public.household_tier(p_household) = 'free'
                    THEN 'במנוי החינמי יש מקום לסורק אחד בבית. כדי להוסיף עוד סורק צריך Plus, או לשחרר את הסורק הקיים.'
                    ELSE format('בבית כבר יש %s סורקים, המספר המרבי. כדי להוסיף סורק, שחררו אחד מהם.', lim)
               END);
  END IF;

  UPDATE public.devices
     SET household_id = p_household,
         target_list_id = NULL,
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

-- ------------------------------------------------------- open targets only

-- As in 20261210000001_household_roles.sql, and the list must be open: an
-- archived list gets no new scans. archive_list clears targets before it
-- archives, so this never stands in its way.
CREATE OR REPLACE FUNCTION public.target_list_in_household()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.target_list_id IS NOT NULL
     AND (NEW.household_id IS NULL
          OR NOT EXISTS (SELECT 1 FROM public.lists l
                          WHERE l.id = NEW.target_list_id AND l.household_id = NEW.household_id
                            AND l.archived_at IS NULL)) THEN
    RAISE EXCEPTION 'target list belongs to another household, or is archived' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
