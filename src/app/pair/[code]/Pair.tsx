"use client";
import Link from "next/link";
import { useState } from "react";
import { claimByCard, type PairResult } from "@/app/devices/PairPanel";
import { PlusLink } from "@/components/PlusLink";
import { TickMark } from "@/components/TickMark";
import { useUpgrade } from "@/components/UpgradeSheet";

/**
 * Asks before adding, rather than adding on arrival: opening a link should
 * never be enough to put someone else's device into this household.
 */
export function Pair({ code }: { code: string }) {
  const [result, setResult] = useState<PairResult | null>(null);
  const [busy, setBusy] = useState(false);
  const { offer } = useUpgrade();

  const add = async () => {
    setBusy(true);
    const reply = await claimByCard(code);
    setResult(reply);
    setBusy(false);
    // No room for another scanner: offer Plus, and add this one once it is on.
    if (!reply.ok && reply.reason === "plan_limit") void offer("device", { onUpgraded: () => void add() });
  };

  if (result?.ok)
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <TickMark />
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight mt-2">הסורק נוסף ✓</h1>
        <p className="text-muted">
          {result.already
            ? "הסורק כבר היה משויך לבית שלכם."
            : result.replayed_scans
              ? `${result.replayed_scans} סריקות שחיכו נכנסו לרשימה.`
              : "מה שתסרקו מעכשיו יגיע לרשימה."}
        </p>
        <Link href="/" className="rounded-xl bg-accent text-accent-foreground py-3 px-6 font-medium">
          לרשימה
        </Link>
        <Link href="/devices" className="text-sm text-muted underline">
          למכשירים
        </Link>
      </div>
    );

  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">הוספת סורק</h1>
      <p className="text-muted">להוסיף לבית שלכם את הסורק עם הקוד</p>
      <p dir="ltr" className="font-mono text-xl tracking-wider rounded-lg border px-4 py-2">
        {code}
      </p>
      <button
        onClick={() => void add()}
        disabled={busy}
        className="w-full rounded-xl bg-accent text-accent-foreground py-3 font-medium disabled:opacity-60"
      >
        {busy ? "מוסיף…" : "הוספה לבית שלי"}
      </button>
      {result && !result.ok && (
        <p role="alert" className="text-danger text-sm">
          {result.error ?? "ההוספה נכשלה. נסו שוב."} {result.reason === "plan_limit" && <PlusLink />}
        </p>
      )}
      <Link href="/devices" className="text-sm text-muted underline">
        ביטול
      </Link>
    </div>
  );
}
