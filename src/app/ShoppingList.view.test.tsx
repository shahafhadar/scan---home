import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let role: string;
const { offer } = vi.hoisted(() => ({
  offer: vi.fn<(moment: string, options?: { onUpgraded?: () => void; force?: boolean }) => Promise<boolean>>(async () => true),
}));
vi.mock("@/components/UpgradeSheet", () => ({ useUpgrade: () => ({ offer }) }));
const listQueries: Record<string, unknown>[] = [];
const itemQueries: Record<string, unknown>[] = [];
const item = (id: string, list_id: string, name: string, barcode: string | null = null) => ({ id, list_id, barcode, name, quantity: 1, unit: null, status: "pending", identified: true, note: null, created_at: "2026-12-10T09:00:00Z", updated_at: "2026-12-10T10:00:00Z" });
const items = [item("i1", "l1", "חלב"), item("i2", "l2", "שמפו")];
const list = (id: string, name: string, is_active = false, archived_at: string | null = null) => ({ id, name, household_id: "h-current", is_active, archived_at });
let lists: ReturnType<typeof list>[];
const rpc = vi.fn();
let rpcError: { message: string } | null;

const updates: Record<string, unknown>[] = [];
const query = (table: string) => {
  const filters: Record<string, unknown> = {};
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "is", "limit", "neq", "order"]) chain[m] = () => chain;
  chain.update = (patch: Record<string, unknown>) => {
    updates.push(patch);
    return chain;
  };
  chain.eq = (column: string, value: unknown) => {
    filters[column] = value;
    return chain;
  };
  chain.then = (resolve: (v: unknown) => void) => {
    if (table === "lists") {
      listQueries.push(filters);
      return resolve({ data: lists, error: null });
    }
    itemQueries.push(filters);
    return resolve({ data: items.filter((i) => i.list_id === filters.list_id), error: null });
  };
  return chain;
};
const channel = { on: () => channel, subscribe: () => channel };
// One client for every call, as in the app: a new object per render made the
// component reload forever, which hid whatever a test did to the list.
vi.mock("@/lib/supabase/client", () => {
  const client = {
    rpc: async (name: string, args?: Record<string, unknown>) => {
      if (name === "my_current_household") return { data: "h-current", error: null };
      if (name === "my_role_in") return { data: role, error: null };
      if (name === "my_plan") return { data: null, error: null };
      rpc(name, args);
      return { data: rpcError ? null : "l-new", error: rpcError };
    },
    from: (table: string) => query(table),
    channel: () => channel,
    removeChannel: async () => {},
  };
  return { supabaseBrowser: () => client };
});
const { ShoppingList } = await import("./ShoppingList");

beforeEach(() => {
  role = "member";
  listQueries.length = 0;
  itemQueries.length = 0;
  updates.length = 0;
  lists = [list("l1", "רשימת קניות", true)];
  rpc.mockReset();
  offer.mockClear();
  rpcError = null;
  window.localStorage.clear();
});
afterEach(() => cleanup());

