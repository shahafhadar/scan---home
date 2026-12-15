-- The way up to Plus (docs/plans.md): a free trial the owner can start in one
-- tap, what the screens need to offer it at the right moment, and a count of
-- which moments lead anywhere.
--
--  1. plan_trials / start_plus_trial(): 14 days of Plus, once per household,
--     for its owner. It is the same plan row the service's owner writes by
--     hand (set_household_plan, reason 'trial'), so what happens when it
--     ends is what happens when any Plus ends: nothing is deleted.
--  2. my_plan(): also says who is asking (role, can_upgrade) and where the
--     trial stands, so a screen knows what to offer without asking twice.
--  3. household_history(): also says how many scans are older than the
--     plan's window, for "there are N older scans".
--  4. upgrade_prompts / log_upgrade_prompt(): one row each time an offer is
--     shown, turned down, or taken, per household and moment. For counting
--     which moments work; no person, phone or e-mail is kept.

-- ------------------------------------------------------------------- trial

-- One place for the length, read by the function that starts it and by the
-- screens (my_plan) that say it.
CREATE FUNCTION public.plan_trial_days()
RETURNS int LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT 14 $$;
REVOKE ALL ON FUNCTION public.plan_trial_days() FROM PUBLIC, anon, authenticated;

CREATE TABLE public.plan_trials (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  started_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.plan_trials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_trials FROM PUBLIC, anon, authenticated;

-- The moments an offer is made at; one list for the table and the function.
CREATE TABLE public.upgrade_prompts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  moment       text NOT NULL CHECK (moment IN ('sms', 'device', 'list', 'member', 'history', 'trial_end')),
  action       text NOT NULL CHECK (action IN ('shown', 'dismissed', 'trial', 'checkout')),
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX upgrade_prompts_household_at ON public.upgrade_prompts (household_id, at DESC);
ALTER TABLE public.upgrade_prompts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.upgrade_prompts FROM PUBLIC, anon, authenticated;

-- Writes one row of the count, unless this household has already written a
-- lot of them lately: it is a count, and a tap-happy screen must not grow it
-- without end. A name that is not one of the moments is not counted either.
CREATE FUNCTION public.note_upgrade_prompt(p_household_id uuid, p_moment text, p_action text)
RETURNS void LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF p_moment IS NULL OR p_action IS NULL
     OR p_moment NOT IN ('sms', 'device', 'list', 'member', 'history', 'trial_end')
     OR p_action NOT IN ('shown', 'dismissed', 'trial', 'checkout') THEN
    RETURN;
  END IF;
  IF (SELECT count(*) FROM public.upgrade_prompts
       WHERE household_id = p_household_id AND at > now() - interval '1 hour') >= 50 THEN
    RETURN;
  END IF;
  INSERT INTO public.upgrade_prompts (household_id, moment, action) VALUES (p_household_id, p_moment, p_action);
END
$$;
REVOKE ALL ON FUNCTION public.note_upgrade_prompt(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- A screen reports what happened to an offer, for the household it works in.
-- Any member may: a member is shown the offer too, and turns it down.
CREATE FUNCTION public.log_upgrade_prompt(p_moment text, p_action text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh uuid := public.my_current_household();
BEGIN
  IF auth.uid() IS NULL OR hh IS NULL OR public.my_role_in(hh) IS NULL THEN
    RAISE EXCEPTION 'not a member of the household' USING ERRCODE = '42501';
  END IF;
  -- Only the screens' own words: the trial is counted where it starts.
  IF p_action NOT IN ('shown', 'dismissed', 'checkout') THEN
    RETURN;
  END IF;
  PERFORM public.note_upgrade_prompt(hh, p_moment, p_action);
END
$$;
REVOKE ALL ON FUNCTION public.log_upgrade_prompt(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_upgrade_prompt(text, text) TO authenticated;

-- Starts the trial for the household the owner is working in. Once per
-- household, ever: a household that has had its trial, or is on Plus now,
-- is told so. `p_moment` is where the offer was made, for the count.
CREATE FUNCTION public.start_plus_trial(p_moment text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh   uuid := public.my_current_household();
  ends timestamptz := now() + make_interval(days => public.plan_trial_days());
BEGIN
  IF auth.uid() IS NULL OR hh IS NULL OR NOT public.is_household_owner(hh) THEN
    RAISE EXCEPTION 'only an owner of the household can start a trial' USING ERRCODE = '42501';
  END IF;
  -- Two taps at once start one trial.
  PERFORM pg_advisory_xact_lock(hashtextextended(hh::text, 6));
  IF public.household_tier(hh) = 'plus' THEN
    RAISE EXCEPTION 'already_plus';
  END IF;
  IF EXISTS (SELECT 1 FROM public.plan_trials WHERE household_id = hh) THEN
    RAISE EXCEPTION 'trial_used';
  END IF;
  INSERT INTO public.plan_trials (household_id, started_by) VALUES (hh, auth.uid());
  PERFORM public.set_household_plan(hh, 'plus', ends, 'trial');
  PERFORM public.note_upgrade_prompt(hh, p_moment, 'trial');
  RETURN jsonb_build_object('ok', true, 'ends_at', ends);
END
$$;
REVOKE ALL ON FUNCTION public.start_plus_trial(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_plus_trial(text) TO authenticated;

-- ----------------------------------------------------------------- my_plan

-- Same as before, plus who is asking and where the trial stands:
--   role         the asker's role in the household
--   can_upgrade  only an owner can start a trial or change the plan
--   trial        available: a free household that has not had its trial;
--                active: the Plus it has now is the trial; days: its length
CREATE OR REPLACE FUNCTION public.my_plan()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh       uuid := public.my_current_household();
  cur_tier public.plan_tier;
  tried    boolean;
BEGIN
  IF hh IS NULL THEN
    RETURN NULL;
  END IF;
  cur_tier := public.household_tier(hh);
  tried := EXISTS (SELECT 1 FROM public.plan_trials t WHERE t.household_id = hh);
  RETURN jsonb_build_object(
    'household_id', hh,
    'tier', cur_tier,
    'ends_at', CASE WHEN cur_tier = 'plus' THEN (SELECT p.ends_at FROM public.household_plans p WHERE p.household_id = hh) END,
    'role', public.my_role_in(hh),
    'can_upgrade', public.is_household_owner(hh),
    'trial', jsonb_build_object(
      'available', cur_tier = 'free' AND NOT tried,
      'active', cur_tier = 'plus' AND coalesce((SELECT p.reason = 'trial' FROM public.household_plans p WHERE p.household_id = hh), false),
      'days', public.plan_trial_days()),
    'limits', (SELECT jsonb_object_agg(l.key, l.value) FROM public.plan_limits l WHERE l.tier = cur_tier),
    'plus', (SELECT jsonb_object_agg(l.key, l.value) FROM public.plan_limits l WHERE l.tier = 'plus'),
    'usage', jsonb_build_object(
      'sms_per_month', (SELECT count(*) FROM public.sms_sends s
                         WHERE s.household_id = hh AND s.sent_at >= public.plan_month_start()),
      'devices', (SELECT count(*) FROM public.devices d WHERE d.household_id = hh),
      'lists', (SELECT count(*) FROM public.lists l WHERE l.household_id = hh AND l.archived_at IS NULL),
      'members', public.household_seats_taken(hh)));
END
$$;
REVOKE ALL ON FUNCTION public.my_plan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_plan() TO authenticated;

-- ------------------------------------------------------------------ history

-- Same as before, plus `older`: how many scans are older than the plan's
-- window. Only the first page says (the later ones return null): a free
-- household is told "there are N older scans" once, not on every page.
CREATE OR REPLACE FUNCTION public.household_history(
  p_household_id uuid,
  p_before       timestamptz DEFAULT NULL,
  p_before_id    uuid DEFAULT NULL,
  p_limit        int DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  days  int;
  since timestamptz;
  n     int := least(greatest(coalesce(p_limit, 50), 1), 200);
  page  jsonb;
  older int;
BEGIN
  PERFORM public.assert_household_member(p_household_id);
  days := public.plan_limit(p_household_id, 'history_days');
  since := CASE WHEN days IS NOT NULL THEN now() - make_interval(days => days) END;

  SELECT coalesce(jsonb_agg(r ORDER BY r.scanned_at DESC, r.scan_id DESC), '[]'::jsonb) INTO page
    FROM (
      SELECT s.scan_id, s.scanned_at, s.barcode, s.quantity, li.name, li.identified, l.name AS list_name,
             -- A scanner that has since moved to another household is not
             -- named: its name is that household's now.
             CASE WHEN d.household_id = p_household_id THEN coalesce(d.name, 'סורק') END AS device_name
        FROM public.scans s
        JOIN public.list_items li ON li.id = s.list_item_id
        JOIN public.lists l ON l.id = li.list_id
        LEFT JOIN public.devices d ON d.id = s.device_id
       WHERE li.household_id = p_household_id
         AND (since IS NULL OR s.scanned_at >= since)
         AND (p_before IS NULL
              OR s.scanned_at < p_before
              OR (p_before_id IS NOT NULL AND s.scanned_at = p_before AND s.scan_id < p_before_id))
       ORDER BY s.scanned_at DESC, s.scan_id DESC
       LIMIT n + 1
    ) r;

  IF since IS NOT NULL AND p_before IS NULL THEN
    SELECT count(*)::int INTO older
      FROM public.scans s JOIN public.list_items li ON li.id = s.list_item_id
     WHERE li.household_id = p_household_id AND s.scanned_at < since;
  END IF;

  RETURN jsonb_build_object(
    'since', since,
    'older', older,
    'more', jsonb_array_length(page) > n,
    'scans', CASE WHEN jsonb_array_length(page) > n THEN page - n ELSE page END);
END
$$;
REVOKE ALL ON FUNCTION public.household_history(uuid, timestamptz, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.household_history(uuid, timestamptz, uuid, int) TO authenticated;
