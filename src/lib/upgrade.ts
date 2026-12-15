import { count, type HouseholdPlan, type Limits, type PlanKey } from "./plan";

/**
 * Where an offer of Plus can be made: a moment the household's plan said no
 * to something the person had just asked for (docs/plans.md). The database
 * counts them by these names (upgrade_prompts.moment).
 */
export type Moment = "sms" | "device" | "list" | "member" | "history";

type Words = {
  /** Which limit this moment is about; the offer does not list it twice. */
  key: PlanKey;
  title: (plan: HouseholdPlan) => string;
  /** What Plus changes here, in a sentence. Numbers come from the plan, not from here. */
  lead: (plus: Limits) => string;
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
    lead: (plus) =>
      plus.sms_per_month === null ? "ב־Plus שולחים בלי הגבלה." : `ב־Plus יש ${plus.sms_per_month} שליחות בחודש, לכל הבית.`,
    wanted: "רציתי לשלוח את הרשימה ב־SMS, אבל השליחות של החודש נגמרו.",
  },
  device: {
    key: "devices",
    title: () => "רוצים סורק נוסף?",
    lead: (plus) =>
      plus.devices === null ? "ב־Plus אין הגבלה על מספר הסורקים." : `ב־Plus אפשר עד ${count(plus.devices, "סורק אחד", "סורקים")} בבית.`,
    wanted: "רציתי להוסיף סורק, אבל במנוי החינמי אין מקום לעוד סורק.",
  },
  list: {
    key: "lists",
    title: () => "רוצים עוד רשימה?",
    lead: (plus) =>
      plus.lists === null
        ? "ב־Plus אין הגבלה על הרשימות, למשל סופר, פארם ומאפייה."
        : `ב־Plus אפשר עד ${count(plus.lists, "רשימה אחת", "רשימות")} פתוחות, למשל סופר, פארם ומאפייה.`,
    wanted: "רציתי להוסיף רשימה, אבל במנוי החינמי אין מקום לעוד רשימה.",
  },
  member: {
    key: "members",
    title: () => "הבית מלא",
    lead: (plus) =>
      plus.members === null ? "ב־Plus אין הגבלה על מספר האנשים בבית." : `ב־Plus אפשר עד ${count(plus.members, "אדם אחד", "אנשים")} בבית.`,
    wanted: "רציתי להזמין עוד מישהו לבית, אבל המקומות במנוי החינמי נגמרו.",
  },
  history: {
    key: "history_days",
    title: () => "רוצים לראות הכול?",
    lead: (plus) =>
      plus.history_days === null
        ? "ב־Plus רואים את כל ההיסטוריה, ויש תובנות על מה שקונים הכי הרבה ומה עומד להיגמר."
        : `ב־Plus רואים ${plus.history_days} יום אחורה.`,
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
