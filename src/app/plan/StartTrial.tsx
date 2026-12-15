"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

/** The trial from the plan page, for an owner who came to look rather than because a limit stopped them. */
export function StartTrial({ days }: { days: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setProblem(null);
    const { error } = await supabaseBrowser().rpc("start_plus_trial", { p_moment: null });
    setBusy(false);
    // Already on, or already used: the page knows better than this button does.
    if (!error || error.message === "already_plus" || error.message === "trial_used") return router.refresh();
    setProblem("לא הצלחנו להפעיל. נסו שוב בעוד רגע.");
  };

  return (
    <div className="flex flex-col gap-1.5">
      <button
        onClick={() => void start()}
        disabled={busy}
        className="rounded-xl bg-accent text-accent-foreground py-3 font-medium disabled:opacity-60"
      >
        {busy ? "מפעיל…" : `נסו Plus ל־${days} יום בחינם`}
      </button>
      <p className="text-xs text-muted">בלי כרטיס אשראי. אחרי הניסיון הבית חוזר לחינמי, ומה שיצרתם נשאר.</p>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
    </div>
  );
}
