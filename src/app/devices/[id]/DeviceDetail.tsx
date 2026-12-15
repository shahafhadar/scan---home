"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CommandButton } from "@/app/devices/CommandButton";
import { ago, isOnline } from "@/lib/deviceStatus";
import { supabaseBrowser } from "@/lib/supabase/client";

type Device = {
  id: string;
  serial: string;
  name: string | null;
  household_id: string | null;
  status: string;
  firmware_version: string | null;
  last_seen_at: string | null;
  last_rssi: number | null;
  scanner_attached: boolean | null;
  safe_mode: boolean;
  ota_state: string | null;
  ota_target_version: string | null;
  ota_rejected_version: string | null;
  /** The list this scanner fills; null is the household's main list. */
  target_list_id: string | null;
};

type OpenList = { id: string; name: string; is_active: boolean };

const COLUMNS =
  "id, serial, name, household_id, status, firmware_version, last_seen_at, last_rssi, scanner_attached, safe_mode, " +
  "ota_state, ota_target_version, ota_rejected_version, target_list_id";

/** 1.10.0 > 1.9.0: compared as numbers, never as text. */
const versionCode = (v: string | null): number | null => {
  const m = v ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v) : null;
  return m ? Number(m[1]) * 1_000_000 + Number(m[2]) * 1_000 + Number(m[3]) : null;
};

/**
 * Where automatic updating stands, in a sentence (docs/firmware-ota.md).
 * Null for firmware too old to report it.
 */
export const updateStatus = (d: Pick<Device, "firmware_version" | "ota_state" | "ota_target_version" | "ota_rejected_version">): string | null => {
  if (!d.ota_state) return null;
  const target = d.ota_target_version;
  const rejected = versionCode(d.ota_rejected_version);
  const current = versionCode(d.firmware_version);
  switch (d.ota_state) {
    case "pending":
      return target ? `גרסה ${target} תותקן ברגע שקט` : "ממתין לעדכון";
    case "downloading":
      return target ? `מתעדכנת ל-${target}…` : "מתעדכנת…";
    case "probation":
      return "בבדיקה אחרי עדכון";
    case "failed":
      return target ? `העדכון ל-${target} לא הצליח, ינסה שוב` : "העדכון לא הצליח, ינסה שוב";
  }
  if (rejected !== null && current !== null && rejected > current) {
    return `העדכון ל-${d.ota_rejected_version} נכשל, חזרה ל-${d.firmware_version}`;
  }
  return "מעודכנת";
};


