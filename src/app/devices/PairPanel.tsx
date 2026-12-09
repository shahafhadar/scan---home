"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export type PairResult = { ok: boolean; error?: string; device_id?: string; replayed_scans?: number; already?: boolean };

/** The person adds a device by the code on the card from its box. */
export const claimByCard = async (code: string): Promise<PairResult> => {
  const { data, error } = await supabaseBrowser().rpc("claim_device_by_card", { p_code: code });
  if (error || !data) return { ok: false, error: "ההוספה נכשלה. נסו שוב." };
  return data as PairResult;
};

/**
 * Adding a device: scan the QR on the card from the box with the phone's
 * camera (it opens /pair/<code> and pairs from there), or type the code
 * printed under it. Holding the card is what proves the device is yours.
 */
export function PairPanel({ onPaired }: { onPaired?: (result: PairResult) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || code.trim() === "") return;
    setBusy(true);
    setProblem(null);
    const result = await claimByCard(code);
    setBusy(false);
    if (!result.ok) {
      setProblem(result.error ?? "ההוספה נכשלה. נסו שוב.");
      return;
    }
    setCode("");
    onPaired?.(result);
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        סרקו במצלמת הטלפון את ה־QR שעל הכרטיס שבקופסה של הסורק. אפשר גם להקליד את הקוד שמודפס מתחתיו:
      </p>
      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="card-code" className="sr-only">
          הקוד מהכרטיס
        </label>
        <input
          id="card-code"
          dir="ltr"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="ABCD-EFGH-JKLM"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          className="flex-1 min-w-0 border rounded-lg px-3 py-2 bg-background font-mono text-base"
        />
        <button
          disabled={busy}
          className="rounded-lg bg-accent text-accent-foreground px-4 font-medium disabled:opacity-60"
        >
          {busy ? "מוסיף…" : "הוספה"}
        </button>
      </form>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
    </div>
  );
}
