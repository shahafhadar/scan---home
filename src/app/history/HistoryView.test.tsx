import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryPage, HistoryScan, Insights } from "@/lib/history";

const rpc = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
let next: { data: HistoryPage | null; error: { message: string } | null };

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    rpc: (name: string, args?: unknown) => {
      rpc(name, args);
      return Promise.resolve(next);
    },
  }),
}));
const { HistoryView } = await import("./HistoryView");

const HOUR = 3_600_000;
const scan = (over: Partial<HistoryScan> = {}): HistoryScan => ({
  scan_id: "s1",
  scanned_at: new Date().toISOString(),
  barcode: "7290000000001",
  quantity: 1,
  name: "חלב",
  identified: true,
  list_name: "רשימת קניות",
  device_name: "מטבח",
  ...over,
});
const page = (over: Partial<HistoryPage> = {}): HistoryPage => ({ since: null, older: null, more: false, scans: [scan()], ...over });
const thirtyDaysAgo = () => new Date(Date.now() - 30 * 24 * HOUR).toISOString();

const plusInsights: Insights = {
  available: true,
  scans: 12,
  products: 3,
  top: [
    { name: "חלב", barcode: "1", days: 5, every_days: 7, last_day: "2026-12-01" },
    { name: "לחם", barcode: "2", days: 1, every_days: null, last_day: "2026-12-10" },
  ],
  running_out: [{ name: "חלב", barcode: "1", every_days: 7, last_day: "2026-12-08", due_day: "2026-12-15" }],
  months: [
    { month: "2026-11", scans: 4 },
    { month: "2026-12", scans: 8 },
  ],
};

beforeEach(() => {
  rpc.mockReset();
  next = { data: page(), error: null };
});
afterEach(() => cleanup());

describe("HistoryView", () => {
  it("shows what was scanned, by day, with the scanner", () => {
    render(<HistoryView householdId="h1" first={page()} insights={{ available: false }} />);
    expect(screen.getByText("היום")).toBeTruthy();
    expect(screen.getByText("חלב")).toBeTruthy();
    expect(screen.getByText("מטבח")).toBeTruthy();
    // One list: its name says nothing.
    expect(screen.queryByText(/רשימת קניות/)).toBeNull();
  });

  it("names the list when the household scanned into more than one", () => {
    const first = page({ scans: [scan(), scan({ scan_id: "s2", name: "שמפו", list_name: "פארם" })] });
    render(<HistoryView householdId="h1" first={first} insights={null} />);
    expect(screen.getByText("פארם · מטבח")).toBeTruthy();
    expect(screen.getByText("רשימת קניות · מטבח")).toBeTruthy();
  });

  it("a free household is told how far back it sees, and what Plus adds", () => {
    render(<HistoryView householdId="h1" first={page({ since: thirtyDaysAgo() })} insights={{ available: false }} />);
    expect(screen.getByText(/כאן רואים 30 יום אחורה/)).toBeTruthy();
    expect(screen.getByText(/ב־Plus: מה נקנה הכי הרבה/)).toBeTruthy();
    // Two ways to ask what Plus is: under the scans, and on the locked insights.
    expect(screen.getAllByRole("button", { name: /Plus/ })).toHaveLength(2);
  });

  it("says how many older scans the window hides", () => {
    render(<HistoryView householdId="h1" first={page({ since: thirtyDaysAgo(), older: 12 })} insights={null} />);
    expect(screen.getByText(/יש עוד 12 סריקות ישנות יותר\. כאן רואים 30 יום אחורה/)).toBeTruthy();
    cleanup();
    render(<HistoryView householdId="h1" first={page({ since: thirtyDaysAgo(), older: 1 })} insights={null} />);
    expect(screen.getByText(/יש עוד סריקה אחת ישנה יותר/)).toBeTruthy();
    cleanup();
    render(<HistoryView householdId="h1" first={page({ since: thirtyDaysAgo(), older: 0 })} insights={null} />);
    expect(screen.queryByText(/יש עוד/)).toBeNull();
  });

  it("nothing scanned yet: says so, in the plan's window", () => {
    render(<HistoryView householdId="h1" first={page({ since: thirtyDaysAgo(), scans: [] })} insights={null} />);
    expect(screen.getByText("לא נסרק כלום ב־30 הימים האחרונים.")).toBeTruthy();
    cleanup();
    render(<HistoryView householdId="h1" first={page({ scans: [] })} insights={null} />);
    expect(screen.getByText("עוד לא נסרק כלום.")).toBeTruthy();
  });

  it("loads the next page from where this one ended", async () => {
    const last = scan({ scan_id: "s9", scanned_at: new Date(Date.now() - HOUR).toISOString() });
    next = { data: page({ scans: [scan({ scan_id: "s10", name: "ביצים", scanned_at: new Date(Date.now() - 2 * HOUR).toISOString() })] }), error: null };
    render(<HistoryView householdId="h1" first={page({ more: true, scans: [last] })} insights={null} />);
    fireEvent.click(screen.getByRole("button", { name: "עוד" }));
    await waitFor(() => expect(screen.getByText("ביצים")).toBeTruthy());
    expect(rpc).toHaveBeenCalledWith("household_history", {
      p_household_id: "h1",
      p_before: last.scanned_at,
      p_before_id: "s9",
    });
    // That was the last page.
    expect(screen.queryByRole("button", { name: "עוד" })).toBeNull();
  });

  it("a failed load says so and keeps what is shown", async () => {
    next = { data: null, error: { message: "boom" } };
    render(<HistoryView householdId="h1" first={page({ more: true })} insights={null} />);
    fireEvent.click(screen.getByRole("button", { name: "עוד" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("הטעינה נכשלה"));
    expect(screen.getByText("חלב")).toBeTruthy();
    expect(screen.getByRole("button", { name: "עוד" })).toBeTruthy();
  });

  it("Plus: what is running out, what is bought most, and scans per month", () => {
    render(<HistoryView householdId="h1" first={page()} insights={plusInsights} />);
    expect(screen.getByText("כנראה נגמר בקרוב")).toBeTruthy();
    expect(screen.getByText(/בדרך כלל כל 7 ימים/)).toBeTruthy();
    expect(screen.getByText("הכי נקנים")).toBeTruthy();
    expect(screen.getByText("5 פעמים · כל 7 ימים")).toBeTruthy();
    expect(screen.getByText("פעם אחת")).toBeTruthy();
    expect(screen.getByText("סריקות בחודש")).toBeTruthy();
    expect(screen.getByText("8")).toBeTruthy();
    // No window, so no Plus pitch.
    expect(screen.queryByText(/כאן רואים/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Plus/ })).toBeNull();
  });

  it("Plus with nothing scanned yet: insights wait for scans", () => {
    const empty: Insights = { available: true, scans: 0, products: 0, top: [], running_out: [], months: [] };
    render(<HistoryView householdId="h1" first={page({ scans: [] })} insights={empty} />);
    expect(screen.getByText("התובנות יופיעו אחרי כמה סריקות.")).toBeTruthy();
    expect(screen.queryByText("הכי נקנים")).toBeNull();
  });

  it("the history could not be read", () => {
    render(<HistoryView householdId="h1" first={null} insights={null} />);
    expect(screen.getByText("טעינת ההיסטוריה נכשלה.")).toBeTruthy();
  });
});
