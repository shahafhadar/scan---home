/** Online means a heartbeat or a scan in the last three minutes (heartbeats come every minute). */
export const isOnline = (lastSeen: string | null, now: number = Date.now()): boolean =>
  lastSeen !== null && now - new Date(lastSeen).getTime() < 3 * 60_000;

/** "When was it last heard from", the way people say it. */
export const ago = (iso: string | null, now: number = Date.now()): string => {
  if (!iso) return "אף פעם";
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "עכשיו";
  if (minutes < 60) return `לפני ${minutes} דק׳`;
  if (minutes < 60 * 24) return `לפני ${Math.round(minutes / 60)} שע׳`;
  return new Date(iso).toLocaleDateString("he-IL");
};
