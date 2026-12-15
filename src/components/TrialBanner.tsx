"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { dayOf, daysSince } from "@/lib/history";
import type { HouseholdPlan } from "@/lib/plan";
import { supabaseBrowser } from "@/lib/supabase/client";

/** How many days before it ends the trial says so. */
const WARN_DAYS = 3;

/**
 * "The trial ends tomorrow", for the last few days of it, and nothing before
 * that: a trial that is just running needs no reminder. It says what happens
 * (the household goes back to free, and what was made stays) so that the end
 * is not a surprise.
 */
export function TrialBanner() {
  const [plan, setPlan] = useState<HouseholdPlan | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { data } = await supabaseBrowser().rpc("my_plan");
        if (live) setPlan((data as HouseholdPlan | null) ?? null);
      } catch {
        // No banner is better than a broken page.
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  if (!plan?.trial?.active || !plan.ends_at) return null;
  // Whole Israel days from today to the day it ends.
  const left = Math.max(0, -daysSince(dayOf(plan.ends_at)));
  if (left > WARN_DAYS) return null;

  return (
    <Link href="/plan" className="mb-4 block rounded-xl border bg-accent-soft text-accent px-4 py-3 text-sm">
      הניסיון של Plus נגמר {left === 0 ? "היום" : left === 1 ? "מחר" : `בעוד ${left} ימים`}. אחרי זה הבית חוזר לחינמי, ומה שיצרתם נשאר.
    </Link>
  );
}
