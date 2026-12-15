-- Plans: free and Plus (docs/plans.md).
--
-- A plan belongs to a household. When it is Plus, everyone in the household
-- has it: the list, the scanners and the people are the household's. There is
-- no payment yet; Plus is granted by hand with set_household_plan
-- (docs/processes/plans.md).
--
-- Every limit is enforced here, as the roles are; the screens only show it.
-- A limit stops something new from being added and nothing else: when Plus
-- ends, the scanners, people and lists a household already has keep working,
-- and a device that is already paired is never refused because of a plan.
--
--  1. household_plans: a household's plan and until when. No row is free.
--  2. plan_limits: what each plan allows, as data. NULL is no limit.
--  3. The texted list: an allowance per household per calendar month (Israel
--     time), on top of the per-person limits that stop abuse.
--  4. Scanners per household, checked where every pairing ends (bind_device).
--  5. People per household (members and open invites), checked when an invite
--     is made and again when it is accepted.
--  6. my_plan(): what the screens show -- the plan, its limits and the usage.

-- ------------------------------------------------------------------ plans

CREATE TYPE public.plan_tier AS ENUM ('free', 'plus');

CREATE TABLE public.household_plans (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  tier         public.plan_tier NOT NULL,
  ends_at      timestamptz,   -- NULL: until it is changed
  reason       text,          -- a word on why: "tester", "gift"
  changed_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.household_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.household_plans FROM PUBLIC, anon, authenticated;

CREATE TABLE public.plan_limits (
  tier  public.plan_tier NOT NULL,
  key   text NOT NULL CHECK (key IN ('sms_per_month', 'devices', 'lists', 'members', 'history_days')),
  value int CHECK (value IS NULL OR value >= 0),
  PRIMARY KEY (tier, key)
);
ALTER TABLE public.plan_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan_limits FROM PUBLIC, anon, authenticated;

INSERT INTO public.plan_limits (tier, key, value) VALUES
  ('free', 'sms_per_month', 3),  ('plus', 'sms_per_month', 30),
  ('free', 'devices', 1),        ('plus', 'devices', 5),
  ('free', 'lists', 1),          ('plus', 'lists', 10),
  ('free', 'members', 3),        ('plus', 'members', NULL),
  ('free', 'history_days', 30),  ('plus', 'history_days', NULL);

-- The plan a household has right now: Plus only while its row says so and
-- has not ended.
CREATE FUNCTION public.household_tier(p_household_id uuid)
RETURNS public.plan_tier LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT coalesce(
    (SELECT p.tier FROM public.household_plans p
      WHERE p.household_id = p_household_id AND (p.ends_at IS NULL OR p.ends_at > now())),
    'free'::public.plan_tier)
$$;
REVOKE ALL ON FUNCTION public.household_tier(uuid) FROM PUBLIC, anon, authenticated;

-- One limit of a household's plan; NULL is no limit. A key that is not in the
-- table is a mistake, and must not read as "no limit".
CREATE FUNCTION public.plan_limit(p_household_id uuid, p_key text)
RETURNS int LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
DECLARE
  lim int;
BEGIN
  SELECT l.value INTO lim FROM public.plan_limits l
   WHERE l.tier = public.household_tier(p_household_id) AND l.key = p_key;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown plan limit %', p_key;
  END IF;
  RETURN lim;
END
$$;
REVOKE ALL ON FUNCTION public.plan_limit(uuid, text) FROM PUBLIC, anon, authenticated;

-- The start of this month, Israel time: the texted-list allowance renews then.
CREATE FUNCTION public.plan_month_start()
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Jerusalem') AT TIME ZONE 'Asia/Jerusalem'
$$;
REVOKE ALL ON FUNCTION public.plan_month_start() FROM PUBLIC, anon, authenticated;

-- The places taken in a household: its members, and the invites still open.
CREATE FUNCTION public.household_seats_taken(p_household_id uuid)
RETURNS int LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT (SELECT count(*) FROM public.household_members m WHERE m.household_id = p_household_id)::int
       + (SELECT count(*) FROM public.household_invites i
           WHERE i.household_id = p_household_id AND i.used_at IS NULL AND i.expires_at > now())::int
$$;
REVOKE ALL ON FUNCTION public.household_seats_taken(uuid) FROM PUBLIC, anon, authenticated;

-- Granting, extending or ending a plan. Only the service's owner, from the
-- SQL editor (docs/processes/plans.md): nobody signed in to the app can call
-- it. Every change is recorded.
CREATE FUNCTION public.set_household_plan(
  p_household_id uuid, p_tier public.plan_tier, p_ends_at timestamptz DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.households WHERE id = p_household_id) THEN
    RAISE EXCEPTION 'no such household' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.household_plans (household_id, tier, ends_at, reason, changed_at)
       VALUES (p_household_id, p_tier, p_ends_at, p_reason, now())
  ON CONFLICT (household_id) DO UPDATE
     SET tier = excluded.tier, ends_at = excluded.ends_at, reason = excluded.reason, changed_at = now();
  INSERT INTO public.security_events (event, meta)
       VALUES ('plan_changed', jsonb_build_object(
         'household', p_household_id, 'tier', p_tier, 'ends_at', p_ends_at, 'reason', p_reason));
END
$$;
REVOKE ALL ON FUNCTION public.set_household_plan(uuid, public.plan_tier, timestamptz, text) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------- the texted list

ALTER TABLE public.sms_sends
  ADD COLUMN household_id uuid REFERENCES public.households(id) ON DELETE CASCADE;
CREATE INDEX sms_sends_household_recent ON public.sms_sends (household_id, sent_at DESC);

-- Asked by the web server before it texts the list. The allowance is the
-- household's, for this calendar month; the per-person limits (5 an hour, 20
-- a day) stay, against one person tapping again and again. Answers why not,
-- so the screen can say which limit was reached.
CREATE FUNCTION public.reserve_list_sms()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  me   uuid := auth.uid();
  hh   uuid := public.my_current_household();
  lim  int;
  used int;
