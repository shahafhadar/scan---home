import { AppShell } from "@/components/AppShell";
import { NotConfigured } from "@/components/NotConfigured";
import type { HistoryPage as Page, Insights } from "@/lib/history";
import { requireUser } from "@/lib/requireUser";
import { supabaseServer } from "@/lib/supabase/server";
import { HistoryView } from "./HistoryView";

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const user = await requireUser("/history");
  const supabase = await supabaseServer();
  if (!user || !supabase) return <NotConfigured />;
  const { data: household } = await supabase.rpc("my_current_household");
  if (!household) {
    return (
      <AppShell current="list">
        <p className="text-muted">אין משק בית להציג.</p>
      </AppShell>
    );
  }
  const [{ data: first }, { data: insights }] = await Promise.all([
    supabase.rpc("household_history", { p_household_id: household }),
    supabase.rpc("household_insights", { p_household_id: household }),
  ]);
  return (
    <AppShell current="list">
      {/* The plan changes what the first page is; a new key starts the screen over from it. */}
      <HistoryView
        key={(first as Page | null)?.since ? "window" : "all"}
        householdId={household as string}
        first={(first as Page | null) ?? null}
        insights={(insights as Insights | null) ?? null}
      />
    </AppShell>
  );
}
