import { z } from "zod";
import { one } from "./db";
import type { Device } from "./deviceAuth";
import { lookupOnline } from "./openFoodFacts";

export const scanSchema = z.object({
  // z.guid, not z.uuid: the firmware formats 16 random bytes as a UUID without
  // setting the RFC version bits, and that is fine -- it only has to be unique.
  scan_id: z.guid(),
  barcode: z.string().min(1).max(64).regex(/^[\x20-\x7E]+$/),
  symbology: z.string().max(20).optional(),
  ts: z.number().int().positive().optional(),
  queued: z.boolean().optional(),
  quantity: z.number().positive().max(99).optional(),
});

export type ScanInput = z.infer<typeof scanSchema>;

// A queue flush can carry a hundred scans, and each new barcode may be looked
// up online for up to four seconds. Done one after another that ran far past
// the function's time limit, so the device got no answer and sent the whole
// batch again. A batch's lookups get this much of the request in total; after
// that, items are listed by barcode and can be named later.
export const BATCH_LOOKUP_BUDGET_MS = 8_000;

export type ScanOutcome = {
  scan_id: string;
  status: "added" | "bumped" | "duplicate" | "held";
  name?: string;
  identified?: boolean;
  quantity?: number;
  list_id?: string;
  item_id?: string;
};

// A device clock that has not synced reports 1970. Keep the order of the
// device's own timestamps when they are plausible, otherwise use ours.
const scannedAt = (ts?: number): Date => {
  if (!ts) return new Date();
  const at = new Date(ts * 1000);
  const plausible = at.getUTCFullYear() >= 2024 && at.getTime() <= Date.now() + 5 * 60_000;
  return plausible ? at : new Date();
};

/**
 * Records one scan. Safe to call twice with the same scan_id: the database
 * function inserts the scan row first, in the same transaction as the list
 * change, so even a resend racing the original is caught.
 *
 * `lookup: false` skips asking Open Food Facts -- for a batch that has used
 * up its time for lookups; the item is listed by barcode and can be named.
 */
export const ingestScan = async (
  device: Device,
  input: ScanInput,
  opts: { lookup?: boolean } = {},
): Promise<ScanOutcome> => {
  const externalName =
    device.household_id && opts.lookup !== false ? await lookupOnline(input.barcode, device.household_id) : null;
  const row = await one<{ outcome: ScanOutcome }>(
    `SELECT public.device_ingest_scan($1, $2, $3, $4, $5, $6, $7, $8) AS outcome`,
    [
      device.id,
      input.scan_id,
      input.barcode,
      input.symbology ?? null,
      scannedAt(input.ts),
      input.queued ?? false,
      input.quantity ?? 1,
      externalName,
    ],
  );
  return row!.outcome;
};
