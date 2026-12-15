import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const { offer } = vi.hoisted(() => ({ offer: vi.fn<(moment: string, options?: { onUpgraded?: () => void; force?: boolean }) => Promise<boolean>>(async () => true) }));
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ rpc }) }));
vi.mock("@/components/UpgradeSheet", () => ({ useUpgrade: () => ({ offer }) }));
const { PairPanel } = await import("./PairPanel");
const { Pair } = await import("@/app/pair/[code]/Pair");

let result: { ok: boolean; error?: string; reason?: string; replayed_scans?: number };

beforeEach(() => {
  result = { ok: true, replayed_scans: 0 };
  offer.mockClear();
  rpc.mockReset().mockImplementation(() => Promise.resolve({ data: result, error: null }));
});
afterEach(() => cleanup());

describe("PairPanel", () => {
  it("adds a device by the code typed from its card", async () => {
    const onPaired = vi.fn();
    render(<PairPanel onPaired={onPaired} />);
    fireEvent.change(screen.getByLabelText("הקוד מהכרטיס"), { target: { value: "abcd-efgh-jklm" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("claim_device_by_card", { p_code: "abcd-efgh-jklm" }));
    await waitFor(() => expect(onPaired).toHaveBeenCalled());
  });

  it("says why when the code is refused", async () => {
    result = { ok: false, error: "הקוד לא מוכר" };
    render(<PairPanel />);
    fireEvent.change(screen.getByLabelText("הקוד מהכרטיס"), { target: { value: "WRNG-WRNG-WRNG" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    expect((await screen.findByRole("alert")).textContent).toContain("הקוד לא מוכר");
    expect(screen.queryByRole("link", { name: /Plus/ })).toBeNull();
  });

  it("points to Plus when the household has no room for another scanner", async () => {
    result = { ok: false, reason: "plan_limit", error: "במנוי החינמי יש מקום לסורק אחד בבית." };
    render(<PairPanel />);
    fireEvent.change(screen.getByLabelText("הקוד מהכרטיס"), { target: { value: "ABCD-EFGH-JKLM" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    expect((await screen.findByRole("alert")).textContent).toContain("סורק אחד");
    expect(screen.getByRole("link", { name: /Plus/ }).getAttribute("href")).toBe("/plan");
  });

  it("offers Plus when there is no room, and adds the scanner once it is on", async () => {
    result = { ok: false, reason: "plan_limit", error: "במנוי החינמי יש מקום לסורק אחד בבית." };
    const onPaired = vi.fn();
    render(<PairPanel onPaired={onPaired} />);
    fireEvent.change(screen.getByLabelText("הקוד מהכרטיס"), { target: { value: "ABCD-EFGH-JKLM" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    await waitFor(() => expect(offer).toHaveBeenCalledWith("device", { onUpgraded: expect.any(Function) }));
    expect(onPaired).not.toHaveBeenCalled();

    result = { ok: true, replayed_scans: 0 };
    offer.mock.calls[0]![1]!.onUpgraded!();
    await waitFor(() => expect(onPaired).toHaveBeenCalled());
    expect(rpc).toHaveBeenLastCalledWith("claim_device_by_card", { p_code: "ABCD-EFGH-JKLM" });
  });

  it("a code that is simply wrong is not an offer", async () => {
    result = { ok: false, error: "הקוד לא מוכר" };
    render(<PairPanel />);
    fireEvent.change(screen.getByLabelText("הקוד מהכרטיס"), { target: { value: "WRNG-WRNG-WRNG" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    await screen.findByRole("alert");
    expect(offer).not.toHaveBeenCalled();
  });

  it("does nothing with an empty code", () => {
    render(<PairPanel />);
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the page the card's QR opens", () => {
  it("asks before adding, rather than adding on arrival", async () => {
    render(<Pair code="ABCD-EFGH-JKLM" />);
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "הוספה לבית שלי" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("claim_device_by_card", { p_code: "ABCD-EFGH-JKLM" }));
    expect(await screen.findByText("הסורק נוסף ✓")).toBeTruthy();
  });

  it("points to Plus when the household has no room for it", async () => {
    result = { ok: false, reason: "plan_limit", error: "במנוי החינמי יש מקום לסורק אחד בבית." };
    render(<Pair code="ABCD-EFGH-JKLM" />);
    fireEvent.click(screen.getByRole("button", { name: "הוספה לבית שלי" }));
    expect((await screen.findByRole("alert")).textContent).toContain("סורק אחד");
    expect(screen.getByRole("link", { name: /Plus/ }).getAttribute("href")).toBe("/plan");
  });

  it("offers Plus too, and adds the scanner once it is on", async () => {
    result = { ok: false, reason: "plan_limit", error: "במנוי החינמי יש מקום לסורק אחד בבית." };
    render(<Pair code="ABCD-EFGH-JKLM" />);
    fireEvent.click(screen.getByRole("button", { name: "הוספה לבית שלי" }));
    await waitFor(() => expect(offer).toHaveBeenCalledWith("device", { onUpgraded: expect.any(Function) }));

    result = { ok: true, replayed_scans: 0 };
    offer.mock.calls[0]![1]!.onUpgraded!();
    expect(await screen.findByText("הסורק נוסף ✓")).toBeTruthy();
  });
});
