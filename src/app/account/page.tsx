import { NotConfigured } from "@/components/NotConfigured";
import { AppShell } from "@/components/AppShell";
import { requireUser } from "@/lib/requireUser";
import { supabaseServer } from "@/lib/supabase/server";
import { checkSession } from "@/server/freshSession";
import { Account } from "./Account";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await requireUser("/account");
  if (!user) return <NotConfigured />;
  const supabase = await supabaseServer();
  const session = supabase ? await checkSession(supabase) : null;
  return (
    <AppShell current="account">
      <Account
        email={user.email ?? null}
        phone={user.phone ? `+${user.phone.replace(/^\+/, "")}` : null}
        recentAuth={session?.fresh ?? false}
      />
    </AppShell>
  );
}
