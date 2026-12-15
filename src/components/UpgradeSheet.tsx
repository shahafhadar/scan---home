"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { planBenefits, shortDate, type HouseholdPlan } from "@/lib/plan";
import { supabaseBrowser } from "@/lib/supabase/client";
import { askOwnerMessage, canOffer, MOMENTS, noteDismissed, noteShown, type Moment } from "@/lib/upgrade";

type Options = {
  /** Runs after Plus starts: the thing the person was blocked from doing. */
  onUpgraded?: () => void;
  /** The person asked to see it (a button, not a blocked action): no waiting between offers. */
  force?: boolean;
};

/**
 * Puts the offer of Plus in front of the household, when there is one to
 * make. Answers whether it did: false means "nothing to offer here" (it is
 * already on Plus, its trial is spent, a moment ago, or it was turned down).
 */
type Offer = (moment: Moment, options?: Options) => Promise<boolean>;

const UpgradeContext = createContext<{ offer: Offer }>({ offer: async () => false });

/** Without a provider (a screen under test, say) nothing is offered. */
export const useUpgrade = () => useContext(UpgradeContext);

type Open = { moment: Moment; plan: HouseholdPlan; onUpgraded?: () => void };

/**
 * Holds the one offer that can be open, and the line that says Plus started.
 * The plan is read when an offer is about to be made, not on every page: a
 * household that never hits a limit never pays for any of this.
 */
export function UpgradeProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const showing = useRef(false);

  const offer = useCallback<Offer>(async (moment, options = {}) => {
    if (showing.current) return true;
    showing.current = true;
    try {
      const supabase = supabaseBrowser();
      const { data } = await supabase.rpc("my_plan");
      const plan = data as HouseholdPlan | null;
      // Plus has nothing to be offered; and with the trial spent there is nothing to offer yet.
      if (!plan || plan.tier !== "free" || !plan.trial?.available) {
        showing.current = false;
        return false;
      }
      if (!options.force && !canOffer(plan.household_id, moment)) {
        showing.current = false;
        return false;
      }
      noteShown(plan.household_id);
      void supabase.rpc("log_upgrade_prompt", { p_moment: moment, p_action: "shown" });
      setOpen({ moment, plan, onUpgraded: options.onUpgraded });
      return true;
    } catch {
      showing.current = false;
      return false;
    }
  }, []);

  // The line that says Plus started goes away on its own.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 7000);
    return () => clearTimeout(timer);
  }, [notice]);

  const close = (turnedDown: boolean) => {
    if (open && turnedDown) {
      noteDismissed(open.plan.household_id, open.moment);
      void supabaseBrowser().rpc("log_upgrade_prompt", { p_moment: open.moment, p_action: "dismissed" });
    }
    showing.current = false;
    setOpen(null);
  };

  /** Plus is on: close, say so, and do what the person was trying to do. */
  const started = (endsAt: string | null) => {
    const after = open?.onUpgraded;
    showing.current = false;
    setOpen(null);
    setNotice(endsAt ? `Plus פעיל עד ${shortDate(endsAt)}. כל מי שבבית נהנה ממנו.` : "Plus פעיל. כל מי שבבית נהנה ממנו.");
    after?.();
  };

  return (
    <UpgradeContext.Provider value={{ offer }}>
      {children}
      {open && <UpgradeSheet open={open} onClose={close} onStarted={started} />}
      <div role="status" aria-live="polite" className="pointer-events-none">
        {notice && (
          <p
            className="notice-pop fixed inset-x-4 z-40 mx-auto flex max-w-md items-center justify-center gap-2 rounded-2xl bg-foreground text-background px-4 py-3 text-sm font-medium shadow-lg"
            style={{ bottom: "calc(var(--tabbar-h) + env(safe-area-inset-bottom) + 1rem)" }}
          >
            <Tick />
            {notice}
          </p>
        )}
      </div>
    </UpgradeContext.Provider>
  );
}

/** The green tick that goes next to everything Plus gives. It draws itself in, unless motion is turned down. */
function Tick({ size = 22, index = 0 }: { size?: number; index?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className="perk-tick shrink-0"
      style={{ "--i": index } as React.CSSProperties}
    >
      <circle cx="12" cy="12" r="11" fill="var(--tick)" />
      <path
        d="M7 12.6l3.3 3.3L17 9"
        fill="none"
        stroke="#fff"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        className="perk-tick-path"
      />
    </svg>
  );
}

