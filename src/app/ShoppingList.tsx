"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TrialBanner } from "@/components/TrialBanner";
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

  return (
    <section className="pb-20 md:pb-0">
      <header className="flex items-baseline gap-2 mb-4">
        <h1 className="text-2xl font-bold">{list?.name ?? "רשימת קניות"}</h1>
        {pending.length > 0 && <span className="text-sm text-muted">{pending.length} פריטים</span>}
        <span
          className={`text-xs ms-auto rounded-full px-2 py-0.5 ${live ? "bg-accent-soft text-accent" : "bg-border text-muted"}`}
          title={live ? "סריקות מופיעות כאן מיד" : "מתחבר מחדש…"}
        >
          {live ? "● חי" : "○ מתחבר"}
        </span>
      </header>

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
        <button
          role="alert"
          className="mb-3 w-full text-start text-danger text-sm rounded-xl bg-surface border p-3"
          onClick={() => setError(null)}
        >
          {error}
        </button>
      )}

      {removed && (
        <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-surface border p-3 text-sm">
          <span className="truncate">הוסר: {removed.name}</span>
          <button onClick={() => void undoRemove()} className="text-accent font-medium shrink-0">
            ביטול
          </button>
        </div>
      )}

      {readOnly && (
        <p className="mb-3 text-sm text-muted rounded-xl bg-surface border p-3">צפייה בלבד: אפשר לראות את הרשימה, לא לשנות אותה.</p>
      )}

      {/* Adding by hand: on a phone it sits above the tab bar, where a thumb
          reaches in a shop; on a computer it is simply the first line of the list. */}
      {!readOnly && (
      <form
        onSubmit={add}
        className="fixed inset-x-0 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] z-10 border-t bg-surface/95 backdrop-blur py-3 md:static md:z-auto md:border-0 md:bg-transparent md:backdrop-blur-none md:py-0 md:mb-4"
      >
        <div className="mx-auto max-w-lg md:max-w-none px-4 md:px-0 flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            aria-label="הוספת פריט לרשימה"
            placeholder="להוסיף ידנית, למשל עגבניות"
            enterKeyHint="send"
            className="flex-1 min-w-0 border rounded-xl px-3 py-3 bg-background md:bg-surface focus:outline-2 focus:outline-accent"
          />
          <button className="rounded-xl bg-accent text-accent-foreground px-5 font-medium">הוספה</button>
        </div>
      </form>
      )}

      {!loaded && <p className="text-muted mb-3">טוען…</p>}

      {loaded && pending.length === 0 && (
        <div className="rounded-2xl bg-surface border p-8 text-center shadow-sm">
          <div className="text-4xl mb-2" aria-hidden="true">🛒</div>
          <p className="font-medium">הרשימה ריקה</p>
          <p className="text-sm text-muted mt-1">סורקים מוצר שנגמר, והוא מופיע כאן.</p>
          <a href="/setup" className="inline-block mt-4 text-sm text-accent font-medium">
            עוד אין סורק? להגדרת סורק חדש ←
          </a>
        </div>
      )}
      <ul className="rounded-2xl bg-surface border shadow-sm divide-y overflow-hidden">
        {pending.map((item) => (
          <li key={item.id} className="flex items-center gap-3 min-h-16 px-3 py-2">
            <label className="p-2 -m-2">
              <input
                type="checkbox"
                aria-label={`נקנה: ${item.name}`}
                disabled={readOnly}
                onChange={() => update(item, { status: "purchased" })}
                className="size-6 accent-[var(--accent)] rounded-full"
              />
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
                    className="flex-1 min-w-0 border rounded-lg px-2 py-1.5 bg-background"
                  />
                  <button className="rounded-lg bg-accent text-accent-foreground px-3">שמירה</button>
                </form>
              ) : (
                <>
                  <div className={`truncate font-medium ${item.identified ? "" : "text-muted"}`}>{item.name}</div>
                  {!item.identified && !readOnly && (
                    <button
                      onClick={() => {
                        setNameDraft("");
                        setNaming(item.id);
                      }}
                      className="text-xs text-accent font-medium py-1"
                    >
                      + לתת שם למוצר
                    </button>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center gap-1 rounded-full bg-background p-1">
              <button
                aria-label="פחות"
                disabled={readOnly}
                onClick={() => (item.quantity > 1 ? update(item, { quantity: item.quantity - 1 }) : remove(item))}
                className="size-9 rounded-full bg-surface border text-lg"
              >
                −
              </button>
              <span className="w-6 text-center tabular-nums font-medium">{item.quantity}</span>
              <button aria-label="עוד" disabled={readOnly} onClick={() => update(item, { quantity: item.quantity + 1 })} className="size-9 rounded-full bg-surface border text-lg">
                +
              </button>
            </div>
          </li>
        ))}
      </ul>

      {pending.length > 0 && <SendListButton listId={list?.id} />}

      {purchased.length > 0 && (
        <details className="mt-6">
          <summary className="text-muted py-2 cursor-pointer">נקנו ({purchased.length})</summary>
          <ul className="rounded-2xl bg-surface border divide-y overflow-hidden mt-2">
            {purchased.map((item) => (
              <li key={item.id} className="flex items-center gap-3 min-h-12 px-3 py-2 text-muted">
                <label className="p-2 -m-2">
                  <input
                    type="checkbox"
                    checked
                    aria-label={`להחזיר לרשימה: ${item.name}`}
                    disabled={readOnly}
                    onChange={() => update(item, { status: "pending" })}
                    className="size-6 accent-[var(--accent)]"
                  />
                </label>
                <span className="line-through flex-1 truncate">{item.name}</span>
                <span className="tabular-nums">{item.quantity}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Link href="/history" className="block mt-6 text-sm text-accent py-2">
        היסטוריה ותובנות ←
      </Link>
    </section>
  );
}
