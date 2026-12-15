import { count, planBenefits, shortDate, TIER_NAME, type HouseholdPlan } from "@/lib/plan";
import { StartTrial } from "./StartTrial";

type Row = { label: string; used: number; limit: number | null; unit: (n: number) => string };

/**
 * The household's plan: what it allows, how much of it is used, and what
 * Plus adds. An owner can start the free trial from here; Plus is otherwise
 * granted by the service's owner for now, so there is nothing to buy
 * (docs/processes/plans.md).
 */
export function PlanView({ plan }: { plan: HouseholdPlan | null }) {
  if (!plan) return <p className="text-muted">אין משק בית להציג.</p>;

  const rows: Row[] = [
    {
      label: "שליחת הרשימה ב־SMS החודש",
      used: plan.usage.sms_per_month,
      limit: plan.limits.sms_per_month,
      unit: (n) => count(n, "שליחה אחת", "שליחות"),
    },
    { label: "סורקים", used: plan.usage.devices, limit: plan.limits.devices, unit: (n) => count(n, "סורק אחד", "סורקים") },
    { label: "רשימות פתוחות", used: plan.usage.lists, limit: plan.limits.lists, unit: (n) => count(n, "רשימה אחת", "רשימות") },
    {
      label: "אנשים בבית, כולל הזמנות פתוחות",
      used: plan.usage.members,
      limit: plan.limits.members,
      unit: (n) => count(n, "אדם אחד", "אנשים"),
    },
  ];

  const plus = plan.tier === "plus";

  return (
    <section className="md:max-w-lg">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">המנוי של הבית</h1>
      <p className="mt-1 text-muted">
        המנוי: <strong className={plus ? "text-accent" : "text-foreground"}>{TIER_NAME[plan.tier]}</strong>
        {plus && plan.ends_at && (
          <span>
            {plan.trial.active ? " · ניסיון חינם עד " : " · עד "}
            {shortDate(plan.ends_at)}
          </span>
        )}
      </p>
      {plus && <p className="mt-1 text-sm text-muted">כל מי שבבית נהנה מ־Plus.</p>}
      {plan.trial.active && <p className="mt-1 text-sm text-muted">אחרי הניסיון הבית חוזר לחינמי, ומה שיצרתם נשאר.</p>}

      <h2 className="mt-7 mb-1 text-sm font-semibold text-muted">כמה נוצל</h2>
      <ul className="divide-y border-y">
        {rows.map((row) => {
          const full = row.limit !== null && row.used >= row.limit;
          return (
            <li key={row.label} className="py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span>{row.label}</span>
                <span className={`shrink-0 tabular-nums ${full ? "text-danger font-semibold" : "text-muted"}`}>
                  {row.limit === null ? `${row.used} · בלי הגבלה` : `${row.used} מתוך ${row.limit}`}
                </span>
              </div>
              {row.limit !== null && (
                <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
                  <div
                    className={`h-full rounded-full ${full ? "bg-danger" : "bg-accent"}`}
                    style={{ width: `${Math.min(100, Math.round((row.used / Math.max(row.limit, 1)) * 100))}%` }}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {plan.tier === "free" && (
        <div className="mt-8">
          <h2 className="text-xl font-bold">מה יש ב־Plus</h2>
          <ul className="mt-3 flex flex-col gap-2.5">
            {planBenefits(plan.plus).map((b) => (
              <li key={b.key} className="flex items-start gap-3">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-tick" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                </span>
                <span>{b.text}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted">Plus שייך לכל הבית: כל מי שבבית נהנה ממנו.</p>
          <div className="mt-5">
            {plan.trial.available ? (
              plan.can_upgrade ? (
                <StartTrial days={plan.trial.days} />
              ) : (
                <p className="text-sm text-muted">בעל הבית יכול להפעיל ניסיון חינם של {plan.trial.days} יום, בלי כרטיס אשראי.</p>
              )
            ) : (
              <p className="text-sm text-muted">הניסיון החינם של הבית כבר נוצל. בשלב הזה עדיין אי אפשר לקנות Plus.</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
