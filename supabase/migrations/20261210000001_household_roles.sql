-- Households and roles, enforced by the database (docs/household-roles.md).
--
--  1. One household at a time. Accepting an invite left a person in two
--     households, and every screen and function picked one with LIMIT 1 and no
--     order -- an arbitrary one, so the list shown and the household a product
--     name or a device went to could be someone else's. The person now has a
--     current household (profiles.current_household_id), chosen in the app,
--     and everything reads my_current_household().
--  2. A viewer only views. Lists, items, product names and the household's
--     name were open to every member; writes now need owner or member.
--  3. Invite tokens are for owners. Every member could read the pending
--     tokens, and accepting one again overwrote the role -- a viewer could
--     promote themselves, and an owner could demote the last owner. Members
--     no longer see tokens, and accepting never changes an existing role.
--  4. A device or a product name can only point at a list of its own
--     household (target_list_id); before, it could point at anyone's.
--  5. Smaller: who added an item is recorded, not claimed; helper functions
--     are no longer callable without signing in; list rows cannot be moved
--     between households.

-- ------------------------------------------------------- current household

ALTER TABLE public.profiles
  ADD COLUMN current_household_id uuid REFERENCES public.households(id) ON DELETE SET NULL;

-- The household the person is working in: the one they chose while they are
-- still in it; otherwise one they own, oldest first; otherwise their oldest
-- membership. Always the same answer for the same data.
CREATE FUNCTION public.my_current_household()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.household_id
    FROM public.household_members m
    LEFT JOIN public.profiles p ON p.user_id = m.user_id
   WHERE m.user_id = auth.uid()
     AND public.is_active_user()
   ORDER BY (m.household_id = p.current_household_id) DESC NULLS LAST,
            (m.role = 'owner') DESC,
            m.joined_at,
            m.household_id
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.my_current_household() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_current_household() TO authenticated;

