import { formatPhone, toE164 } from "@/lib/phone";
import { supabaseServer } from "@/lib/supabase/server";
import { formatListSms, type ListLine } from "@/server/listMessage";
import { query } from "@/server/db";
import { SmsError, sendSms, smsConfigured } from "@/server/sms019";

/**
 * "Send me the list": texts the signed-in person's open shopping list to their
 * own verified phone number. The number is never taken from the request, only
 * from their account, so this cannot be used to text anyone else. Every text
 * costs, so the household has a monthly allowance by its plan, and each person
 * a few an hour (reserve_list_sms, docs/plans.md).
 */
export const dynamic = "force-dynamic";

/** What reserve_list_sms answers. `limit` is null when the plan has none. */
type Allowance = { ok: boolean; reason?: "too_often" | "plan_limit" | "no_household"; used?: number; limit?: number | null };

// `code` is what the screen switches on; the wording lives there.
const refuse = (status: number, code: string) => Response.json({ error: code }, { status });

export async function POST(request: Request) {
  const supabase = await supabaseServer();
  if (!supabase || !smsConfigured()) return refuse(503, "not_set_up");

  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return refuse(401, "signed_out");

  // A number the person has not confirmed by code is not theirs to text.
  const to = user.phone_confirmed_at ? toE164(user.phone ?? "") : null;
  if (!to) return refuse(409, "no_phone");

  // The list the person is looking at, of the household they are working in;
  // without one, that household's main list. A list id from anywhere else
  // finds nothing: the query is the person's own, under RLS, and names the
  // household.
  const wanted = await request
    .json()
    .then((body: { list_id?: unknown }) => (typeof body?.list_id === "string" ? body.list_id : null))
    .catch(() => null);
  const { data: household } = await supabase.rpc("my_current_household");
  if (!household) return refuse(404, "no_list");
  const open = supabase.from("lists").select("id, name, is_active").eq("household_id", household).is("archived_at", null);
  const { data: lists } = await (wanted ? open.eq("id", wanted) : open.eq("is_active", true)).limit(1);
  const list = lists?.[0] as { id: string; name: string; is_active: boolean } | undefined;
  if (!list) return refuse(404, "no_list");
  const listId = list.id;

  const { data: rows, error } = await supabase
    .from("list_items")
    .select("name, quantity, unit, identified, barcode")
    .eq("list_id", listId)
    .eq("status", "pending")
    .order("updated_at", { ascending: false });
  if (error) return refuse(500, "read_failed");

  const text = formatListSms((rows ?? []) as ListLine[], list.is_active ? undefined : list.name);
  if (!text) return refuse(400, "empty");

  const { data: allowance, error: limitError } = await supabase.rpc("reserve_list_sms");
  if (limitError || !allowance) return refuse(500, "read_failed");
  const { ok, reason, used, limit } = allowance as Allowance;
  if (!ok && reason === "plan_limit") return Response.json({ error: "plan_limit", used, limit }, { status: 429 });
  if (!ok && reason === "no_household") return refuse(404, "no_list");
  if (!ok) return refuse(429, "limited");

  try {
    await sendSms(to, text);
  } catch (failure) {
    // The send never happened, so give the allowance back -- a provider
    // failure should not cost the person one of their few texts. Done here,
    // with the server's connection: a refund the person could call themselves
    // would be no limit at all.
    await query(`SELECT public.refund_sms_send($1)`, [user.id]).catch(() => undefined);
    // The message names 019's status, never the number or the list.
    console.error("list-sms:", failure instanceof SmsError ? failure.message : "unexpected failure");
    return refuse(502, "send_failed");
  }
  return Response.json({ ok: true, to: formatPhone(to), used, limit });
}
