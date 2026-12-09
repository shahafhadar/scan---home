-- A request budget for the routes anyone can call without signing anything:
-- device registration, issuing a device card, uploading firmware. Each still
-- checks what it is sent (a new device can only create, a card or an image
-- must carry the owner's signature), but nothing stopped a flood -- rows of
-- made-up devices, or the server verifying signatures all day.
--
-- Per source address, hashed with a server-side pepper before it arrives:
-- no IP is stored in the clear. The table is the server's alone.

CREATE TABLE public.request_budget (
  bucket   text NOT NULL,
  key_hash text NOT NULL,
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX request_budget_recent ON public.request_budget (bucket, key_hash, at DESC);
CREATE INDEX request_budget_age ON public.request_budget (at);

ALTER TABLE public.request_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.request_budget FROM PUBLIC, anon, authenticated;

-- True, and counted, while this key is within `p_max` requests per window.
CREATE FUNCTION public.take_request_budget(p_bucket text, p_key_hash text, p_max int, p_window interval)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_key_hash IS NULL OR length(p_key_hash) = 0 THEN RETURN true; END IF;
  -- Two requests at once must not both squeeze under the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_bucket || ':' || p_key_hash, 0));
  IF (SELECT count(*) FROM public.request_budget
       WHERE bucket = p_bucket AND key_hash = p_key_hash AND at > now() - p_window) >= p_max THEN
    RETURN false;
  END IF;
  INSERT INTO public.request_budget (bucket, key_hash) VALUES (p_bucket, p_key_hash);
  -- Keep the table small: nothing older than a day is ever looked at.
  DELETE FROM public.request_budget WHERE at < now() - interval '1 day';
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.take_request_budget(text, text, int, interval) FROM PUBLIC, anon, authenticated;
