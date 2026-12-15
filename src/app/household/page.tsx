import { NotConfigured } from "@/components/NotConfigured";
import { AppShell } from "@/components/AppShell";
import { requireUser } from "@/lib/requireUser";
import type { HouseholdPlan } from "@/lib/plan";
import { supabaseServer } from "@/lib/supabase/server";
import { Household } from "./Household";

export const dynamic = "force-dynamic";

export default async function HouseholdPage() {
  const user = await requireUser("/household");
  const supabase = await supabaseServer();
  if (!user || !supabase) return <NotConfigured />;
  // The household the person is working in, and every one they belong to,
  // so someone in more than one can choose.
  const [{ data: current }, { data: memberships }, { data: plan }] = await Promise.all([
    supabase.rpc("my_current_household"),
    supabase.from("household_members").select("household_id, role, households(name)").eq("user_id", user.id),
    supabase.rpc("my_plan"),
  ]);
  const households = ((memberships ?? []) as unknown as { household_id: string; role: string; households: { name: string } | null }[]).map(
    (m) => ({ id: m.household_id, role: m.role, name: m.households?.name ?? "משק בית" }),
  );
  const mine = households.find((h) => h.id === current) ?? null;
  return (
    <AppShell current="account">
      <Household
        householdId={mine?.id ?? null}
        myRole={mine?.role ?? null}
        myUserId={user.id}
        households={households}
        plan={(plan as HouseholdPlan | null) ?? null}
      />
    </AppShell>
  );
}