describe("ShoppingList and the household", () => {
  it("shows the current household's list, asked for by its id", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    expect(listQueries[0]).toEqual({ household_id: "h-current" });
    expect(itemQueries[0]).toMatchObject({ list_id: "l1" });
  });

  it("lets a member add and change items", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    expect(screen.getByPlaceholderText("להוסיף ידנית, למשל עגבניות")).toBeTruthy();
    // The quantity is out of the way until the row is opened.
    expect((screen.getByLabelText("עוד") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("חלב"));
    expect(screen.getByRole("button", { name: /חלב/, expanded: true })).toBeTruthy();
    expect((screen.getByLabelText("עוד") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByLabelText("עוד"));
    await waitFor(() => expect(updates).toEqual([{ quantity: 2 }]));
  });

  it("opens one row at a time, and a second tap closes it", async () => {
    lists = [list("l1", "רשימת קניות", true)];
    render(<ShoppingList />);
    await screen.findByText("חלב");
    const row = screen.getByRole("button", { name: /חלב/ });
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect((screen.getByLabelText("עוד") as HTMLButtonElement).disabled).toBe(true);
  });

  it("says when each item reached the list, and whether a scanner or a person added it", async () => {
    // The fixture's milk was typed in (no barcode); the yogurt was scanned.
    items.push(item("i3", "l1", "יוגורט", "7290000000001"));
    try {
      render(<ShoppingList />);
      await screen.findByText("יוגורט");
      expect(screen.getAllByText(/^נוסף /)).toHaveLength(1);
      expect(screen.getAllByText(/^נסרק /)).toHaveLength(1);
    } finally {
      items.pop();
    }
  });

  it("ticking an item answers in place, then moves it to what was bought", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByLabelText("נקנה: חלב"));
    // Struck through where it was, and saved at once.
    expect((screen.getByLabelText("נקנה: חלב") as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect(updates).toEqual([{ status: "purchased" }]));
    // After a moment the row has folded away.
    await waitFor(() => expect(screen.queryByLabelText("נקנה: חלב")).toBeNull(), { timeout: 2000 });
  });

  it("shows a viewer the list without the controls to change it", async () => {
    role = "viewer";
    render(<ShoppingList />);
    await screen.findByText("חלב");
    await waitFor(() => expect(screen.getByText(/צפייה בלבד/)).toBeTruthy());
    expect(screen.queryByPlaceholderText("להוסיף ידנית, למשל עגבניות")).toBeNull();
    expect((screen.getByLabelText("עוד") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("פחות") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("נקנה: חלב") as HTMLInputElement).disabled).toBe(true);
    // A viewer cannot open a row to change it.
    expect((screen.getByRole("button", { name: /חלב/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says it is loading, not that the list is empty, before the first answer", () => {
    render(<ShoppingList />);
    expect(screen.getByText("טוען…")).toBeTruthy();
    expect(screen.queryByText("הרשימה ריקה")).toBeNull();
  });

  it("lets a removed item come back", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByText("חלב"));
    fireEvent.click(screen.getByLabelText("פחות")); // quantity 1: removes it
    expect(await screen.findByText("הוסר: חלב")).toBeTruthy();
    fireEvent.click(screen.getByText("ביטול"));
    await waitFor(() => expect(updates).toEqual([{ status: "removed" }, { status: "pending" }]));
  });
});

describe("several lists", () => {
  it("one list: no switcher, just a way to add another", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByRole("button", { name: "+ רשימה נוספת" })).toBeTruthy();
  });

  it("opens the main list, switches to another, and remembers it", async () => {
    lists = [list("l1", "רשימת קניות", true), list("l2", "פארם")];
    render(<ShoppingList />);
    await screen.findByText("חלב");
    expect(screen.getByRole("button", { name: "רשימת קניות" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "פארם" }));
    expect(await screen.findByText("שמפו")).toBeTruthy();
    expect(screen.queryByText("חלב")).toBeNull();
    expect(window.localStorage.getItem("scan-home:list:h-current")).toBe("l2");

    // Next time, the same list opens.
    cleanup();
    render(<ShoppingList />);
    expect(await screen.findByText("שמפו")).toBeTruthy();
  });

  it("a remembered list that was archived gives way to the main list", async () => {
    window.localStorage.setItem("scan-home:list:h-current", "l2");
    lists = [list("l1", "רשימת קניות", true), list("l2", "פארם", false, "2026-12-14T10:00:00Z")];
    render(<ShoppingList />);
    expect(await screen.findByText("חלב")).toBeTruthy();
  });

  it("making a list opens it", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByRole("button", { name: "+ רשימה נוספת" }));
    fireEvent.change(screen.getByLabelText("רשימה חדשה"), { target: { value: "לשבת" } });
    lists = [list("l1", "רשימת קניות", true), list("l-new", "לשבת")];
    fireEvent.click(screen.getByRole("button", { name: "יצירה" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_list", { p_household_id: "h-current", p_name: "לשבת" }));
    await waitFor(() => expect(itemQueries.at(-1)).toMatchObject({ list_id: "l-new" }));
  });

  it("when the plan has no room, says so and points to Plus", async () => {
    rpcError = { message: "plan_limit" };
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByRole("button", { name: "+ רשימה נוספת" }));
    fireEvent.change(screen.getByLabelText("רשימה חדשה"), { target: { value: "לשבת" } });
    fireEvent.click(screen.getByRole("button", { name: "יצירה" }));
    expect((await screen.findByRole("alert")).textContent).toContain("אין מקום לעוד רשימה");
    expect(screen.getByRole("link", { name: /Plus/ }).getAttribute("href")).toBe("/plan");
  });

  it("offers Plus when the plan has no room, and makes the list once it is on", async () => {
    rpcError = { message: "plan_limit" };
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByRole("button", { name: "+ רשימה נוספת" }));
    fireEvent.change(screen.getByLabelText("רשימה חדשה"), { target: { value: "לשבת" } });
    fireEvent.click(screen.getByRole("button", { name: "יצירה" }));
    await waitFor(() => expect(offer).toHaveBeenCalledWith("list", { onUpgraded: expect.any(Function) }));

    // Plus started: the list that was refused is made, with the name that was typed.
    rpcError = null;
    rpc.mockClear();
    offer.mock.calls[0]![1]!.onUpgraded!();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("create_list", { p_household_id: "h-current", p_name: "לשבת" }));
  });

  it("offers Plus when bringing a list back finds no room, and brings it back once it is on", async () => {
    lists = [list("l1", "רשימת קניות", true), list("l2", "פארם", false, "2026-12-01T00:00:00Z")];
    rpcError = { message: "plan_limit" };
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByRole("button", { name: "+ רשימה נוספת" }));
    fireEvent.click(screen.getByRole("button", { name: "החזרה" }));
    await waitFor(() => expect(offer).toHaveBeenCalledWith("list", { onUpgraded: expect.any(Function) }));

    rpcError = null;
    rpc.mockClear();
    offer.mock.calls[0]![1]!.onUpgraded!();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("restore_list", { p_list_id: "l2" }));
  });

  it("a refusal that is not about the plan is not an offer", async () => {
    rpcError = { message: "boom" };
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByRole("button", { name: "+ רשימה נוספת" }));
    fireEvent.change(screen.getByLabelText("רשימה חדשה"), { target: { value: "לשבת" } });
    fireEvent.click(screen.getByRole("button", { name: "יצירה" }));
    await screen.findByRole("alert");
    expect(offer).not.toHaveBeenCalled();
  });

  it("archives only on the second tap, and never offers to archive the only list", async () => {
    lists = [list("l1", "רשימת קניות", true), list("l2", "פארם")];
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByRole("button", { name: "ניהול רשימות" }));
    fireEvent.click(screen.getByRole("button", { name: "העברה לארכיון" }));
    expect(rpc).not.toHaveBeenCalledWith("archive_list", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: /לאשר העברה לארכיון/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("archive_list", { p_list_id: "l1" }));

    cleanup();
    lists = [list("l1", "רשימת קניות", true)];
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByRole("button", { name: "+ רשימה נוספת" }));
    expect(screen.queryByRole("button", { name: "העברה לארכיון" })).toBeNull();
  });

  it("makes another list the main one, and brings back an archived list", async () => {
    lists = [list("l1", "רשימת קניות", true), list("l2", "פארם"), list("l3", "ישנה", false, "2026-12-01T00:00:00Z")];
    window.localStorage.setItem("scan-home:list:h-current", "l2");
    render(<ShoppingList />);
    await screen.findByText("שמפו");
    fireEvent.click(screen.getByRole("button", { name: "ניהול רשימות" }));
    fireEvent.click(screen.getByRole("button", { name: /להפוך לרשימה הראשית/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("set_active_list", { p_list_id: "l2" }));
    fireEvent.click(screen.getByRole("button", { name: "החזרה" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("restore_list", { p_list_id: "l3" }));
  });

  it("a viewer can switch lists but not change them", async () => {
    role = "viewer";
    lists = [list("l1", "רשימת קניות", true), list("l2", "פארם")];
    render(<ShoppingList />);
    await screen.findByText("חלב");
    await waitFor(() => expect(screen.getByText(/צפייה בלבד/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: "ניהול רשימות" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "פארם" }));
    expect(await screen.findByText("שמפו")).toBeTruthy();
  });
});