export function DeviceDetail({ deviceId }: { deviceId: string }) {
  const supabase = supabaseBrowser();
  const router = useRouter();
  const [device, setDevice] = useState<Device | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [lists, setLists] = useState<OpenList[]>([]);
  const [listSaved, setListSaved] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from("devices").select(COLUMNS).eq("id", deviceId).maybeSingle();
    if (!data) {
      setNotFound(true);
      return;
    }
    const d = data as unknown as Device;
    setDevice(d);
    setName((current) => current || d.name || "");
    if (d.household_id) {
      const [{ data: r }, { data: open }] = await Promise.all([
        supabase.rpc("my_role_in", { p_household_id: d.household_id }),
        supabase
          .from("lists")
          .select("id, name, is_active")
          .eq("household_id", d.household_id)
          .is("archived_at", null)
          .order("created_at"),
      ]);
      setRole((r as string | null) ?? null);
      setLists((open ?? []) as OpenList[]);
    }
  }, [supabase, deviceId]);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  if (notFound) return <p className="text-muted">המכשיר לא נמצא, או שאינו שלכם.</p>;
  if (!device) return <p className="text-muted">טוען…</p>;

  const online = isOnline(device.last_seen_at);
  const canAct = role === "owner" || role === "member";
  const isOwner = role === "owner";

  const rename = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const { error } = await supabase.from("devices").update({ name: trimmed }).eq("id", deviceId);
    if (error) setProblem("השינוי נכשל");
    else setSavedName(trimmed);
  };

  // "" in the menu is the main list: the scanner follows it wherever it moves.
  const chooseList = async (value: string) => {
    setListSaved(false);
    const { error } = await supabase.rpc("set_device_list", { p_device_id: deviceId, p_list_id: value || null });
    if (error) {
      setProblem("השינוי נכשל");
      return;
    }
    setDevice((d) => (d ? { ...d, target_list_id: value || null } : d));
    setListSaved(true);
  };
  const mainName = lists.find((l) => l.is_active)?.name;

  const release = async () => {
    if (!window.confirm("המכשיר יוסר מהחשבון וייחשב 'לא משויך'. כדי להשתמש בו שוב יהיה צריך לאפס אותו ולהוסיף מחדש. להמשיך?")) return;
    const { error } = await supabase.rpc("release_device", { p_device_id: deviceId });
    if (error) {
      setProblem("ההסרה נכשלה");
      return;
    }
    router.replace("/devices");
    router.refresh();
  };

  return (
    <section className="flex flex-col gap-6 md:max-w-xl">
      <header>
        <Link href="/devices" className="inline-block text-sm text-muted py-1">
          → הסורקים
        </Link>
        <div className="flex items-center gap-2.5 mt-1">
          <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${online ? "bg-accent" : "bg-warn"}`} />
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight break-words min-w-0">{device.name ?? device.serial}</h1>
        </div>
        <p className={`text-sm mt-0.5 ps-5 ${online ? "text-accent" : "text-warn"}`}>
          {online ? "מחובר" : "לא מחובר"}
          <span className="text-muted"> · נראה {ago(device.last_seen_at)}</span>
        </p>
      </header>

      {device.safe_mode && <p className="text-danger">המכשיר במצב בטוח אחרי אתחולים כושלים.</p>}

      <div>
        <h2 className="text-sm font-semibold text-muted mb-1">פרטים</h2>
        <dl className="divide-y border-y text-sm">
          <Row label="מספר סידורי" value={device.serial} ltr />
          <Row label="גרסת קושחה" value={device.firmware_version} ltr />
          {updateStatus(device) && <Row label="עדכונים" value={updateStatus(device)} />}
          <Row label="עוצמת WiFi" value={device.last_rssi !== null ? `${device.last_rssi} dBm` : null} ltr />
          <Row label="סורק" value={device.scanner_attached === null ? null : device.scanner_attached ? "מחובר" : "לא מחובר"} />
        </dl>
      </div>

      {canAct && (
        <form onSubmit={rename} className="flex flex-col gap-1.5">
          <label htmlFor="device-name" className="text-sm font-semibold text-muted">
            שם המכשיר
          </label>
          <div className="flex gap-2">
            <input
              id="device-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 min-w-0 border rounded-xl px-3 py-3 bg-surface text-base"
            />
            <button className="rounded-xl bg-accent text-accent-foreground px-5 font-medium">שמירה</button>
          </div>
          {savedName && <p className="text-accent text-sm">נשמר ✓</p>}
        </form>
      )}

      {canAct && lists.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="device-list" className="text-sm font-semibold text-muted">
            הרשימה שהסורק ממלא
          </label>
          <select
            id="device-list"
            value={device.target_list_id ?? ""}
            onChange={(e) => void chooseList(e.target.value)}
            className="border rounded-xl px-3 py-3 bg-surface text-base"
          >
            <option value="">הרשימה הראשית{mainName ? ` (כרגע: ${mainName})` : ""}</option>
            {lists
              .filter((l) => !l.is_active || device.target_list_id === l.id)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
          </select>
          {listSaved && <p className="text-accent text-sm">נשמר ✓</p>}
        </div>
      )}

      {canAct && (
        <div>
          <h2 className="text-sm font-semibold text-muted mb-1">פעולות</h2>
          <div className="divide-y border-y">
            <CommandButton deviceId={deviceId} type="locate" label="אתר מכשיר (צליל + נורית)" />
            <CommandButton
              deviceId={deviceId}
              type="reboot"
              label="הפעלה מחדש"
              confirmText="המכשיר יתחבר מחדש ולא יסרוק לכמה שניות. להמשיך?"
            />
            <CommandButton
              deviceId={deviceId}
              type="reprovision"
              label="החלפת רשת WiFi"
              confirmText="המכשיר יתנתק מהרשת הנוכחית ויפתח שוב את רשת ההגדרה שלו (ScanCart-XXXX). להמשיך?"
            />
            {isOwner && (
              <CommandButton
                deviceId={deviceId}
                type="factory_reset"
                label="איפוס לברירת מחדל"
                confirmText="כל ההגדרות, סיסמת ה-WiFi והשיוך לחשבון יימחקו מהמכשיר. פעולה זו אינה הפיכה. להמשיך?"
                danger
              />
            )}
          </div>
        </div>
      )}

      {isOwner && (
        <button onClick={release} className="self-start text-sm text-danger py-2">
          הסרת המכשיר מהחשבון
        </button>
      )}

      <Link href="/devices/troubleshooting" className="text-sm text-muted underline underline-offset-4">
        המכשיר לא מתנהג כצפוי? מדריך פתרון תקלות
      </Link>
      {problem && <p className="text-danger text-sm">{problem}</p>}
    </section>
  );
}

function Row({ label, value, ltr }: { label: string; value: string | null; ltr?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 min-h-11 py-1.5">
      <dt className="text-muted">{label}</dt>
      <dd dir={ltr ? "ltr" : undefined} className="min-w-0 break-words text-end">
        {value ?? "–"}
      </dd>
    </div>
  );
}
