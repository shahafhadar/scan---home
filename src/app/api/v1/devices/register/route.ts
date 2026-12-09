import { z } from "zod";
import { json } from "@/server/deviceAuth";
import { BUDGETS, overBudget } from "@/server/requestBudget";
import { one } from "@/server/db";

export const dynamic = "force-dynamic";

const registration = z.object({
  serial: z.string().min(6).max(64).regex(/^[A-Za-z0-9_-]+$/),
  secret_hash: z.string().length(64).regex(/^[0-9a-f]+$/),
  firmware_version: z.string().max(32).optional(),
  // The device invents its own code so it can show it on its setup page
  // before it has ever reached us. Used only as the fallback way to pair.
  pairing_code: z.string().length(6).regex(/^[A-Z2-9]+$/).optional(),
  // Older firmware may send this; it is no longer honoured (a token accepted
  // on an unsigned call can be guessed from anywhere).
  claim_token: z.string().max(12).optional(),
});

/**
 * The one unsigned call: the server holds no key for this device yet. It can
 * create a device, never change one -- a serial that is already known keeps
 * its key, and a different one is refused (409) unless the owner opened a
 * window for it. An unclaimed device can do nothing until someone pairs it
 * with the card from its box.
 */
export async function POST(request: Request): Promise<Response> {
  const limited = await overBudget(request, BUDGETS.register);
  if (limited) return limited;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid registration" }, 400);
  }
  const parsed = registration.safeParse(body);
  if (!parsed.success) return json({ error: "invalid registration" }, 400);

  const { serial, secret_hash, firmware_version, pairing_code } = parsed.data;
  const row = await one<{
    result: { pairing_code: string; status: string; claimed: boolean; created: boolean } | { error: "identity_conflict" };
  }>(`SELECT public.device_register($1, $2, $3, $4) AS result`, [
    serial,
    secret_hash,
    firmware_version ?? null,
    pairing_code ?? null,
  ]);
  const result = row!.result;
  if ("error" in result) {
    return json({ error: "this serial is registered with a different key; release the device in the app first" }, 409);
  }
  const { created, ...reply } = result;
  return json(reply, created ? 201 : 200);
}
