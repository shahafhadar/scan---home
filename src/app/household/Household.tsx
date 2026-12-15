"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PlusButton } from "@/components/PlusButton";
import { PlusLink } from "@/components/PlusLink";
import { useUpgrade } from "@/components/UpgradeSheet";
import { count, type HouseholdPlan } from "@/lib/plan";
import { supabaseBrowser } from "@/lib/supabase/client";

type Member = { user_id: string; email: string; role: "owner" | "member" | "viewer" };
type Invite = { token: string; email: string; role: string };

const roleLabel = (r: string): string => ({ owner: "בעלים", member: "חבר", viewer: "צופה" })[r] ?? r;

type HouseholdOption = { id: string; name: string; role: string };

export function Household({
  householdId,
  myRole,
  myUserId,
  households = [],
  plan = null,
}: {
  householdId: string | null;
  myRole: string | null;
  myUserId: string;
  households?: HouseholdOption[];
  /** The current household's plan: how many places it has, and how many are taken. */
  plan?: HouseholdPlan | null;
}) {
  const supabase = supabaseBrowser();
  const router = useRouter();
  const { offer } = useUpgrade();
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "viewer">("member");
  const [link, setLink] = useState<string | null>(null);
  // What went wrong, and whether Plus is the way out (only for a full household).
  const [problem, setProblem] = useState<{ text: string; plus: boolean } | null>(null);
  const say = (text: string, plus = false) => setProblem({ text, plus });
  const [loaded, setLoaded] = useState(false);
  // Removing someone, or leaving, takes a second tap: no undo for either.
  const [confirming, setConfirming] = useState<string | null>(null);
  const isOwner = myRole === "owner";
  // The plan's count only applies to the household it was read for.
  const ownPlan = plan && plan.household_id === householdId ? plan : null;
  const seatLimit = ownPlan?.limits.members ?? null;

  const load = useCallback(async () => {
    if (!householdId) return;
    const { data: m } = await supabase.rpc("list_household_members", { p_household_id: householdId });
    setMembers((m ?? []) as Member[]);
    setLoaded(true);
    const { data: inv } = await supabase
      .from("household_invites")
      .select("token,email,role")
      .eq("household_id", householdId)
      .is("used_at", null);
    setInvites((inv ?? []) as Invite[]);
  }, [supabase, householdId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!householdId) return <p className="text-muted">אין משק בית לנהל.</p>;

  const sendInvite = async () => {
    setProblem(null);
    setLink(null);
    const { data, error } = await supabase.rpc("create_household_invite", {
      p_household_id: householdId,
      p_email: email,
      p_role: role,
    });
    if (error?.message === "plan_limit") {
      say(
        seatLimit === null
          ? "אין מקום להזמנה נוספת."
          : `במנוי של הבית יש מקום ל־${seatLimit} אנשים, כולל הזמנות שעוד לא נוצלו. אפשר לבטל הזמנה פתוחה כדי לפנות מקום.`,
        true,
      );
      // The household is full: offer Plus, and invite once it is on.
      void offer("member", { onUpgraded: () => void sendInvite() });
      return;
    }
    if (error || !data) {
      say("ההזמנה נכשלה");
      return;
    }
    setLink(`${window.location.origin}/join/${data}`);
    setEmail("");
    void load();
    router.refresh();
  };

  const act = async (fn: PromiseLike<{ error: unknown }>, fail: string) => {
    const { error } = await fn;
    if (error) say(fail);
    void load();
  };

  const leave = async () => {
    if (confirming !== "leave") {
      setConfirming("leave");
      return;
    }
    setConfirming(null);
    const { error } = await supabase.rpc("leave_household", { p_household_id: householdId });
    if (error) {
      say("לא ניתן לעזוב (ייתכן שאתם הבעלים היחידים).");
      return;
    }
    router.replace("/");
    router.refresh();
  };

  // Someone in more than one household chooses which one the app shows: the
  // list, where new scanners go, and who is managed here.
  const choose = async (id: string) => {
    const { error } = await supabase.rpc("set_current_household", { p_household_id: id });
    if (error) {
      say("ההחלפה נכשלה");
      return;
    }
    router.refresh();
  };

  return (
    <section className="flex flex-col gap-6 md:max-w-xl">
      <header>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">בני הבית והרשאות</h1>
        {loaded && members.length > 0 && (
          <p className="text-sm text-muted mt-0.5">{count(members.length, "אדם אחד בבית", "אנשים בבית")}</p>
        )}
      </header>

      {households.length > 1 && (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">משק הבית שמוצג באפליקציה</span>
          <select
            value={householdId ?? ""}
            onChange={(e) => void choose(e.target.value)}
            className="border rounded-xl px-3 py-2 bg-background text-base"
          >
            {households.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} · {roleLabel(h.role)}
              </option>
            ))}
          </select>
        </label>
      )}

      <div>
        <h2 className="text-sm font-semibold text-muted mb-1">חברים</h2>
        {!loaded && <p className="text-muted text-sm py-3">טוען…</p>}
        <ul className="divide-y border-y">
          {members.map((m) => (
            <li key={m.user_id} className="flex items-center justify-between gap-3 min-h-14 py-2">
              <span dir="ltr" className="min-w-0 truncate text-start">
                {m.email}
                {m.user_id === myUserId && " (אתם)"}
              </span>
              {isOwner && m.user_id !== myUserId ? (
                <span className="flex items-center gap-2">
                  <select
                    aria-label={`התפקיד של ${m.email}`}
                    value={m.role}
                    onChange={(e) => void act(supabase.rpc("set_member_role", { p_household_id: householdId, p_user_id: m.user_id, p_role: e.target.value }), "שינוי התפקיד נכשל")}
                    className="border rounded-lg px-2 py-1 text-base bg-background"
                  >
                    <option value="owner">בעלים</option>
                    <option value="member">חבר</option>
                    <option value="viewer">צופה</option>
                  </select>
                  <button
                    onClick={() => {
                      if (confirming !== m.user_id) {
                        setConfirming(m.user_id);
                        return;
                      }
                      setConfirming(null);
                      void act(supabase.rpc("remove_household_member", { p_household_id: householdId, p_user_id: m.user_id }), "ההסרה נכשלה");
                    }}
                    className="text-danger text-sm"
                  >
                    {confirming === m.user_id ? "לאשר הסרה?" : "הסרה"}
                  </button>
                </span>
              ) : (
                <span className="shrink-0 text-sm text-muted">{roleLabel(m.role)}</span>
              )}
            </li>
          ))}
        </ul>
      </div>

      {isOwner && (
        <div>
          <h2 className="text-sm font-semibold text-muted mb-1">הזמנת אדם</h2>
          {ownPlan && seatLimit !== null && (
            <p className="text-sm text-muted mb-3">
              {ownPlan.usage.members} מתוך {seatLimit} מקומות בבית תפוסים, כולל הזמנות שעוד לא נוצלו.
              {ownPlan.usage.members >= seatLimit && (
                <>
                  {" "}
                  <PlusButton moment="member" onUpgraded={() => router.refresh()}>
                    רוצים עוד? ←
                  </PlusButton>
                </>
              )}
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void sendInvite();
            }}
            className="flex flex-col gap-2"
          >
            <input
              type="email"
              required
              dir="ltr"
              aria-label="המייל של מי שמזמינים"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="border rounded-xl px-3 py-3 bg-surface"
            />
            <div className="flex gap-2">
              <select
                aria-label="התפקיד של המוזמן"
                value={role}
                onChange={(e) => setRole(e.target.value as "member" | "viewer")}
                className="min-w-0 flex-1 border rounded-xl px-3 py-3 bg-surface text-base"
              >
                <option value="member">חבר (יכול לסרוק ולשלוט)</option>
                <option value="viewer">צופה (צפייה בלבד)</option>
              </select>
              <button className="rounded-xl bg-accent text-accent-foreground px-4 font-medium">הזמנה</button>
            </div>
          </form>
          {link && (
            <div className="mt-3">
              <p className="text-sm text-muted mb-1">שלחו את הקישור הזה למי שהזמנתם:</p>
              <input readOnly dir="ltr" value={link} onFocus={(e) => e.currentTarget.select()} className="w-full border rounded-lg px-2 py-1.5 text-xs bg-background" />
            </div>
          )}
          {invites.length > 0 && (
            <ul className="mt-4 divide-y border-y text-sm">
              {invites.map((i) => (
                <li key={i.token} className="flex items-center justify-between gap-2 min-h-12 py-1">
                  <span dir="ltr" className="text-muted truncate">
                    {i.email} · {roleLabel(i.role)}
                  </span>
                  <button
                    onClick={() => void act(supabase.rpc("revoke_household_invite", { p_token: i.token }), "הביטול נכשל").then(() => router.refresh())}
                    className="text-danger"
                  >
                    ביטול
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <button onClick={leave} className="self-start text-sm text-danger py-2">
        {confirming === "leave" ? "לאשר עזיבה? (אין דרך חזרה בלי הזמנה חדשה)" : "עזיבת משק הבית"}
      </button>
      {problem && (
        <p className="text-danger text-sm">
          {problem.text} {problem.plus && <PlusLink />}
        </p>
      )}
    </section>
  );
}
