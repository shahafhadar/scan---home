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
  /** The asker's role in the household. */
  role: "owner" | "member" | "viewer";
  /** Only an owner can start a trial (or, later, pay). */
  can_upgrade: boolean;
  /**
   * The free trial of Plus: `available` to a free household that has not had
   * it, `active` while the Plus it has is the trial, `days` its length.
   */
  trial: { available: boolean; active: boolean; days: number };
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

/**
 * What a plan gives, in a few words per limit; each says which limit it is,
 * so an offer can leave out the one it has just made. Only what the app
 * already does.
 */
export const planBenefits = (limits: Limits): { key: PlanKey; text: string }[] => [
  {
    key: "sms_per_month",
    text:
      limits.sms_per_month === null
        ? "שליחת הרשימה ב־SMS בלי הגבלה"
        : `${count(limits.sms_per_month, "שליחה אחת", "שליחות")} של הרשימה ב־SMS בחודש`,
  },
  {
    key: "devices",
    text: limits.devices === null ? "סורקים בלי הגבלה" : `עד ${count(limits.devices, "סורק אחד", "סורקים")} בבית`,
  },
  {
    key: "lists",
    text:
      limits.lists === null
        ? "רשימות בלי הגבלה, וכל סורק ממלא רשימה אחרת"
        : `עד ${count(limits.lists, "רשימה אחת", "רשימות")}, וכל סורק ממלא רשימה אחרת`,
  },
  {
    key: "members",
    text: limits.members === null ? "בלי הגבלה על מספר האנשים בבית" : `עד ${count(limits.members, "אדם אחד", "אנשים")} בבית`,
  },
  {
    key: "history_days",
    text:
      limits.history_days === null
        ? "כל היסטוריית הסריקות, ותובנות: מה נקנה הכי הרבה ומה כנראה עומד להיגמר"
        : `היסטוריית סריקות של ${limits.history_days} יום`,
  },
];
