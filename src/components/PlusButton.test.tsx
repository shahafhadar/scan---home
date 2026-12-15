import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const { offer } = vi.hoisted(() => ({
  offer: vi.fn<(moment: string, options?: { onUpgraded?: () => void; force?: boolean }) => Promise<boolean>>(async () => true),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("@/components/UpgradeSheet", () => ({ useUpgrade: () => ({ offer }) }));
const { PlusButton } = await import("./PlusButton");

beforeEach(() => {
  push.mockClear();
  offer.mockClear();
  offer.mockResolvedValue(true);
});
afterEach(() => cleanup());

describe("PlusButton", () => {
  it("opens the offer for a person who asked, without waiting between offers", async () => {
    const onUpgraded = vi.fn();
    render(<PlusButton moment="history" onUpgraded={onUpgraded} />);
    fireEvent.click(screen.getByRole("button", { name: "מה יש ב־Plus ←" }));
    await waitFor(() => expect(offer).toHaveBeenCalledWith("history", { force: true, onUpgraded }));
    expect(push).not.toHaveBeenCalled();
  });

  it("when there is nothing to offer (on Plus, or the trial is spent), goes to the plan page", async () => {
    offer.mockResolvedValue(false);
    render(<PlusButton moment="sms">רוצים עוד? ←</PlusButton>);
    fireEvent.click(screen.getByRole("button", { name: "רוצים עוד? ←" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/plan"));
  });
});
