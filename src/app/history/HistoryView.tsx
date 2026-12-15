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
    <section className="flex flex-col gap-7 md:max-w-xl pb-6">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight -mb-3">היסטוריה ותובנות</h1>

      <InsightsPanel insights={insights} onUpgraded={() => router.refresh()} />

      <div className="flex flex-col gap-4">
        <h2 className="text-xl font-bold">מה נסרק</h2>
        {first === null && <p className="text-danger text-sm">טעינת ההיסטוריה נכשלה.</p>}
        {first !== null && scans.length === 0 && (
          <p className="text-muted text-sm">{windowDays ? `לא נסרק כלום ב־${windowDays} הימים האחרונים.` : "עוד לא נסרק כלום."}</p>
        )}
        {groups.map((group) => (
          <div key={group.day}>
            <h3 className="text-sm font-semibold text-muted mb-1">{dayLabel(group.day)}</h3>
            <ul className="divide-y border-y">
              {group.scans.map((scan) => (
                <li key={scan.scan_id} className="flex items-center gap-3 py-2 min-h-14">
                  <div className="flex-1 min-w-0">
                    <div className={`break-words ${scan.identified ? "font-medium" : "font-mono text-muted tracking-tight"}`}>
                      {scan.name}
                      {scan.quantity !== 1 && (
                        <span dir="ltr" className="font-sans font-normal text-muted">
                          {" "}
                          ×{scan.quantity}
                        </span>
                      )}
                    </div>
                    {(manyLists || scan.device_name) && (
                      <div className="text-xs text-muted truncate">
                        {[manyLists ? scan.list_name : null, scan.device_name].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                  <span dir="ltr" className="font-mono text-xs text-muted tabular-nums">
                    {timeOf(scan.scanned_at)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {more && (
          <button onClick={() => void loadMore()} disabled={loading} className="py-3 font-medium text-accent disabled:opacity-60">
            {loading ? "טוען…" : "עוד"}
          </button>
        )}
        {problem && (
          <p role="alert" className="text-danger text-sm">
            {problem}
          </p>
        )}
        {windowDays !== null && (
          <div className="flex flex-col gap-1.5 border-t pt-4 text-sm">
            <p className="text-muted">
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
      <div className="flex flex-col gap-1.5 rounded-xl border border-accent/30 bg-accent-soft p-4 text-sm">
        <h2 className="text-xl font-bold">תובנות</h2>
        <p className="text-muted mb-1">ב־Plus: מה נקנה הכי הרבה, כל כמה זמן, ומה כנראה עומד להיגמר.</p>
        <PlusButton moment="history" onUpgraded={onUpgraded} />
      </div>
    );
  }

  if (insights.scans === 0) {
    return <p className="text-muted text-sm">התובנות יופיעו אחרי כמה סריקות.</p>;
  }

  const busiest = Math.max(1, ...insights.months.map((m) => m.scans));

  return (
    <div className="flex flex-col gap-6">
      {insights.running_out.length > 0 && (
        <Card title="כנראה נגמר בקרוב">
          {insights.running_out.map((item) => (
            <li key={item.barcode} className="flex flex-col py-3">
              <span className="font-medium break-words">{item.name}</span>
              <span className="text-xs text-muted">
                בדרך כלל {everyLabel(item.every_days)} · נקנה {agoLabel(item.last_day)}
              </span>
            </li>
          ))}
        </Card>
      )}

      <Card title="הכי נקנים">
        {insights.top.map((item) => (
          <li key={item.barcode} className="flex items-center justify-between gap-3 py-3">
            <span className="break-words">{item.name}</span>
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
              <span className="flex-1 h-2 rounded-full bg-border overflow-hidden" aria-hidden="true">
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
    <div>
      <h2 className="text-xl font-bold mb-1">{title}</h2>
      <ul className="divide-y border-y">{children}</ul>
    </div>
  );
}
