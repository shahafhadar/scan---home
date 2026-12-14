/**
 * The household's plan, as my_plan() returns it (docs/plans.md). The database
 * enforces every limit; the screens use this only to say where things stand.
 */
export type PlanKey = "sms_per_month" | "devices" | "lists" | "members" | "history_days";
/** A limit per key; null is no limit. */
export type Limits = Record<PlanKey, number | null>;

export type HouseholdPlan = {
  household_id: string;
  tier: "free" | "plus";
  ends_at: string | null;
  limits: Limits;
  /** Plus's limits, to show what upgrading adds. */
  plus: Limits;
  usage: Record<"sms_per_month" | "devices" | "lists" | "members", number>;
};

export const TIER_NAME: Record<HouseholdPlan["tier"], string> = { free: "חינמי", plus: "Plus" };

/** How many are left under a limit; null when there is no limit. */
export const left = (used: number, limit: number | null): number | null => (limit === null ? null : Math.max(0, limit - used));

/** "סורק אחד" / "5 סורקים": Hebrew counts one differently. */
export const count = (n: number, one: string, many: string): string => (n === 1 ? one : `${n} ${many}`);

/** A date the way the app writes it: 14.12.2026. */
export const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric", timeZone: "Asia/Jerusalem" });
