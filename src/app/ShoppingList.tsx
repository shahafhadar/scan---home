"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScanMark } from "@/components/ScanMark";
import { TrialBanner } from "@/components/TrialBanner";
import { addedAgo } from "@/lib/listTime";
import { count } from "@/lib/plan";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ListBar, type ListRow } from "./ListBar";
import { SendListButton } from "./SendListButton";

export type Item = {
  id: string;
  list_id: string;
  barcode: string | null;
  name: string;
  quantity: number;
  unit: string | null;
  status: "pending" | "purchased" | "removed";
  identified: boolean;
  note: string | null;
  created_at: string;
  updated_at: string;
};

/** Which list this person last looked at, per household, on this device. */
const chosenKey = (household: string) => `scan-home:list:${household}`;
const remembered = (household: string): string | null => {
  try {
    return window.localStorage.getItem(chosenKey(household));
  } catch {
    return null;
  }
};
const remember = (household: string, listId: string) => {
  try {
    window.localStorage.setItem(chosenKey(household), listId);
  } catch {
    // Private browsing: the main list opens next time, which is fine.
  }
};

/** Applies one realtime change to the items on screen. Exported for tests. */
export const applyChange = (items: Item[], incoming: Item, listId: string): Item[] => {
  const rest = items.filter((i) => i.id !== incoming.id);
  // Always replace with the whole row: a partial row once left an item with
  // no status, in neither section, invisible.
  return incoming.list_id === listId && incoming.status !== "removed" ? [incoming, ...rest] : rest;
};

/**
 * Newest first, by when the item was added -- not when it last changed. By
 * last change, tapping + moved the row to the top, out from under the thumb
 * that tapped it. Exported for tests.
 */
export const sorted = (items: Item[]) =>
  [...items].sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));

