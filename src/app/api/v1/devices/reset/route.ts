import { authenticateDevice, json } from "@/server/deviceAuth";
import { one } from "@/server/db";

export const dynamic = "force-dynamic";

/**
 * A factory reset, reported by the device: signed with the key it keeps
 * through the reset, so nobody else can unpair it. The household and the held
 * scans are forgotten; the card in the box pairs it again.
 */
export async function POST(request: Request): Promise<Response> {
  const raw = await request.text();
  const auth = await authenticateDevice(request, raw);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  const row = await one<{ result: { pairing_code: string; status: string } }>(
    `SELECT public.device_reset($1) AS result`,
    [auth.device.id],
  );
  return json({ ok: true, ...row!.result });
}
