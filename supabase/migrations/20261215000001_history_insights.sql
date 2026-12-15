-- History and insights (docs/plans.md).
--
-- What the household scanned, newest first, and -- on Plus -- what it buys
-- most, how often, and what is probably running out. Both read through the
-- household's list items (list_items.household_id never changes) rather
-- than through the scanner, which may have moved to another household since.
--
-- The plan's history_days sets how far back household_history goes: 30 days
-- on free, all of it on Plus. It limits the history screen, not the data:
-- nothing is deleted, upgrading shows everything again, and "download my
-- data" still exports every scan, as it must.

CREATE INDEX scans_list_item ON public.scans (list_item_id);

-- Reading a household's history: any member of it, viewers too. One message
-- for "not yours" and "no such household".
CREATE FUNCTION public.assert_household_member(p_household_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
BEGIN
  IF p_household_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.my_household_ids() AS m(id) WHERE m.id = p_household_id) THEN
    RAISE EXCEPTION 'only a member of the household can read its history' USING ERRCODE = '42501';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.assert_household_member(uuid) FROM PUBLIC, anon, authenticated;

-- One page of scans, newest first. The next page starts before the last row
-- of this one: pass its scanned_at and scan_id. `since` is where the plan's
-- window starts (null: no window), and `more` whether there is another page.
CREATE FUNCTION public.household_history(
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

  RETURN jsonb_build_object(
    'since', since,
    'more', jsonb_array_length(page) > n,
    'scans', CASE WHEN jsonb_array_length(page) > n THEN page - n ELSE page END);
END
$$;

-- Plus only; a free household is told it is not available, and gets nothing
-- else. A product counts once a day however many times it was scanned that
-- day (Israel time), so scanning three cartons of milk is one purchase. A
-- scan whose item was removed from the list (scanned by mistake, say) is not
-- a purchase; the history still shows it.
--
--  top          the products bought on the most days
--  running_out  bought on 3 days or more, due by tomorrow at the usual pace,
--               not overdue by more than one round, and not on a list now
--  months       scans per month, the last 12 months
CREATE FUNCTION public.household_insights(p_household_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  result jsonb;
BEGIN
  PERFORM public.assert_household_member(p_household_id);
  IF public.household_tier(p_household_id) <> 'plus' THEN
    RETURN jsonb_build_object('available', false);
  END IF;

  WITH s AS (
    SELECT s.barcode, s.scanned_at, (s.scanned_at AT TIME ZONE 'Asia/Jerusalem')::date AS day, li.name
      FROM public.scans s
      JOIN public.list_items li ON li.id = s.list_item_id
     WHERE li.household_id = p_household_id AND li.status <> 'removed'
  ), per AS (
    SELECT barcode,
           (array_agg(name ORDER BY scanned_at DESC))[1] AS name,
           count(DISTINCT day)::int AS days,
           max(day) AS last_day,
           CASE WHEN count(DISTINCT day) >= 3
                THEN round((max(day) - min(day))::numeric / (count(DISTINCT day) - 1), 1)
           END AS every_days
      FROM s
     GROUP BY barcode
  ), due AS (
    SELECT p.*, p.last_day + ceil(p.every_days)::int AS due_day
      FROM per p
     WHERE p.every_days IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.list_items li
                         JOIN public.lists l ON l.id = li.list_id AND l.archived_at IS NULL
                        WHERE li.household_id = p_household_id AND li.barcode = p.barcode AND li.status = 'pending')
  ), months AS (
    SELECT to_char(day, 'YYYY-MM') AS month, count(*)::int AS scans
      FROM s
     WHERE day >= (date_trunc('month', today) - interval '11 months')::date
     GROUP BY 1
  )
  SELECT jsonb_build_object(
    'available', true,
    'scans', (SELECT count(*) FROM s),
    'products', (SELECT count(*) FROM per),
    'top', coalesce((SELECT jsonb_agg(t ORDER BY t.days DESC, t.last_day DESC)
                       FROM (SELECT name, barcode, days, every_days, last_day FROM per
                              ORDER BY days DESC, last_day DESC LIMIT 10) t), '[]'::jsonb),
    'running_out', coalesce((SELECT jsonb_agg(t ORDER BY t.due_day)
                               FROM (SELECT name, barcode, every_days, last_day, due_day FROM due
                                      WHERE due_day <= today + 1
                                        AND due_day + ceil(every_days)::int >= today
                                      ORDER BY due_day LIMIT 5) t), '[]'::jsonb),
    'months', coalesce((SELECT jsonb_agg(m ORDER BY m.month) FROM months m), '[]'::jsonb))
    INTO result;
  RETURN result;
END
$$;

REVOKE ALL ON FUNCTION public.household_history(uuid, timestamptz, uuid, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.household_insights(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.household_history(uuid, timestamptz, uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.household_insights(uuid) TO authenticated;
