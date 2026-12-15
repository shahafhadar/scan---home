"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PlusButton } from "@/components/PlusButton";
import {
  agoLabel,
  byDay,
  dayLabel,
  everyLabel,
  monthLabel,
  timeOf,
  type HistoryPage,
  type HistoryScan,
  type Insights,
} from "@/lib/history";
import { count } from "@/lib/plan";
import { supabaseBrowser } from "@/lib/supabase/client";

const DAY_MS = 86_400_000;

/**
 * What the household scanned, newest first, and -- on Plus -- what it buys
 * most and what is probably running out. How far back it goes is the
 * database's call (the plan's history_days); this only shows it.
 */
export function HistoryView({
  householdId,
  first,
  insights,
}: {
  householdId: string;
  /** The first page; null if it could not be read. */
  first: HistoryPage | null;
  insights: Insights | null;
}) {
  const supabase = supabaseBrowser();
  const router = useRouter();
  const [scans, setScans] = useState<HistoryScan[]>(first?.scans ?? []);
  const [more, setMore] = useState(first?.more ?? false);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const since = first?.since ?? null;
  const windowDays = since ? Math.round((Date.now() - Date.parse(since)) / DAY_MS) : null;

  const groups = useMemo(() => byDay(scans), [scans]);
  // The list's name is worth a word only when there is more than one.
  const manyLists = useMemo(() => new Set(scans.map((s) => s.list_name)).size > 1, [scans]);

  const loadMore = async () => {
    const last = scans.at(-1);
    if (!last || loading) return;
    setLoading(true);
    setProblem(null);
    const { data, error } = await supabase.rpc("household_history", {
      p_household_id: householdId,
      p_before: last.scanned_at,
      p_before_id: last.scan_id,
    });
    setLoading(false);
    if (error || !data) {
      setProblem("הטעינה נכשלה. נסו שוב.");
      return;
    }
    const page = data as HistoryPage;
    setScans((current) => [...current, ...page.scans]);
    setMore(page.more);
  };

  return (
    <section className="flex flex-col gap-5 md:max-w-lg pb-6">
      <h1 className="text-xl font-bold">היסטוריה ותובנות</h1>

      <InsightsPanel insights={insights} onUpgraded={() => router.refresh()} />

      <div className="flex flex-col gap-3">
        <h2 className="font-bold">מה נסרק</h2>
        {first === null && <p className="text-danger text-sm">טעינת ההיסטוריה נכשלה.</p>}
        {first !== null && scans.length === 0 && (
          <p className="text-muted text-sm">{windowDays ? `לא נסרק כלום ב־${windowDays} הימים האחרונים.` : "עוד לא נסרק כלום."}</p>
        )}
        {groups.map((group) => (
          <div key={group.day} className="flex flex-col gap-1.5">
            <h3 className="text-sm text-muted">{dayLabel(group.day)}</h3>
            <ul className="rounded-2xl bg-surface border shadow-sm divide-y overflow-hidden">
              {group.scans.map((scan) => (
                <li key={scan.scan_id} className="flex items-center gap-3 px-3 py-2 min-h-12">
                  <div className="flex-1 min-w-0">
                    <div className={`truncate ${scan.identified ? "" : "text-muted"}`}>
                      {scan.name}
                      {scan.quantity !== 1 && <span className="text-muted"> ×{scan.quantity}</span>}
                    </div>
                    {(manyLists || scan.device_name) && (
                      <div className="text-xs text-muted truncate">
                        {[manyLists ? scan.list_name : null, scan.device_name].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                  <span dir="ltr" className="text-xs text-muted tabular-nums">
                    {timeOf(scan.scanned_at)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {more && (
          <button onClick={() => void loadMore()} disabled={loading} className="rounded-xl border py-2.5 font-medium disabled:opacity-60">
            {loading ? "טוען…" : "עוד"}
          </button>
        )}
        {problem && (
          <p role="alert" className="text-danger text-sm">
            {problem}
          </p>
        )}
        {windowDays !== null && (
          <div className="rounded-2xl bg-surface border p-4 shadow-sm flex flex-col gap-1.5 text-sm">
            <p>
              {first?.older ? `יש עוד ${count(first.older, "סריקה אחת ישנה יותר", "סריקות ישנות יותר")}. ` : ""}
              כאן רואים {windowDays} יום אחורה.
            </p>
            <PlusButton moment="history" onUpgraded={() => router.refresh()}>
              ב־Plus רואים את כל ההיסטוריה ←
            </PlusButton>
          </div>
        )}
      </div>
    </section>
  );
}

function InsightsPanel({ insights, onUpgraded }: { insights: Insights | null; onUpgraded: () => void }) {
  if (!insights) return null;

  if (!insights.available) {
    return (
      <div className="rounded-2xl bg-surface border p-4 shadow-sm flex flex-col gap-1.5 text-sm">
        <h2 className="font-bold text-base">תובנות</h2>
        <p className="text-muted">ב־Plus: מה נקנה הכי הרבה, כל כמה זמן, ומה כנראה עומד להיגמר.</p>
        <PlusButton moment="history" onUpgraded={onUpgraded} />
      </div>
    );
  }

  if (insights.scans === 0) {
    return <p className="text-muted text-sm">התובנות יופיעו אחרי כמה סריקות.</p>;
  }

  const busiest = Math.max(1, ...insights.months.map((m) => m.scans));

  return (
    <div className="flex flex-col gap-4">
      {insights.running_out.length > 0 && (
        <Card title="כנראה נגמר בקרוב">
          {insights.running_out.map((item) => (
            <li key={item.barcode} className="flex flex-col py-2">
              <span className="font-medium truncate">{item.name}</span>
              <span className="text-xs text-muted">
                בדרך כלל {everyLabel(item.every_days)} · נקנה {agoLabel(item.last_day)}
              </span>
            </li>
          ))}
        </Card>
      )}

      <Card title="הכי נקנים">
        {insights.top.map((item) => (
          <li key={item.barcode} className="flex items-center justify-between gap-3 py-2">
            <span className="truncate">{item.name}</span>
            <span className="text-xs text-muted shrink-0">
              {item.days === 1 ? "פעם אחת" : `${item.days} פעמים`}
              {item.every_days !== null && ` · ${everyLabel(item.every_days)}`}
            </span>
          </li>
        ))}
      </Card>

      {insights.months.length > 1 && (
        <Card title="סריקות בחודש">
          {insights.months.map((m) => (
            <li key={m.month} className="flex items-center gap-3 py-1.5 text-sm">
              <span className="w-10 shrink-0 text-muted">{monthLabel(m.month)}</span>
              <span className="flex-1 h-2.5 rounded-full bg-background overflow-hidden" aria-hidden="true">
                <span className="block h-full rounded-full bg-accent" style={{ width: `${(m.scans / busiest) * 100}%` }} />
              </span>
              <span className="w-8 text-end tabular-nums">{m.scans}</span>
            </li>
          ))}
        </Card>
      )}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-surface border p-4 shadow-sm">
      <h2 className="font-bold mb-1">{title}</h2>
      <ul className="divide-y">{children}</ul>
    </div>
  );
}