BEGIN
  IF me IS NULL OR hh IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_household');
  END IF;
  -- Two taps at once, or two people in one household, must not both squeeze
  -- in under a limit. Always the household first, then the person.
  PERFORM pg_advisory_xact_lock(hashtextextended(hh::text, 1));
  PERFORM pg_advisory_xact_lock(hashtextextended(me::text, 0));

  IF (SELECT count(*) FROM public.sms_sends WHERE user_id = me AND sent_at > now() - interval '1 hour') >= 5
     OR (SELECT count(*) FROM public.sms_sends WHERE user_id = me AND sent_at > now() - interval '1 day') >= 20
  THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_often');
  END IF;

  lim  := public.plan_limit(hh, 'sms_per_month');
  used := (SELECT count(*) FROM public.sms_sends WHERE household_id = hh AND sent_at >= public.plan_month_start());
  IF lim IS NOT NULL AND used >= lim THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'plan_limit', 'used', used, 'limit', lim);
  END IF;

  INSERT INTO public.sms_sends (user_id, household_id) VALUES (me, hh);
  -- Kept a little over a month, so this month always counts in full.
  DELETE FROM public.sms_sends WHERE user_id = me AND sent_at < now() - interval '40 days';
  RETURN jsonb_build_object('ok', true, 'used', used + 1, 'limit', lim);
END
$$;
REVOKE ALL ON FUNCTION public.reserve_list_sms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_list_sms() TO authenticated;

-- The old yes/no, for the code that is still running until the new route is
-- out. Same rules. Dropped in a later migration.
CREATE OR REPLACE FUNCTION public.reserve_sms_send()
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (public.reserve_list_sms() ->> 'ok')::boolean
$$;

-- ---------------------------------------------------------------- scanners

-- Where both ways of pairing end. The limit counts the household's other
-- devices, so a household's only scanner can always be paired again after a
-- reset.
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

-- ------------------------------------------------------------------ people

