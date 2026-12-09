import { z } from "zod";
import { json } from "@/server/deviceAuth";
import { BUDGETS, overBudget } from "@/server/requestBudget";
import { one } from "@/server/db";
import { requestOrigin, verifyOwnerSignature } from "@/server/firmware";

export const dynamic = "force-dynamic";

const MAX_MANIFEST_BYTES = 1024;
// A manifest is made and sent in one go by firmware/tools/device-card.sh.
const MAX_AGE_SECONDS = 600;

const manifestSchema = z
  .object({
    purpose: z.literal("scancart-device-card"),
    serial: z.string().min(6).max(64).regex(/^[A-Za-z0-9_-]+$/),
    code_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    host: z.string().max(200),
    issued_at: z.number().int().positive(),
    allow_rekey: z.boolean().optional(),
  })
  .strict();

/**
 * Issues the card that comes in a device's box (firmware/tools/device-card.sh).
 *
 * Like a firmware upload, the signature is the authorisation: only the holder
 * of the owner's signing key can make one. The manifest names the server it is
 * for, so one made for development cannot be replayed against production, and
 * it is fresh and newer than the card it replaces, so a captured one cannot
 * bring an old code back. Only the hash of the code ever reaches us.
 */
export async function POST(request: Request): Promise<Response> {
  const limited = await overBudget(request, BUDGETS.cards);
  if (limited) return limited;
  const signature = Buffer.from(request.headers.get("x-card-signature") ?? "", "base64");
  if (signature.length < 8 || signature.length > 80) return json({ error: "missing or malformed signature" }, 400);

  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.length === 0 || raw.length > MAX_MANIFEST_BYTES) return json({ error: "bad manifest size" }, 400);
  if (!verifyOwnerSignature(raw, signature)) return json({ error: "signature does not verify" }, 400);

  let parsed: z.infer<typeof manifestSchema>;
  try {
    parsed = manifestSchema.parse(JSON.parse(raw.toString("utf8")));
  } catch {
    return json({ error: "invalid manifest" }, 400);
  }

  if (parsed.host.toLowerCase() !== requestOrigin(request)) {
    return json({ error: `card was made for ${parsed.host}, not this server` }, 400);
  }
  if (Math.abs(Date.now() / 1000 - parsed.issued_at) > MAX_AGE_SECONDS) {
    return json({ error: "manifest is not fresh; make the card again" }, 400);
  }

  const row = await one<{ result: { ok: boolean; error?: string; replaced?: boolean } }>(
    `SELECT public.device_provision_card($1, $2, to_timestamp($3), $4) AS result`,
    [parsed.serial, parsed.code_sha256, parsed.issued_at, parsed.allow_rekey ?? false],
  );
  const result = row!.result;
  if (!result.ok) {
    return json({ error: result.error === "stale" ? "a newer card already exists" : "that code is already in use" }, 409);
  }
  return json({ ok: true, serial: parsed.serial, replaced: result.replaced ?? false }, 201);
}
