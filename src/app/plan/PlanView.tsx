import { count, shortDate, TIER_NAME, type HouseholdPlan, type Limits } from "@/lib/plan";

type Row = { label: string; used: number; limit: number | null; unit: (n: number) => string };

/** What this plan gives, in a few words per limit. Only what the app already does. */
const benefits = (limits: Limits): string[] => [
  limits.sms_per_month === null
    ? "שליחת הרשימה ב־SMS בלי הגבלה"
    : `${count(limits.sms_per_month, "שליחה אחת", "שליחות")} של הרשימה ב־SMS בחודש`,
  limits.devices === null ? "סורקים בלי הגבלה" : `עד ${count(limits.devices, "סורק אחד", "סורקים")} בבית`,
  limits.lists === null
    ? "רשימות בלי הגבלה, וכל סורק ממלא רשימה אחרת"
    : `עד ${count(limits.lists, "רשימה אחת", "רשימות")}, וכל סורק ממלא רשימה אחרת`,
  limits.members === null ? "בלי הגבלה על מספר האנשים בבית" : `עד ${count(limits.members, "אדם אחד", "אנשים")} בבית`,
  limits.history_days === null
    ? "כל היסטוריית הסריקות, ותובנות: מה נקנה הכי הרבה ומה כנראה עומד להיגמר"
    : `היסטוריית סריקות של ${limits.history_days} יום`,
];

/**
 * The household's plan: what it allows, how much of it is used, and what
 * Plus adds. Read only: Plus is granted by the service's owner for now, so
 * there is nothing to buy here (docs/processes/plans.md).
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

  return (
    <section className="flex flex-col gap-4 md:max-w-lg">
      <h1 className="text-xl font-bold">המנוי של הבית</h1>

      <div className="rounded-2xl bg-surface border p-4 shadow-sm flex flex-col gap-3">
        <p>
          המנוי: <strong>{TIER_NAME[plan.tier]}</strong>
          {plan.tier === "plus" && plan.ends_at && <span className="text-muted"> · עד {shortDate(plan.ends_at)}</span>}
        </p>
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.label} className="flex items-baseline justify-between gap-3 text-sm">
              <span>{row.label}</span>
              <span className={row.limit !== null && row.used >= row.limit ? "text-danger font-medium" : "text-muted"}>
                {row.limit === null ? `${row.used} · בלי הגבלה` : `${row.used} מתוך ${row.limit}`}
              </span>
            </li>
          ))}
        </ul>
        {plan.tier === "plus" && <p className="text-sm text-muted">כל מי שבבית נהנה מ־Plus.</p>}
      </div>

      {plan.tier === "free" && (
        <div className="rounded-2xl bg-surface border p-4 shadow-sm flex flex-col gap-2">
          <h2 className="font-bold">מה יש ב־Plus</h2>
          <ul className="list-disc ps-5 text-sm flex flex-col gap-1">
            {benefits(plan.plus).map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="text-sm text-muted">Plus שייך לכל הבית: כל מי שבבית נהנה ממנו.</p>
          <p className="text-sm text-muted">בשלב הזה Plus ניתן לבודקים בלבד, ועדיין אי אפשר לקנות אותו.</p>
        </div>
      )}
    </section>
  );
}