-- An invite takes a place until it is used or expires, so the open invites
-- and the members together stay within the plan.
CREATE OR REPLACE FUNCTION public.create_household_invite(p_household_id uuid, p_email text, p_role public.member_role DEFAULT 'member')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  -- An opaque, unguessable token. gen_random_uuid() is a built-in, so it works
  -- under the empty search_path (pgcrypto's gen_random_bytes would not).
  tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  lim int;
BEGIN
  IF NOT public.is_household_owner(p_household_id) THEN
    RAISE EXCEPTION 'only an owner can invite' USING ERRCODE = '42501';
  END IF;
  IF p_role = 'owner' THEN
    RAISE EXCEPTION 'invite as member or viewer, promote to owner afterwards' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_household_id::text, 4));
  lim := public.plan_limit(p_household_id, 'members');
  IF lim IS NOT NULL AND public.household_seats_taken(p_household_id) >= lim THEN
    -- The screen matches on this message; it says nothing about the household.
    RAISE EXCEPTION 'plan_limit' USING ERRCODE = 'P0001', HINT = 'members';
  END IF;
  INSERT INTO public.household_invites (token, household_id, email, role, created_by, expires_at)
       VALUES (tok, p_household_id, lower(btrim(p_email)), p_role, auth.uid(), now() + interval '7 days');
  INSERT INTO public.security_events (event, user_id, meta)
       VALUES ('household_invite_created', auth.uid(), jsonb_build_object('household', p_household_id, 'role', p_role));
  RETURN tok;
END
$$;

-- As in 20261210000001_household_roles.sql, with the limit checked again on
-- the way in: an invite from before the limit, or from before Plus ended,
-- does not let the household grow past it.
CREATE OR REPLACE FUNCTION public.accept_household_invite(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  inv      public.household_invites%ROWTYPE;
  my_email text;
  joined   boolean;
  lim      int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  SELECT email INTO my_email FROM auth.users WHERE id = auth.uid() AND email_confirmed_at IS NOT NULL;
  SELECT * INTO inv FROM public.household_invites WHERE token = p_token FOR UPDATE;
  IF NOT FOUND OR inv.used_at IS NOT NULL OR inv.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ההזמנה אינה בתוקף');
  END IF;
  IF my_email IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error',
      'ההזמנה נשלחה למייל. הוסיפו את כתובת המייל הזו לחשבון (בעמוד החשבון) ואשרו אותה, ואז פתחו את ההזמנה שוב.');
  END IF;
  IF lower(my_email) <> inv.email THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ההזמנה נשלחה לכתובת אחרת');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.household_members
                  WHERE household_id = inv.household_id AND user_id = auth.uid()) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(inv.household_id::text, 4));
    lim := public.plan_limit(inv.household_id, 'members');
    IF lim IS NOT NULL
       AND (SELECT count(*) FROM public.household_members WHERE household_id = inv.household_id) >= lim
    THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'plan_limit', 'error',
        'במשק הבית הזה כבר יש את מספר האנשים המרבי במנוי שלו. בקשו ממי שהזמין אתכם לפנות מקום.');
    END IF;
  END IF;

  INSERT INTO public.household_members (household_id, user_id, role)
       VALUES (inv.household_id, auth.uid(), inv.role)
  ON CONFLICT (household_id, user_id) DO NOTHING;
  joined := FOUND;

  UPDATE public.household_invites SET used_at = now(), used_by = auth.uid() WHERE token = p_token;
  UPDATE public.profiles SET current_household_id = inv.household_id, updated_at = now() WHERE user_id = auth.uid();
  INSERT INTO public.security_events (event, user_id, meta)
       VALUES ('household_invite_accepted', auth.uid(),
               jsonb_build_object('household', inv.household_id, 'already_member', NOT joined));
  RETURN jsonb_build_object('ok', true, 'household_id', inv.household_id, 'already', NOT joined);
END
$$;

-- ---------------------------------------------------------------- my_plan

-- The current household's plan, its limits, Plus's limits (to show what
-- upgrading adds) and what is used now. Any member may read it, viewers too.
CREATE FUNCTION public.my_plan()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  hh       uuid := public.my_current_household();
  cur_tier public.plan_tier;
BEGIN
  IF hh IS NULL THEN
    RETURN NULL;
  END IF;
  cur_tier := public.household_tier(hh);
  RETURN jsonb_build_object(
    'household_id', hh,
    'tier', cur_tier,
    'ends_at', CASE WHEN cur_tier = 'plus' THEN (SELECT p.ends_at FROM public.household_plans p WHERE p.household_id = hh) END,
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
