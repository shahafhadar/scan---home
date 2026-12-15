import type { HouseholdPlan, PlanKey } from "./plan";

/**
 * Where an offer of Plus can be made: a moment the household's plan said no
 * to something the person had just asked for (docs/plans.md). The database
 * counts them by these names (upgrade_prompts.moment).
 */
export type Moment = "sms" | "device" | "list" | "member" | "history";

type Words = {
  /** Which limit this moment is about: it leads the list of what Plus gives, marked. */
  key: PlanKey;
  title: (plan: HouseholdPlan) => string;
  /**
   * What Plus is for at this moment, in a line. It names no number: the
   * numbers are in the list under it, which comes from the plan.
   */
  pitch: string;
  /** What the person wanted, for the note to the owner. */
  wanted: string;
};

export const MOMENTS: Record<Moment, Words> = {
  sms: {
    key: "sms_per_month",
    title: (plan) =>
      plan.limits.sms_per_month === null
        ? "נגמרו השליחות"
        : plan.limits.sms_per_month === 1
          ? "נגמרה השליחה של החודש"
          : `נגמרו ${plan.limits.sms_per_month} השליחות של החודש`,
    pitch: "הרשימה מגיעה לטלפון של מי שיוצא לקנות.",
    wanted: "רציתי לשלוח את הרשימה ב־SMS, אבל השליחות של החודש נגמרו.",
  },
  device: {
    key: "devices",
    title: () => "רוצים סורק נוסף?",
    pitch: "סורק במטבח, סורק במזווה, ועוד אחד בכניסה.",
    wanted: "רציתי להוסיף סורק, אבל במנוי החינמי אין מקום לעוד סורק.",
  },
  list: {
    key: "lists",
    title: () => "רוצים עוד רשימה?",
    pitch: "רשימה לסופר, רשימה לפארם ורשימה למאפייה.",
    wanted: "רציתי להוסיף רשימה, אבל במנוי החינמי אין מקום לעוד רשימה.",
  },
  member: {
    key: "members",
    title: () => "הבית מלא",
    pitch: "כל מי שגר איתכם נכנס לרשימה, וקונה מאותו מקום.",
    wanted: "רציתי להזמין עוד מישהו לבית, אבל המקומות במנוי החינמי נגמרו.",
  },
  history: {
    key: "history_days",
    title: () => "רוצים לראות הכול?",
    pitch: "רואים מה נקנה, מתי, ומה כנראה עומד להיגמר.",
    wanted: "רציתי לראות את כל היסטוריית הסריקות, אבל במנוי החינמי רואים רק את החודש האחרון.",
  },
};

/**
 * What a member or viewer can pass on to the owner, who alone can start the
 * trial. Nothing is sent for them: they copy it and say it however they like.
 */
export const askOwnerMessage = (moment: Moment, plan: HouseholdPlan, origin: string): string =>
  `היי, ${MOMENTS[moment].wanted} אפשר להפעיל Plus לכל הבית ל־${plan.trial.days} יום בחינם, בלי כרטיס אשראי: ${origin}/plan`;

// --------------------------------------------------------- when to offer
//
// An offer is a favour, not a toll: a person who says "not now" is not asked
// the same thing for a week, and is asked about anything at all at most once
// a day. This is only kept on the device, per household: it is manners, not a
// rule, and the plan's limits do not depend on it.

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const key = (household: string, name: string) => `scan-home:upsell:${household}:${name}`;

// Where storage is not available (a private tab), what the page remembers
// until it closes is better than asking every time.
const memory = new Map<string, number>();
const read = (name: string): number => {
  try {
    return Number(localStorage.getItem(name)) || 0;
  } catch {
    return memory.get(name) ?? 0;
  }
};
const write = (name: string, at: number) => {
  memory.set(name, at);
  try {
    localStorage.setItem(name, String(at));
  } catch {
    // Kept in memory above.
  }
};

/** Whether to put an offer in front of this household for this moment, now. */
export const canOffer = (household: string, moment: Moment, now: number = Date.now()): boolean => {
  const turnedDown = read(key(household, `dismissed:${moment}`));
  if (turnedDown && now - turnedDown < WEEK_MS) return false;
  const lastShown = read(key(household, "shown"));
  return !(lastShown && now - lastShown < DAY_MS);
};

export const noteShown = (household: string, now: number = Date.now()): void => write(key(household, "shown"), now);

export const noteDismissed = (household: string, moment: Moment, now: number = Date.now()): void =>
  write(key(household, `dismissed:${moment}`), now);
