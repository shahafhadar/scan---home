-- Authentication and accounts, enforced by the database rather than trusted
-- to the app (docs/auth-hardening.md).
--
--  1. A session that has ended -- signed out, signed out everywhere, revoked by
--     a suspension -- stops working at once. Until now an access token kept
--     reading data until it expired (up to an hour), because PostgREST and RLS
--     only checked its signature. Every check now also asks GoTrue's own
--     session table whether the session still exists.
--  2. A suspended, disabled or deleted account is cut off from every RPC, not
--     only from tables. RPCs are SECURITY DEFINER and skip RLS, so several
--     checked household membership but not the account. A PostgREST
--     pre-request check now refuses any request from an inactive account or an
--     ended session before it reaches any function.
--  3. Suspending or deleting an account ends all its sessions, and a hook for
--     GoTrue refuses to issue new tokens to it (sign-in and refresh alike).
--     The hook only acts once it is switched on in the Supabase dashboard.
--  4. A household invite binds to a confirmed e-mail. An account without one
--     (phone-only) passed the old comparison, because NULL <> x is not true.
--  5. Changes to a person's e-mail or phone are recorded in the security trail.
--  6. Sending texts: the shopping-list allowance can no longer be refunded by
--     the person it limits, and sign-in codes have a service-wide hourly cap.

-- ---------------------------------------------------------------- sessions

-- The session the caller's token belongs to still exists and has not run out.
-- Every token GoTrue issues to a person carries its session_id. A token
-- without one, or for a session that was deleted, is not a live session.
CREATE FUNCTION public.current_session_ok()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM auth.sessions s
     WHERE s.id = (
             SELECT CASE WHEN v ~ '^[0-9a-fA-F-]{36}$' THEN v::uuid END
               FROM (SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id' AS v) c
           )
       AND s.user_id = auth.uid()
       AND (s.not_after IS NULL OR s.not_after > now())
  )
$$;
REVOKE ALL ON FUNCTION public.current_session_ok() FROM PUBLIC, anon, authenticated;

-- Active account and a live session: the one test every check reads.
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE((SELECT status = 'active' FROM public.profiles WHERE user_id = auth.uid()), false)
     AND public.current_session_ok()
$$;

-- The choke point for household data, now through is_active_user().
CREATE OR REPLACE FUNCTION public.my_household_ids()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.household_id
    FROM public.household_members m
   WHERE m.user_id = auth.uid()
     AND public.is_active_user()
$$;

CREATE OR REPLACE FUNCTION public.my_role_in(p_household_id uuid)
RETURNS public.member_role LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.role FROM public.household_members m
   WHERE m.household_id = p_household_id AND m.user_id = auth.uid()
     AND public.is_active_user()
$$;

/*
 * Runs before every PostgREST request (pgrst.db_pre_request, set below). A
 * signed-in caller whose account is not active, or whose session has ended,
 * is refused here -- before any table or SECURITY DEFINER function -- so no
 * RPC can forget to check. Anonymous and service calls pass untouched.
 */
CREATE FUNCTION public.check_request()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') <> 'authenticated' THEN
    RETURN;
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'session is not active' USING ERRCODE = '42501',
      HINT = 'Sign in again. A suspended or deleted account cannot use the API.';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.check_request() FROM PUBLIC;
-- PostgREST calls it as the request's role.
GRANT EXECUTE ON FUNCTION public.check_request() TO anon, authenticated;

DO $$
BEGIN
  -- Only on a real Supabase project; the test database has no PostgREST.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
    EXECUTE 'ALTER ROLE authenticator SET pgrst.db_pre_request = ''public.check_request''';
    NOTIFY pgrst, 'reload config';
  END IF;
END
$$;

-- Ends every session of a person (or every one but `p_keep`). The refresh
-- tokens go with them (ON DELETE CASCADE), so nothing can be renewed; with
-- current_session_ok() the access tokens stop working at once as well.
CREATE FUNCTION public.revoke_user_sessions(p_user_id uuid, p_keep uuid DEFAULT NULL)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  ended int;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_user_id AND (p_keep IS NULL OR id <> p_keep);
  GET DIAGNOSTICS ended = ROW_COUNT;
  RETURN ended;
EXCEPTION WHEN insufficient_privilege THEN
  -- Never let this take the status change down with it: the account is cut
  -- off by its status anyway. Say so in the trail.
  INSERT INTO public.security_events (event, user_id) VALUES ('session_revoke_failed', p_user_id);
  RETURN -1;
END
$$;
REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------- account status

CREATE OR REPLACE FUNCTION public.set_account_status(p_user_id uuid, p_status public.account_status)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  ended int := 0;
BEGIN
  INSERT INTO public.profiles (user_id, status) VALUES (p_user_id, p_status)
  ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now();
  -- Suspending is pointless if a signed-in phone keeps working.
  IF p_status <> 'active' THEN
    ended := public.revoke_user_sessions(p_user_id);
  END IF;
  INSERT INTO public.security_events (event, user_id, meta)
       VALUES ('account_status_changed', p_user_id, jsonb_build_object('status', p_status, 'sessions_ended', ended));
END
$$;

CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501'; END IF;
  UPDATE public.profiles SET status = 'deleted', updated_at = now() WHERE user_id = me;
  -- Every device, not only this one: a closed account is closed everywhere.
  PERFORM public.revoke_user_sessions(me);
END
$$;

/*
 * GoTrue's "Customize Access Token" hook: called before every token is
 * issued, at sign-in and at every refresh. An account that is not active
 * gets no token at all -- the proven way to stop it signing in, rather than
 * letting it in and locking every door afterwards. Switched on in the
 * Supabase dashboard (Authentication -> Hooks); until then the checks above
 * still cut the account off from all data.
 *
 * A missing profile is let through: the data checks treat it as inactive
 * anyway, and refusing here could lock out an account whose profile row
 * simply failed to be written.
 */
