import { dayOf, daysSince } from "./history";

/**
 * When an item reached the list, the way a person says it: "now", "3 minutes
 * ago", "yesterday". Days are Israel days, so "yesterday" is the day before
 * on the wall clock and not 24 hours back.
 */
export const addedAgo = (iso: string, now: number = Date.now()): string => {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "עכשיו";
  if (minutes < 60) return `לפני ${minutes} דק׳`;
  const hours = Math.floor(minutes / 60);
  if (hours < 6) return hours === 1 ? "לפני שעה" : `לפני ${hours} שע׳`;
  const days = daysSince(dayOf(iso), new Date(now));
  if (days <= 0) return "היום";
  if (days === 1) return "אתמול";
  if (days < 7) return `לפני ${days} ימים`;
  return new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(iso));
};
