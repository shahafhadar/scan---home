"use client";
import { useEffect, useState } from "react";
import { PlusButton } from "@/components/PlusButton";
import { PlusLink } from "@/components/PlusLink";
import { useUpgrade } from "@/components/UpgradeSheet";
import { smsEnabled } from "@/lib/features";
import { left } from "@/lib/plan";

/** `used` and `limit` are the household's texts this month; limit null is no limit. */
type Allowance = { used?: number; limit?: number | null };
type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | ({ kind: "sent"; to: string } & Allowance)
  | ({ kind: "error"; code: string } & Allowance);

/** What each answer from /api/list/sms means to the person, in everyday words. */
const problems: Record<string, string> = {
  no_phone: "כדי לקבל את הרשימה ב־SMS צריך להוסיף מספר נייד לחשבון.",
  limited: "כבר נשלחו כמה הודעות בשעה האחרונה. אפשר לנסות שוב עוד קצת.",
  plan_limit: "נוצלו כל השליחות של הבית לחודש הזה. הן מתחדשות בתחילת החודש הבא.",
  empty: "הרשימה ריקה, אין מה לשלוח.",
  signed_out: "צריך להיכנס מחדש כדי לשלוח.",
  not_set_up: "שליחה ב־SMS עוד לא פעילה.",
};
const fallback = "ההודעה לא נשלחה. נסו שוב בעוד רגע.";

/** Texts the open shopping list to the signed-in person's own phone, to take to the shop. */
/** Texts the list on screen (`listId`), or the household's main list. */
export function SendListButton({ listId }: { listId?: string }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const { offer } = useUpgrade();

  // The "sent" note goes away on its own.
  useEffect(() => {
    if (state.kind !== "sent") return;
    const timer = setTimeout(() => setState({ kind: "idle" }), 8000);
    return () => clearTimeout(timer);
  }, [state]);

  if (!smsEnabled) return null;

  const send = async () => {
    setState({ kind: "sending" });
    try {
      const response = await fetch("/api/list/sms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(listId ? { list_id: listId } : {}),
      });
      const body = (await response.json().catch(() => ({}))) as { to?: string; error?: string } & Allowance;
      const allowance = { used: body.used, limit: body.limit };
      setState(
        response.ok ? { kind: "sent", to: body.to ?? "", ...allowance } : { kind: "error", code: body.error ?? "", ...allowance },
      );
      // The month's texts are used up: offer Plus, and send once it is on.
      if (body.error === "plan_limit") void offer("sms", { onUpgraded: () => void send() });
    } catch {
      setState({ kind: "error", code: "" });
    }
  };

  return (
    <div className="mt-5 flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={send}
        disabled={state.kind === "sending"}
        className="inline-flex items-center gap-2 py-2.5 text-sm font-medium text-accent disabled:opacity-60"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.5-4.6A8 8 0 1 1 21 12Z" />
        </svg>
        {state.kind === "sending" ? "שולח…" : "שלחו לי את הרשימה ב־SMS"}
      </button>
      <div role="status" aria-live="polite" className="text-sm">
        {state.kind === "sent" && (
          <p className="text-accent">
            נשלח אל <span dir="ltr">{state.to}</span>
            {typeof state.used === "number" && typeof state.limit === "number" && (
              <span className="text-muted"> · נשארו {left(state.used, state.limit)} מתוך {state.limit} החודש</span>
            )}
            {typeof state.used === "number" && typeof state.limit === "number" && left(state.used, state.limit) === 0 && (
              <>
                {" "}
                · <PlusButton moment="sms">רוצים עוד? ←</PlusButton>
              </>
            )}
          </p>
        )}
        {state.kind === "error" && (
          <p className="text-danger">
            {problems[state.code] ?? fallback}{" "}
            {state.code === "no_phone" && (
              <a href="/account" className="text-accent font-medium">
                להוספת מספר ←
              </a>
            )}
            {state.code === "plan_limit" && <PlusLink />}
          </p>
        )}
      </div>
    </div>
  );
}