CREATE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
DECLARE
  account public.account_status;
BEGIN
  SELECT p.status INTO account FROM public.profiles p WHERE p.user_id = (event ->> 'user_id')::uuid;
  IF account IS NOT NULL AND account <> 'active' THEN
    RETURN jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'החשבון הזה אינו פעיל.'));
  END IF;
  RETURN event;
END
$$;
REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;
GRANT SELECT ON TABLE public.profiles TO supabase_auth_admin;
CREATE POLICY "auth reads account status" ON public.profiles
  FOR SELECT TO supabase_auth_admin USING (true);

-- ------------------------------------------------------------- invites

-- An invite is for one confirmed e-mail address. An account without a
-- confirmed one cannot accept it (an unconfirmed address could be anyone's).
CREATE OR REPLACE FUNCTION public.accept_household_invite(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  inv        public.household_invites%ROWTYPE;
  my_email   text;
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

  INSERT INTO public.household_members (household_id, user_id, role)
       VALUES (inv.household_id, auth.uid(), inv.role)
  ON CONFLICT (household_id, user_id) DO UPDATE SET role = EXCLUDED.role;

  UPDATE public.household_invites SET used_at = now(), used_by = auth.uid() WHERE token = p_token;
  INSERT INTO public.security_events (event, user_id, meta)
       VALUES ('household_invite_accepted', auth.uid(), jsonb_build_object('household', inv.household_id));
  RETURN jsonb_build_object('ok', true, 'household_id', inv.household_id);
END
$$;

-- ---------------------------------------------------- identity changes

-- A changed e-mail or phone is how an account gets taken over for good, so
-- each change is recorded. Never the values: only which one changed.
CREATE FUNCTION public.record_identity_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    INSERT INTO public.security_events (event, user_id, meta)
         VALUES ('email_changed', NEW.id, jsonb_build_object('had_one', OLD.email IS NOT NULL));
  END IF;
  IF NEW.phone IS DISTINCT FROM OLD.phone THEN
    INSERT INTO public.security_events (event, user_id, meta)
         VALUES ('phone_changed', NEW.id, jsonb_build_object('had_one', OLD.phone IS NOT NULL));
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.record_identity_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_identity_changed
  AFTER UPDATE OF email, phone ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.record_identity_change();

-- ------------------------------------------------------------- texts

-- The list-by-text allowance was refundable by the person it limits: the
-- refund was an RPC anyone signed in could call after every send. The refund
-- is now the server's alone, and only for a send it reserved moments ago.
DROP FUNCTION public.release_sms_send();

CREATE FUNCTION public.refund_sms_send(p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  refunded bigint;
BEGIN
  DELETE FROM public.sms_sends
   WHERE id = (SELECT id FROM public.sms_sends
                WHERE user_id = p_user_id AND sent_at > now() - interval '5 minutes'
                ORDER BY sent_at DESC, id DESC LIMIT 1)
  RETURNING id INTO refunded;
  RETURN refunded IS NOT NULL;
END
$$;
REVOKE ALL ON FUNCTION public.refund_sms_send(uuid) FROM PUBLIC, anon, authenticated;

-- Sign-in codes. The per-number limits stay (1 in 30 s, 5 an hour, 10 a day).
-- The per-IP limit is gone: the hook is called by Supabase's servers, so the
-- "client IP" it saw was Supabase's, and the limit would have been one shared
-- cap for everyone. In its place, a service-wide cap per channel per hour --
-- a circuit breaker on cost, since random valid-looking numbers each get their
-- own per-number budget.
CREATE OR REPLACE FUNCTION public.reserve_otp_send(
  p_identifier_hash text,
  p_ip_hash         text DEFAULT NULL,
  p_channel         text DEFAULT 'sms'
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_identifier_hash IS NULL OR length(p_identifier_hash) = 0 THEN RETURN false; END IF;
  -- Two requests for the same identifier at once must not both pass.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_identifier_hash, 0));

  IF (SELECT count(*) FROM public.otp_sends
        WHERE identifier_hash = p_identifier_hash AND created_at > now() - interval '30 seconds') >= 1
     OR (SELECT count(*) FROM public.otp_sends
        WHERE identifier_hash = p_identifier_hash AND created_at > now() - interval '1 hour') >= 5
     OR (SELECT count(*) FROM public.otp_sends
        WHERE identifier_hash = p_identifier_hash AND created_at > now() - interval '1 day') >= 10
     OR (SELECT count(*) FROM public.otp_sends
        WHERE channel = p_channel AND created_at > now() - interval '1 hour') >= public.otp_hourly_cap(p_channel)
  THEN
    RETURN false;
  END IF;

  INSERT INTO public.otp_sends (identifier_hash, ip_hash, channel)
       VALUES (p_identifier_hash, NULL, p_channel);
  DELETE FROM public.otp_sends WHERE created_at < now() - interval '2 days';
  RETURN true;
END
$$;

-- The service-wide cap. A function, so it can be raised without touching the
-- logic as the number of real customers grows.
CREATE FUNCTION public.otp_hourly_cap(p_channel text)
RETURNS int LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT CASE WHEN p_channel = 'sms' THEN 200 ELSE 1000 END $$;
REVOKE ALL ON FUNCTION public.otp_hourly_cap(text) FROM PUBLIC, anon, authenticated;

CREATE INDEX otp_sends_channel_recent ON public.otp_sends (channel, created_at DESC);