export function ShoppingList() {
  const supabase = supabaseBrowser();
  const [list, setList] = useState<ListRow | null>(null);
  // Every list of the household, archived ones too, for the bar above.
  const [lists, setLists] = useState<ListRow[]>([]);
  // The list on screen. A ref, so reading it does not make load() a new
  // function, which would reconnect the live updates below.
  const chosen = useRef<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [live, setLive] = useState(false);
  // A viewer sees the list but changes nothing; the database refuses anyway.
  const [readOnly, setReadOnly] = useState(false);
  // Nothing is "empty" until the first answer.
  const [loaded, setLoaded] = useState(false);
  // The item just taken off with "−", for a few seconds, so it can come back.
  const [removed, setRemoved] = useState<Item | null>(null);

  const load = useCallback(async () => {
    // The household the person is working in -- not whichever came first.
    const { data: household, error: householdError } = await supabase.rpc("my_current_household");
    if (householdError || !household) {
      setError("לא נמצאה רשימה פעילה");
      setLoaded(true);
      return;
    }
    const [{ data: rows, error: listError }, { data: role }] = await Promise.all([
      supabase
        .from("lists")
        .select("id, name, household_id, is_active, archived_at")
        .eq("household_id", household)
        .order("created_at"),
      supabase.rpc("my_role_in", { p_household_id: household }),
    ]);
    const all = (rows ?? []) as ListRow[];
    const open = all.filter((l) => !l.archived_at);
    // The list this person was looking at, while it is open; else the main one.
    const wanted = chosen.current ?? remembered(household);
    const shown = open.find((l) => l.id === wanted) ?? open.find((l) => l.is_active) ?? open[0];
    if (listError || !shown) {
      setError("לא נמצאה רשימה פעילה");
      setLoaded(true);
      return;
    }
    chosen.current = shown.id;
    setReadOnly(role === "viewer");
    setLists(all);
    setList((current) =>
      current?.id === shown.id && current.name === shown.name && current.is_active === shown.is_active ? current : shown,
    );
    const { data, error: itemsError } = await supabase
      .from("list_items")
      .select("id, list_id, barcode, name, quantity, unit, status, identified, note, created_at, updated_at")
      .eq("list_id", shown.id)
      .neq("status", "removed");
    if (itemsError) setError("טעינת הרשימה נכשלה");
    else setItems(data as Item[]);
    setLoaded(true);
  }, [supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = (id: string) => {
    if (!list) return;
    chosen.current = id;
    remember(list.household_id, id);
    setItems([]);
    setRemoved(null);
    setLoaded(false);
    void load();
  };

  // Live updates: a scan shows up here the moment it reaches the server.
  // Keyed on the ids, not the list object, so reloading does not reconnect.
  const listId = list?.id;
  const householdId = list?.household_id;
  useEffect(() => {
    if (!listId || !householdId) return;
    const channel = supabase
      .channel(`items-${householdId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "list_items", filter: `household_id=eq.${householdId}` },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const gone = payload.old as Partial<Item>;
            setItems((current) => current.filter((i) => i.id !== gone.id));
          } else {
            setItems((current) => applyChange(current, payload.new as Item, listId));
          }
        },
      )
      .subscribe((status) => {
        setLive(status === "SUBSCRIBED");
        // Anything that happened while we were disconnected.
        if (status === "SUBSCRIBED") void load();
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, listId, householdId, load]);

  const update = async (item: Item, patch: Partial<Pick<Item, "status" | "quantity" | "name">>) => {
    setItems((current) => applyChange(current, { ...item, ...patch, updated_at: new Date().toISOString() }, item.list_id));
    const { error: updateError } = await supabase.from("list_items").update(patch).eq("id", item.id);
    if (updateError) {
      setError("השינוי לא נשמר");
      void load();
    }
  };

  // Taking the last one off removes the item. That is one tap with no
  // question asked, so it can be undone for a few seconds instead.
  const remove = async (item: Item) => {
    setRemoved(item);
    await update(item, { status: "removed" });
  };
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 6000);
    return () => clearTimeout(timer);
  }, [removed]);
  const undoRemove = async () => {
    if (!removed) return;
    const item = removed;
    setRemoved(null);
    await update(item, { status: "pending" });
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name || !list) return;
    setNewName("");
    const { error: insertError } = await supabase.from("list_items").insert({ list_id: list.id, name });
    if (insertError) setError("ההוספה נכשלה");
    void load();
  };

  // Naming happens inline in the row: window.prompt is clumsy on a phone and
  // blocked outright in some installed web apps.
  const [naming, setNaming] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");

  const identify = async (event: React.FormEvent, item: Item) => {
    event.preventDefault();
    const name = nameDraft.trim();
    setNaming(null);
    if (!name || !item.barcode) return;
    setItems((current) => applyChange(current, { ...item, name, identified: true }, item.list_id));
    const { error: rpcError } = await supabase.rpc("identify_product", { p_barcode: item.barcode, p_name: name });
    if (rpcError) setError("שמירת השם נכשלה");
    void load();
  };

  const pending = useMemo(() => sorted(items.filter((i) => i.status === "pending")), [items]);
  const purchased = useMemo(() => sorted(items.filter((i) => i.status === "purchased")), [items]);

  // Items that have just been ticked stay in place for a moment, struck
  // through, and fold away: the tick is answered where the thumb was.
  const [leaving, setLeaving] = useState<Item[]>([]);
  const tick = (item: Item) => {
    setLeaving((current) => [...current.filter((i) => i.id !== item.id), item]);
    void update(item, { status: "purchased" });
    setTimeout(() => setLeaving((current) => current.filter((i) => i.id !== item.id)), 420);
  };
  const rows = useMemo(
    () => sorted([...pending, ...leaving.filter((l) => !pending.some((p) => p.id === l.id))]),
    [pending, leaving],
  );

  // What a scanner has just added lands with a wash of green. The first
  // answer for a list is not "new": only what arrives after it.
  const known = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!loaded) return;
    if (known.current === null) {
      known.current = new Set(items.map((i) => i.id));
      return;
    }
    const added = items.filter((i) => !known.current!.has(i.id) && i.status === "pending").map((i) => i.id);
    for (const i of items) known.current.add(i.id);
    if (!added.length) return;
    setFresh((current) => new Set([...current, ...added]));
    const timer = setTimeout(() => setFresh((current) => new Set([...current].filter((id) => !added.includes(id)))), 3000);
    return () => clearTimeout(timer);
  }, [items, loaded]);

  // "3 minutes ago" moves on by itself.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // One row open at a time, for the quantity and taking it off.
  const [openId, setOpenId] = useState<string | null>(null);

  // A connection that is down for a moment is not news; one that stays down is.
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (live) {
      setOffline(false);
      return;
    }
    const timer = setTimeout(() => setOffline(true), 3000);
    return () => clearTimeout(timer);
  }, [live]);

  const summary =
    pending.length === 0
      ? purchased.length > 0
        ? "הכול נקנה"
        : null
      : `${count(pending.length, "פריט אחד", "פריטים")} לקנות${purchased.length > 0 ? ` · ${purchased.length} נקנו` : ""}`;

  return (
    <section className="md:max-w-xl">
      <header className="mb-3">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{list?.name ?? "רשימת קניות"}</h1>
        {summary && <p className="text-sm text-muted tabular-nums mt-0.5">{summary}</p>}
      </header>

      {offline && loaded && (
        <p role="status" className="mb-3 text-sm text-warn">
          אין חיבור כרגע. סריקות חדשות יופיעו כשהחיבור יחזור.
        </p>
      )}

      <TrialBanner />

      {list && (
        <ListBar
          lists={lists}
          currentId={list.id}
          householdId={list.household_id}
          readOnly={readOnly}
          onChoose={choose}
          onChanged={() => void load()}
        />
      )}

      {error && (
        <button role="alert" className="mb-3 w-full text-start text-danger text-sm rounded-lg border border-danger/40 p-3" onClick={() => setError(null)}>
          {error}
        </button>
      )}

      {readOnly && <p className="mb-3 text-sm text-muted">צפייה בלבד: אפשר לראות את הרשימה, לא לשנות אותה.</p>}

      {!readOnly && (
        <form onSubmit={add} className="mb-1 flex items-center gap-1 border-b">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            aria-label="הוספת פריט לרשימה"
            placeholder="להוסיף ידנית, למשל עגבניות"
            enterKeyHint="send"
            className="flex-1 min-w-0 bg-transparent py-3.5 text-base placeholder:text-muted focus:outline-none"
          />
          <button
            aria-label="הוספה"
            className={`size-9 shrink-0 grid place-items-center rounded-full transition-colors ${
              newName.trim() ? "bg-accent text-accent-foreground" : "text-muted"
            }`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </form>
      )}

      {!loaded && <p className="text-muted py-6">טוען…</p>}

      {loaded && pending.length === 0 && leaving.length === 0 && (
        <div className="py-12 text-center">
          <ScanMark />
          <p className="font-semibold text-lg mt-7">{purchased.length > 0 ? "הכול נקנה" : "הרשימה ריקה"}</p>
          <p className="text-muted mt-1 max-w-64 mx-auto">
            {purchased.length > 0 ? "סורקים מוצר שנגמר, והוא חוזר לכאן." : "סורקים את הברקוד של מה שנגמר, והוא מופיע כאן תוך שנייה."}
          </p>
          <a href="/setup" className="inline-block mt-4 text-sm text-accent font-medium">
            עוד אין סורק? להגדרת סורק חדש ←
          </a>
        </div>
      )}

      <ul className="divide-y">
        {rows.map((item) => {
          const isLeaving = leaving.some((l) => l.id === item.id) && !pending.some((p) => p.id === item.id);
          const isOpen = openId === item.id && !isLeaving;
          return (
            <li
              key={item.id}
              className={`overflow-hidden ${isLeaving ? "row-leaving" : ""} ${fresh.has(item.id) ? "row-arrived" : ""}`}
            >
              <div className="flex items-center gap-3 min-h-16 py-2">
                <label className="shrink-0 p-1.5 -m-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label={`נקנה: ${item.name}`}
                    disabled={readOnly || isLeaving}
                    checked={isLeaving}
                    onChange={() => tick(item)}
                    className="peer sr-only"
                  />
                  <span className="check grid size-7 place-items-center rounded-full border-2 border-muted peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-50">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-foreground)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path className="check-tick" pathLength="1" d="m5 12.5 4.5 4.5L19 7.5" />
                    </svg>
                  </span>
                </label>

                <div className="flex-1 min-w-0">
                  {naming === item.id ? (
                    <form onSubmit={(e) => identify(e, item)} className="flex gap-2">
                      <input
                        autoFocus
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onBlur={() => !nameDraft.trim() && setNaming(null)}
                        aria-label="שם המוצר"
                        placeholder="שם המוצר"
                        enterKeyHint="done"
                        className="flex-1 min-w-0 border rounded-lg px-2.5 py-2 bg-surface"
                      />
                      <button className="rounded-lg bg-accent text-accent-foreground px-3.5 font-medium">שמירה</button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        disabled={readOnly || isLeaving}
                        onClick={() => setOpenId(isOpen ? null : item.id)}
                        className="block w-full text-start py-1 disabled:cursor-default"
                      >
                        <span
                          className={`block text-[1.0625rem] leading-snug break-words transition-colors ${
                            isLeaving ? "line-through text-muted" : item.identified ? "font-medium" : "font-mono text-muted tracking-tight"
                          }`}
                        >
                          {item.name}
                        </span>
                        <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                          {item.quantity > 1 && (
                            <span dir="ltr" className="font-semibold text-foreground tabular-nums">
                              ×{item.quantity}
                            </span>
                          )}
                          <span className={fresh.has(item.id) ? "text-accent font-medium" : ""}>
                            {item.barcode ? "נסרק" : "נוסף"} {addedAgo(item.created_at, now)}
                          </span>
                        </span>
                      </button>
                      {!item.identified && !readOnly && !isLeaving && (
                        <button
                          onClick={() => {
                            setNameDraft("");
                            setNaming(item.id);
                          }}
                          className="text-sm text-accent font-medium py-1"
                        >
                          + לתת שם למוצר
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Quantity and taking it off: out of the way until the row is opened. */}
              <div className="reveal" data-open={isOpen}>
                <div>
                  <div className="flex items-center gap-3 pb-3 ps-10">
                    <div className="flex items-center rounded-full border">
                      <button
                        aria-label="פחות"
                        disabled={readOnly || !isOpen}
                        onClick={() => (item.quantity > 1 ? update(item, { quantity: item.quantity - 1 }) : remove(item))}
                        className="size-11 grid place-items-center text-xl rounded-full"
                      >
                        −
                      </button>
                      <span className="w-8 text-center tabular-nums font-semibold" aria-live="polite">
                        {item.quantity}
                      </span>
                      <button
                        aria-label="עוד"
                        disabled={readOnly || !isOpen}
                        onClick={() => update(item, { quantity: item.quantity + 1 })}
                        className="size-11 grid place-items-center text-xl rounded-full"
                      >
                        +
                      </button>
                    </div>
                    <button disabled={readOnly || !isOpen} onClick={() => void remove(item)} className="text-sm text-danger py-2 px-1">
                      הסרה מהרשימה
                    </button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {removed && (
        <div
          role="status"
          className="fixed z-30 inset-x-4 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+0.75rem)] md:bottom-6 mx-auto max-w-sm flex items-center justify-between gap-4 rounded-xl bg-foreground text-background px-4 py-3 text-sm shadow-lg"
        >
          <span className="truncate">הוסר: {removed.name}</span>
          <button onClick={() => void undoRemove()} className="font-semibold shrink-0 underline underline-offset-4">
            ביטול
          </button>
        </div>
      )}

      {purchased.length > 0 && (
        <details className="group mt-6 border-t pt-1">
          <summary className="flex items-center gap-2 text-muted py-3 cursor-pointer list-none">
            <svg className="transition-transform group-open:rotate-90 rtl:-scale-x-100" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
            נקנו ({purchased.length})
          </summary>
          <ul className="divide-y">
            {purchased.map((item) => (
              <li key={item.id} className="flex items-center gap-3 min-h-14 py-2 text-muted">
                <label className="shrink-0 p-1.5 -m-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked
                    aria-label={`להחזיר לרשימה: ${item.name}`}
                    disabled={readOnly}
                    onChange={() => update(item, { status: "pending" })}
                    className="peer sr-only"
                  />
                  <span className="check grid size-7 place-items-center rounded-full border-2 border-accent bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-50">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-foreground)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path className="check-tick" pathLength="1" d="m5 12.5 4.5 4.5L19 7.5" />
                    </svg>
                  </span>
                </label>
                <span className="line-through flex-1 break-words">{item.name}</span>
                {item.quantity > 1 && (
                  <span dir="ltr" className="tabular-nums text-sm">
                    ×{item.quantity}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {pending.length > 0 && <SendListButton listId={list?.id} />}

      <Link href="/history" className="inline-block mt-6 text-sm text-accent font-medium py-2">
        היסטוריה ותובנות ←
      </Link>
    </section>
  );
}
