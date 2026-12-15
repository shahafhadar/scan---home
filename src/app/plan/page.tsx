import { NotConfigured } from "@/components/NotConfigured";
import { AppShell } from "@/components/AppShell";
import type { HouseholdPlan } from "@/lib/plan";
import { requireUser } from "@/lib/requireUser";
import { supabaseServer } from "@/lib/supabase/server";
import { PlanView } from "./PlanView";

export const dynamic = "force-dynamic";

export default async function PlanPage() {
  const user = await requireUser("/plan");
  const supabase = await supabaseServer();
  if (!user || !supabase) return <NotConfigured />;
  const { data } = await supabase.rpc("my_plan");
  return (
    <AppShell current="account">
      <PlanView plan={(data as HouseholdPlan | null) ?? null} />
    </AppShell>
  );
}