function Sparkle({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className={className} fill="currentColor">
      <path d="M12 1.5l2.6 7.1 7.1 2.6-7.1 2.6L12 20.9l-2.6-7.1L2.3 11.2l7.1-2.6z" />
    </svg>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

/** What starting the trial can answer, in everyday words. */
const trialProblem = (message: string | undefined): string => {
  if (message === "trial_used") return "הניסיון של הבית כבר נוצל.";
  if (message?.includes("only an owner")) return "רק בעל הבית יכול להפעיל את Plus.";
  return "לא הצלחנו להפעיל. נסו שוב בעוד רגע.";
};

function UpgradeSheet({
  open,
  onClose,
  onStarted,
}: {
  open: Open;
  onClose: (turnedDown: boolean) => void;
  onStarted: (endsAt: string | null) => void;
}) {
  const { moment, plan } = open;
  const words = MOMENTS[moment];
  const panel = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [spent, setSpent] = useState(false);
  const [copied, setCopied] = useState<"copied" | "manual" | null>(null);
  const message = askOwnerMessage(moment, plan, typeof window === "undefined" ? "" : window.location.origin);

  // Focus goes in, and comes back to where it was; the page behind stays put.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.querySelector<HTMLElement>("[data-primary]")?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      before?.focus?.();
    };
  }, []);

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose(true);
      return;
    }
    if (event.key !== "Tab" || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const start = async () => {
    setBusy(true);
    setProblem(null);
    const { data, error } = await supabaseBrowser().rpc("start_plus_trial", { p_moment: moment });
    setBusy(false);
    // Someone else in the house got there first: it is on, which is what was wanted.
    if (error?.message === "already_plus") return onStarted(null);
    if (error) {
      if (error.message === "trial_used") setSpent(true);
      return setProblem(trialProblem(error.message));
    }
    onStarted((data as { ends_at?: string } | null)?.ends_at ?? null);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied("copied");
    } catch {
      // No clipboard here: show the words, to copy by hand.
      setCopied("manual");
    }
  };

  // Everything Plus gives, each with its tick: what the person just asked for
  // first, and marked, so the offer answers the question they have.
  const all = planBenefits(plan.plus);
  const asked = all.find((b) => b.key === words.key);
  const perks: { key: string; text: string; asked?: boolean }[] = [
    ...(asked ? [{ ...asked, asked: true }] : []),
    ...all.filter((b) => b.key !== words.key),
    { key: "household", text: "כל מי שבבית נהנה, ולא רק מי שהפעיל" },
  ];

  return (
    <div
      className="sheet-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onMouseDown={(event) => event.target === event.currentTarget && onClose(true)}
      onKeyDown={keys}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="upgrade-title"
        className="sheet-panel w-full max-w-md rounded-3xl bg-surface border shadow-2xl p-5 flex flex-col gap-3.5 max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain"
      >
        <div className="flex flex-col gap-2">
          <span className="plus-badge inline-flex items-center gap-1.5 self-start rounded-full bg-accent-soft text-accent px-3 py-1 text-sm font-bold">
            <Sparkle className="plus-badge-star" />
            Plus
          </span>
          <h2 id="upgrade-title" className="text-2xl font-bold leading-tight">
            {words.title(plan)}
          </h2>
          <p className="text-muted">{words.pitch}</p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-muted">מה מקבלים ב־Plus</p>
          <ul className="flex flex-col gap-1">
            {perks.map((perk, i) => (
              <li
                key={perk.key}
                className={`perk flex items-center gap-3 rounded-xl px-3 py-1.5 ${perk.asked ? "bg-accent-soft font-semibold" : ""}`}
                style={{ "--i": i } as React.CSSProperties}
              >
                <Tick index={i} />
                <span className="flex-1">{perk.text}</span>
                {perk.asked && <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-xs text-accent">מה שחיפשתם</span>}
              </li>
            ))}
          </ul>
        </div>

        {plan.can_upgrade ? (
          <>
            {!spent && (
              <button
                data-primary
                onClick={() => void start()}
                disabled={busy}
                className="cta relative overflow-hidden rounded-2xl bg-accent text-accent-foreground py-3.5 text-lg font-bold shadow-lg transition-transform active:scale-[0.98] disabled:opacity-60"
              >
                <span className="cta-shine" aria-hidden="true" />
                <span className="relative inline-flex items-center justify-center gap-2">
                  {!busy && <Sparkle />}
                  {busy ? "מפעיל…" : `נסו Plus ל־${plan.trial.days} יום בחינם`}
                </span>
              </button>
            )}
            <ul className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm">
              {["בלי כרטיס אשראי", "נגמר לבד, בלי חיוב"].map((text, i) => (
                <li key={text} className="perk flex items-center gap-1.5" style={{ "--i": perks.length + i } as React.CSSProperties}>
                  <Tick size={16} index={perks.length + i} />
                  {text}
                </li>
              ))}
            </ul>
            <p className="text-center text-xs text-muted">
              אחרי הניסיון הבית חוזר לחינמי, ומה שיצרתם נשאר: רק הוספה חדשה מעבר למכסה נעצרת.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm">רק בעל הבית יכול להפעיל את Plus. אפשר לשלוח לו את ההודעה הזו:</p>
            {copied === "manual" && (
              <textarea readOnly dir="rtl" rows={3} value={message} onFocus={(e) => e.currentTarget.select()} className="border rounded-lg px-2 py-1.5 text-sm bg-background" />
            )}
            <button
              data-primary
              onClick={() => void copy()}
              className="rounded-2xl bg-accent text-accent-foreground py-3.5 text-lg font-bold shadow-lg transition-transform active:scale-[0.98]"
            >
              {copied === "copied" ? "ההודעה הועתקה ✓" : "העתקת הודעה לבעל הבית"}
            </button>
          </>
        )}

        {problem && (
          <p role="alert" className="text-danger text-sm text-center">
            {problem}
          </p>
        )}
        <button onClick={() => onClose(true)} className="rounded-xl py-1 text-sm text-muted">
          {spent ? "סגירה" : "לא עכשיו"}
        </button>
      </div>
    </div>
  );
}
