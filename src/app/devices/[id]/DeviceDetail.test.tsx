import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh: vi.fn() }) }));

let device: Record<string, unknown> | null;
let role: string | null;
let lists: { id: string; name: string; is_active: boolean }[];
const rpc = vi.fn();
const updateMock = vi.fn();

const table = (name: string) => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.is = () => chain;
  chain.order = () => chain;
  if (name === "lists") chain.then = (resolve: (v: unknown) => void) => resolve({ data: lists, error: null });
  chain.maybeSingle = () => Promise.resolve({ data: device, error: null });
  chain.update = (patch: unknown) => {
    updateMock(patch);
    return { eq: () => Promise.resolve({ error: null }) };
  };
  return chain;
};

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    from: (name: string) => table(name),
    rpc: (name: string, args?: unknown) => {
      rpc(name, args);
      if (name === "my_role_in") return Promise.resolve({ data: role, error: null });
      return Promise.resolve({ data: "cmd-1", error: null });
    },
  }),
}));
const { DeviceDetail, updateStatus } = await import("./DeviceDetail");

beforeEach(() => {
  replace.mockReset();
  rpc.mockReset();
  updateMock.mockReset();
  device = {
    id: "d1",
    serial: "SC-TEST-1",
    name: "מטבח",
    household_id: "h1",
    status: "active",
    firmware_version: "1.0",
    last_seen_at: new Date().toISOString(),
    last_rssi: -50,
    scanner_attached: true,
    safe_mode: false,
    ota_state: null,
    ota_target_version: null,
    ota_rejected_version: null,
    target_list_id: null,
  };
  role = "owner";
  lists = [{ id: "l1", name: "רשימת קניות", is_active: true }];
});
afterEach(() => cleanup());

describe("update status", () => {
  const base = { firmware_version: "1.3.0", ota_target_version: null, ota_rejected_version: null };

  it("says nothing for firmware that does not report it", () => {
    expect(updateStatus({ ...base, ota_state: null })).toBeNull();
  });

  it("describes each state in a sentence", () => {
    expect(updateStatus({ ...base, ota_state: "idle" })).toBe("מעודכנת");
    expect(updateStatus({ ...base, ota_state: "pending", ota_target_version: "1.3.1" })).toBe("גרסה 1.3.1 תותקן ברגע שקט");
    expect(updateStatus({ ...base, ota_state: "downloading", ota_target_version: "1.3.1" })).toBe("מתעדכנת ל-1.3.1…");
    expect(updateStatus({ ...base, ota_state: "probation", ota_target_version: "1.3.0" })).toBe("בבדיקה אחרי עדכון");
    expect(updateStatus({ ...base, ota_state: "failed", ota_target_version: "1.3.1" })).toBe("העדכון ל-1.3.1 לא הצליח, ינסה שוב");
  });

  it("reports a rolled-back version only while it is still ahead of the device", () => {
    expect(updateStatus({ ...base, ota_state: "idle", ota_rejected_version: "1.3.1" })).toBe("העדכון ל-1.3.1 נכשל, חזרה ל-1.3.0");
    expect(updateStatus({ ...base, firmware_version: "1.3.2", ota_state: "idle", ota_rejected_version: "1.3.1" })).toBe("מעודכנת");
    expect(updateStatus({ ...base, firmware_version: "1.10.0", ota_state: "idle", ota_rejected_version: "1.9.0" })).toBe("מעודכנת");
  });
});

describe("DeviceDetail", () => {
  it("shows where updating stands", async () => {
    device = { ...device, firmware_version: "1.3.0", ota_state: "downloading", ota_target_version: "1.3.1" };
    render(<DeviceDetail deviceId="d1" />);
    expect(await screen.findByText("מתעדכנת ל-1.3.1…")).toBeTruthy();
  });

  it("shows the device and lets an owner rename it", async () => {
    render(<DeviceDetail deviceId="d1" />);
    const input = await screen.findByDisplayValue("מטבח");
    fireEvent.change(input, { target: { value: "סלון" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledWith({ name: "סלון" }));
  });

  it("says at the top whether the scanner is connected, and links back to the scanners", async () => {
    render(<DeviceDetail deviceId="d1" />);
    await screen.findByText("מטבח");
    // The header line, not the "סורק" row below it, which says the same of the dongle.
    expect(screen.getByText("מחובר", { selector: "p" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /הסורקים/ }).getAttribute("href")).toBe("/devices");
  });

  it("says it is not connected when the scanner has not been seen for a while", async () => {
    device = { ...device, last_seen_at: new Date(Date.now() - 3 * 3_600_000).toISOString() };
    render(<DeviceDetail deviceId="d1" />);
    await screen.findByText("מטבח");
    expect(screen.getByText("לא מחובר", { selector: "p" })).toBeTruthy();
  });

  it("offers factory reset and release only to an owner", async () => {
    render(<DeviceDetail deviceId="d1" />);
    await screen.findByText("מטבח");
    expect(screen.getByText("איפוס לברירת מחדל")).toBeTruthy();
    expect(screen.getByText("הסרת המכשיר מהחשבון")).toBeTruthy();
  });

  it("hides owner-only actions and the rename form from a viewer", async () => {
    role = "viewer";
    render(<DeviceDetail deviceId="d1" />);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("my_role_in", expect.anything()));
    expect(screen.queryByText("איפוס לברירת מחדל")).toBeNull();
    expect(screen.queryByText("הסרת המכשיר מהחשבון")).toBeNull();
    expect(screen.queryByRole("button", { name: "שמירה" })).toBeNull();
  });

  it("says when a device is not found", async () => {
    device = null;
    render(<DeviceDetail deviceId="missing" />);
    expect(await screen.findByText(/לא נמצא/)).toBeTruthy();
  });
});

describe("the list a scanner fills", () => {
  it("is not asked about while the household has one list", async () => {
    render(<DeviceDetail deviceId="d1" />);
    await screen.findByText("מטבח");
    expect(screen.queryByLabelText("הרשימה שהסורק ממלא")).toBeNull();
  });

  it("follows the main list by default, and can be given a list of its own", async () => {
    lists = [
      { id: "l1", name: "רשימת קניות", is_active: true },
      { id: "l2", name: "אמבטיה", is_active: false },
    ];
    render(<DeviceDetail deviceId="d1" />);
    const select = (await screen.findByLabelText("הרשימה שהסורק ממלא")) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(screen.getByRole("option", { name: "הרשימה הראשית (כרגע: רשימת קניות)" })).toBeTruthy();
    fireEvent.change(select, { target: { value: "l2" } });
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("set_device_list", { p_device_id: "d1", p_list_id: "l2" }));
    expect(await screen.findByText("נשמר ✓")).toBeTruthy();
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("set_device_list", { p_device_id: "d1", p_list_id: null }));
  });

  it("a viewer is not offered the choice", async () => {
    role = "viewer";
    lists = [
      { id: "l1", name: "רשימת קניות", is_active: true },
      { id: "l2", name: "אמבטיה", is_active: false },
    ];
    render(<DeviceDetail deviceId="d1" />);
    await screen.findByText("מטבח");
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("my_role_in", expect.anything()));
    expect(screen.queryByLabelText("הרשימה שהסורק ממלא")).toBeNull();
  });
});
