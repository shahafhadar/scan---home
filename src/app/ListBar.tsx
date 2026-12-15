"use client";
import { useState } from "react";
import { PlusLink } from "@/components/PlusLink";
import { useUpgrade } from "@/components/UpgradeSheet";
import { supabaseBrowser } from "@/lib/supabase/client";

export type ListRow = { id: string; name: string; household_id: string; is_active: boolean; archived_at: string | null };

/** What a refusal from the list functions means, in everyday words. */
const refusal = (message: string | undefined, fallback: string): { text: string; plus?: boolean } => {
  if (message === "plan_limit")
    return { text: "במנוי של הבית אין מקום לעוד רשימה פתוחה. אפשר להעביר רשימה לארכיון כדי לפנות מקום.", plus: true };
  if (message === "last_list") return { text: "זו הרשימה הפתוחה היחידה, והיא נשארת." };
  return { text: fallback };
};

/**
 * The household's lists: which one is on screen, and -- for owners and
 * members -- making, renaming, the main list, archiving and bringing back.
 * The database decides what is allowed (20261214000002_multiple_lists); this
 * only asks and says why not.
 */
export function ListBar({
  lists,
  currentId,
  householdId,
  readOnly,
  onChoose,
  onChanged,
}: {
  /** Every list of the household, archived ones too. */
  lists: ListRow[];
  currentId: string;
  householdId: string;
  readOnly: boolean;
  onChoose: (id: string) => void;
  /** Something changed: read the lists again. */
  onChanged: () => void;
}) {
  const supabase = supabaseBrowser();
  const [managing, setManaging] = useState(false);
  const [newName, setNewName] = useState("");
  const [rename, setRename] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [problem, setProblem] = useState<{ text: string; plus?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const { offer } = useUpgrade();

  const open = lists.filter((l) => !l.archived_at);
  const archived = lists.filter((l) => l.archived_at);
  const current = open.find((l) => l.id === currentId);

  /**
   * Runs one change; on success reads the lists again, on failure says why.
   * A plan with no room for one more list offers Plus, and `again` is what to
   * do once it is on.
   */
  const run = async (
    call: PromiseLike<{ data: unknown; error: { message?: string } | null }>,
    fallback: string,
    again?: () => void,
  ) => {
    setBusy(true);
    setProblem(null);
    const { data, error } = await call;
    setBusy(false);
    if (error) {
      setProblem(refusal(error.message, fallback));
      if (error.message === "plan_limit") void offer("list", { onUpgraded: again });
      return null;
    }
    onChanged();
    return data ?? true;
  };

  const createNamed = async (name: string) => {
    const id = await run(
      supabase.rpc("create_list", { p_household_id: householdId, p_name: name }),
      "יצירת הרשימה נכשלה",
      () => void createNamed(name),
    );
    if (typeof id === "string") {
      setNewName("");
      onChoose(id);
    }
  };

  const create = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (name) void createNamed(name);
  };

  const restore = (id: string) =>
    run(supabase.rpc("restore_list", { p_list_id: id }), "ההחזרה נכשלה", () => void restore(id));

  const saveName = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!current || !rename?.trim()) return;
    if (await run(supabase.rpc("rename_list", { p_list_id: current.id, p_name: rename }), "שינוי השם נכשל")) setRename(null);
  };

  const archive = async () => {
    if (!current) return;
    if (!confirmArchive) {
      setConfirmArchive(true);
      return;
    }
    setConfirmArchive(false);
    await run(supabase.rpc("archive_list", { p_list_id: current.id }), "ההעברה לארכיון נכשלה");
  };

  return (
    <div className="mb-4 flex flex-col gap-2">
      <div className="flex items-center gap-2 overflow-x-auto -mx-1 px-1 pb-1">
        {open.length > 1 &&
          open.map((l) => (
            <button
              key={l.id}
              aria-pressed={l.id === currentId}
              onClick={() => onChoose(l.id)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-sm whitespace-nowrap ${
                l.id === currentId ? "bg-accent text-accent-foreground border-accent font-medium" : "bg-surface"
              }`}
            >
              {l.name}
            </button>
          ))}
        {!readOnly && (
          <button
            onClick={() => {
              setManaging((m) => !m);
              setProblem(null);
              setConfirmArchive(false);
            }}
            aria-expanded={managing}
            className="shrink-0 rounded-full border border-dashed px-3 py-1.5 text-sm text-muted whitespace-nowrap"
          >
            {managing ? "סגירה" : open.length > 1 ? "ניהול רשימות" : "+ רשימה נוספת"}
          </button>
        )}
      </div>

      {managing && !readOnly && (
        <div className="rounded-2xl bg-surface border p-4 shadow-sm flex flex-col gap-4 text-sm">
          <form onSubmit={create} className="flex flex-col gap-1.5">
            <label htmlFor="new-list" className="font-medium">
              רשימה חדשה
            </label>
            <div className="flex gap-2">
              <input
                id="new-list"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={40}
                placeholder="למשל: פארם, לשבת, לבית הקיץ"
                className="flex-1 min-w-0 border rounded-lg px-3 py-2 bg-background text-base"
              />
              <button disabled={busy} className="rounded-lg bg-accent text-accent-foreground px-4 font-medium disabled:opacity-60">
                יצירה
              </button>
            </div>
          </form>

          {current && (
            <div className="flex flex-col gap-2 border-t pt-3">
              <p className="font-medium">הרשימה שמוצגת: {current.name}</p>
              {rename === null ? (
                <button onClick={() => setRename(current.name)} className="self-start text-accent">
                  שינוי שם
                </button>
              ) : (
                <form onSubmit={saveName} className="flex gap-2">
                  <input
                    aria-label="השם החדש של הרשימה"
                    autoFocus
                    value={rename}
                    onChange={(e) => setRename(e.target.value)}
                    maxLength={40}
                    className="flex-1 min-w-0 border rounded-lg px-3 py-2 bg-background text-base"
                  />
                  <button disabled={busy} className="rounded-lg bg-accent text-accent-foreground px-4 font-medium">
                    שמירה
                  </button>
                </form>
              )}
              {current.is_active ? (
                <p className="text-muted">זו הרשימה הראשית: סריקות נכנסות אליה, אלא אם לסורק נבחרה רשימה אחרת.</p>
              ) : (
                <button
                  disabled={busy}
                  onClick={() => void run(supabase.rpc("set_active_list", { p_list_id: current.id }), "השינוי נכשל")}
                  className="self-start text-accent"
                >
                  להפוך לרשימה הראשית (סריקות ייכנסו אליה)
                </button>
              )}
              {open.length > 1 && (
                <button disabled={busy} onClick={() => void archive()} className="self-start text-danger">
                  {confirmArchive ? "לאשר העברה לארכיון? הפריטים נשמרים" : "העברה לארכיון"}
                </button>
              )}
            </div>
          )}

          {archived.length > 0 && (
            <div className="flex flex-col gap-2 border-t pt-3">
              <p className="font-medium">בארכיון</p>
              <ul className="flex flex-col gap-1.5">
                {archived.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-3">
                    <span className="truncate text-muted">{l.name}</span>
                    <button
                      disabled={busy}
                      onClick={() => void restore(l.id)}
                      className="text-accent shrink-0"
                    >
                      החזרה
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {problem && (
            <p role="alert" className="text-danger">
              {problem.text} {problem.plus && <PlusLink />}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
