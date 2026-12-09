import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let role: string;
const listQueries: Record<string, unknown>[] = [];
const items = [{ id: "i1", list_id: "l1", barcode: null, name: "חלב", quantity: 1, unit: null, status: "pending", identified: true, note: null, created_at: "2026-12-10T09:00:00Z", updated_at: "2026-12-10T10:00:00Z" }];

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
      return resolve({ data: [{ id: "l1", name: "רשימת קניות", household_id: "h-current" }], error: null });
    }
    return resolve({ data: items, error: null });
  };
  return chain;
};
const channel = { on: () => channel, subscribe: () => channel };
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    rpc: async (name: string) => ({ data: name === "my_current_household" ? "h-current" : role, error: null }),
    from: (table: string) => query(table),
    channel: () => channel,
    removeChannel: async () => {},
  }),
}));
const { ShoppingList } = await import("./ShoppingList");

beforeEach(() => {
  role = "member";
  listQueries.length = 0;
  updates.length = 0;
});
afterEach(() => cleanup());

describe("ShoppingList and the household", () => {
  it("shows the current household's list, asked for by its id", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    expect(listQueries[0]).toMatchObject({ household_id: "h-current", is_active: true });
  });

  it("lets a member add and change items", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    expect(screen.getByPlaceholderText("להוסיף ידנית, למשל עגבניות")).toBeTruthy();
    expect((screen.getByLabelText("עוד") as HTMLButtonElement).disabled).toBe(false);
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
  });

  it("says it is loading, not that the list is empty, before the first answer", () => {
    render(<ShoppingList />);
    expect(screen.getByText("טוען…")).toBeTruthy();
    expect(screen.queryByText("הרשימה ריקה")).toBeNull();
  });

  it("lets a removed item come back", async () => {
    render(<ShoppingList />);
    await screen.findByText("חלב");
    fireEvent.click(screen.getByLabelText("פחות")); // quantity 1: removes it
    expect(await screen.findByText("הוסר: חלב")).toBeTruthy();
    fireEvent.click(screen.getByText("ביטול"));
    await waitFor(() => expect(updates).toEqual([{ status: "removed" }, { status: "pending" }]));
  });
});