CREATE FUNCTION public.set_current_household(p_household_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_household_id IS NULL OR p_household_id NOT IN (SELECT public.my_household_ids()) THEN
    RAISE EXCEPTION 'not a member of that household' USING ERRCODE = '42501';
  END IF;
  UPDATE public.profiles SET current_household_id = p_household_id, updated_at = now() WHERE user_id = auth.uid();
END
$$;
REVOKE ALL ON FUNCTION public.set_current_household(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_current_household(uuid) TO authenticated;

-- Households where the person may change things (owner or member), and the
-- ones they own. Read once per statement, like my_household_ids().
CREATE FUNCTION public.my_writable_household_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.household_id FROM public.household_members m
   WHERE m.user_id = auth.uid() AND m.role IN ('owner', 'member') AND public.is_active_user()
$$;
REVOKE ALL ON FUNCTION public.my_writable_household_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_writable_household_ids() TO authenticated;

CREATE FUNCTION public.my_owned_household_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.household_id FROM public.household_members m
   WHERE m.user_id = auth.uid() AND m.role = 'owner' AND public.is_active_user()
$$;
REVOKE ALL ON FUNCTION public.my_owned_household_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_owned_household_ids() TO authenticated;

-- Devices are added to the current household, and only by its owner or a member.
CREATE OR REPLACE FUNCTION public.my_device_household()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT h FROM (SELECT public.my_current_household() AS h) c
   WHERE h IN (SELECT public.my_writable_household_ids())
$$;

-- Naming a product: in the current household, by its owner or a member.
CREATE OR REPLACE FUNCTION public.identify_product(p_barcode text, p_name text)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  household uuid := public.my_current_household();
  n         int;
BEGIN
  IF household IS NULL THEN
    RAISE EXCEPTION 'not signed in, or no household' USING ERRCODE = '42501';
  END IF;
  IF household NOT IN (SELECT public.my_writable_household_ids()) THEN
    RAISE EXCEPTION 'a viewer cannot name products' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(p_name)) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'invalid name' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.household_products (household_id, barcode, name)
       VALUES (household, btrim(p_barcode), btrim(p_name))
  ON CONFLICT (household_id, barcode) DO UPDATE SET name = excluded.name, updated_at = now();

  INSERT INTO public.products (barcode, name, source)
       VALUES (btrim(p_barcode), btrim(p_name), 'community')
  ON CONFLICT (barcode) DO NOTHING;

  UPDATE public.list_items
     SET name = btrim(p_name), identified = true
   WHERE household_id = household AND barcode = btrim(p_barcode) AND status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

-- --------------------------------------------------------- viewer is read-only

DROP POLICY "members use their lists" ON public.lists;
CREATE POLICY "members read their lists" ON public.lists
  FOR SELECT TO authenticated USING (household_id IN (SELECT public.my_household_ids()));
CREATE POLICY "owners and members change their lists" ON public.lists
  FOR ALL TO authenticated
  USING (household_id IN (SELECT public.my_writable_household_ids()))
  WITH CHECK (household_id IN (SELECT public.my_writable_household_ids()));

DROP POLICY "members use their items" ON public.list_items;
CREATE POLICY "members read their items" ON public.list_items
  FOR SELECT TO authenticated USING (household_id IN (SELECT public.my_household_ids()));
CREATE POLICY "owners and members change their items" ON public.list_items
  FOR ALL TO authenticated
  USING (household_id IN (SELECT public.my_writable_household_ids()))
  WITH CHECK (household_id IN (SELECT public.my_writable_household_ids()));

DROP POLICY "members use their product names" ON public.household_products;
CREATE POLICY "members read their product names" ON public.household_products
  FOR SELECT TO authenticated USING (household_id IN (SELECT public.my_household_ids()));
CREATE POLICY "owners and members change their product names" ON public.household_products
  FOR ALL TO authenticated
  USING (household_id IN (SELECT public.my_writable_household_ids()))
  WITH CHECK (household_id IN (SELECT public.my_writable_household_ids()));

DROP POLICY "members rename their household" ON public.households;
CREATE POLICY "owners and members rename their household" ON public.households
  FOR UPDATE TO authenticated
  USING (id IN (SELECT public.my_writable_household_ids()))
  WITH CHECK (id IN (SELECT public.my_writable_household_ids()));

-- A list belongs to its household for good: no moving rows between households.
REVOKE UPDATE ON public.lists FROM authenticated;
GRANT UPDATE (name, is_active, archived_at) ON public.lists TO authenticated;

-- Who added an item is recorded, not claimed: a person's insert is theirs.
CREATE FUNCTION public.list_items_set_author()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.added_by_user_id := auth.uid();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER list_items_author
  BEFORE INSERT ON public.list_items
  FOR EACH ROW EXECUTE FUNCTION public.list_items_set_author();

-- ------------------------------------------------------------------ invites

-- Tokens are credentials: only owners see the pending ones.
DROP POLICY "members read invites" ON public.household_invites;
CREATE POLICY "owners read invites" ON public.household_invites
  FOR SELECT TO authenticated USING (household_id IN (SELECT public.my_owned_household_ids()));

-- Accepting joins with the invite's role, and makes that household the
-- current one -- it is why the person joined. Someone already in the
-- household keeps their role: roles change only through set_member_role,
-- so an invite can neither promote a member nor demote the last owner.
CREATE OR REPLACE FUNCTION public.accept_household_invite(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  inv      public.household_invites%ROWTYPE;
  my_email text;
  joined   boolean;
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

-- Leaving a household that was the current one: the next pick takes over
-- (my_current_household() falls back), so nothing else to do here. But the
-- chosen id must not outlive the membership.
CREATE OR REPLACE FUNCTION public.leave_household(p_household_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.household_members WHERE household_id = p_household_id AND user_id = auth.uid() AND role = 'owner')
     AND public.owner_count(p_household_id) <= 1 THEN
    RAISE EXCEPTION 'the last owner cannot leave; transfer ownership or delete the household' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.household_members WHERE household_id = p_household_id AND user_id = auth.uid();
  UPDATE public.profiles SET current_household_id = NULL
   WHERE user_id = auth.uid() AND current_household_id = p_household_id;
END
$$;

-- ------------------------------------------------------ list targets stay home

-- A device, or a household's product name, may send scans only to a list of
-- its own household. Foreign keys ignore RLS, so without this a person could
-- point their own device at another household's list by its id.
CREATE FUNCTION public.target_list_in_household()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.target_list_id IS NOT NULL
     AND (NEW.household_id IS NULL
          OR NOT EXISTS (SELECT 1 FROM public.lists l
                          WHERE l.id = NEW.target_list_id AND l.household_id = NEW.household_id)) THEN
    RAISE EXCEPTION 'target list belongs to another household' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER devices_target_list_in_household
  BEFORE INSERT OR UPDATE OF target_list_id, household_id ON public.devices
  FOR EACH ROW EXECUTE FUNCTION public.target_list_in_household();
CREATE TRIGGER household_products_target_list_in_household
  BEFORE INSERT OR UPDATE OF target_list_id, household_id ON public.household_products
  FOR EACH ROW EXECUTE FUNCTION public.target_list_in_household();

-- ------------------------------------------------------ helpers, signed in only

REVOKE ALL ON FUNCTION public.owner_count(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_household_owner(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_role_in(uuid) FROM PUBLIC, anon;
