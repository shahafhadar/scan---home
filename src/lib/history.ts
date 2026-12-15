/**
 * History and insights, as household_history() and household_insights()
 * return them (20261215000001_history_insights). Days are Israel days.
 */
export type HistoryScan = {
  scan_id: string;
  scanned_at: string;
  barcode: string;
  quantity: number;
  name: string;
  identified: boolean;
  list_name: string;
  /** Null for a scanner that has since left the household. */
  device_name: string | null;
};

export type HistoryPage = {
  /** Where the plan's window starts; null when the plan sees everything. */
  since: string | null;
  /** Scans older than the window, said on the first page only; null otherwise. */
  older: number | null;
  more: boolean;
  scans: HistoryScan[];
};

export type TopItem = { name: string; barcode: string; days: number; every_days: number | null; last_day: string };
export type DueItem = { name: string; barcode: string; every_days: number; last_day: string; due_day: string };
export type Insights =
  | { available: false }
  | {
      available: true;
      scans: number;
      products: number;
      top: TopItem[];
      running_out: DueItem[];
      months: { month: string; scans: number }[];
    };

const TZ = "Asia/Jerusalem";
const DAY_MS = 86_400_000;

/** The Israel day a moment falls on, as YYYY-MM-DD. */
export const dayOf = (at: string | Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));

/** Whole days from an Israel day to today. */
export const daysSince = (day: string, now: Date = new Date()): number =>
  Math.round((Date.parse(`${dayOf(now)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);

/** "היום", "אתמול", or the weekday and date. */
export const dayLabel = (day: string, now: Date = new Date()): string => {
  const ago = daysSince(day, now);
  if (ago === 0) return "היום";
  if (ago === 1) return "אתמול";
  return new Intl.DateTimeFormat("he-IL", { timeZone: "UTC", weekday: "long", day: "numeric", month: "numeric" }).format(
    new Date(`${day}T12:00:00Z`),
  );
};

/** "לפני 3 ימים", in words for the first two. */
export const agoLabel = (day: string, now: Date = new Date()): string => {
  const ago = daysSince(day, now);
  if (ago <= 0) return "היום";
  if (ago === 1) return "אתמול";
  return `לפני ${ago} ימים`;
};

/** "כל יום", "כל 7 ימים", "כל 3.5 ימים". */
export const everyLabel = (every: number): string => {
  if (every <= 1) return "כל יום";
  const shown = Number.isInteger(every) ? String(every) : every.toFixed(1);
  return `כל ${shown} ימים`;
};

/** The time of day, 24-hour, Israel time. */
export const timeOf = (at: string): string =>
  new Intl.DateTimeFormat("he-IL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));

/** The short month name for "2026-12". */
export const monthLabel = (month: string): string =>
  new Intl.DateTimeFormat("he-IL", { timeZone: "UTC", month: "short" }).format(new Date(`${month}-15T12:00:00Z`));

/** Scans in runs of the same day, in the order given (newest first). */
export const byDay = (scans: HistoryScan[]): { day: string; scans: HistoryScan[] }[] => {
  const groups: { day: string; scans: HistoryScan[] }[] = [];
  for (const scan of scans) {
    const day = dayOf(scan.scanned_at);
    const last = groups.at(-1);
    if (last?.day === day) last.scans.push(scan);
    else groups.push({ day, scans: [scan] });
  }
  return groups;
};
