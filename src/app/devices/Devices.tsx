"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ago, isOnline } from "@/lib/deviceStatus";
import { supabaseBrowser } from "@/lib/supabase/client";
import { PairPanel } from "./PairPanel";
import { LocateButton } from "./LocateButton";

type Device = {
  id: string;
  serial: string;
  name: string | null;
  status: string;
  firmware_version: string | null;
  last_seen_at: string | null;
  last_rssi: number | null;
  scanner_attached: boolean | null;
  keys_seen: number;
  uptime_seconds: number | null;
  free_heap: number | null;
  min_heap: number | null;
  queue_size: number;
  queue_dropped: number;
  error_count: number;
  wifi_reconnects: number;
  usb_restarts: number;
  safe_mode: boolean;
  reset_reason: string | null;
};

const COLUMNS =
  "id, serial, name, status, firmware_version, last_seen_at, last_rssi, scanner_attached, keys_seen, " +
  "uptime_seconds, free_heap, min_heap, queue_size, queue_dropped, error_count, wifi_reconnects, usb_restarts, " +
  "safe_mode, reset_reason";


export function Devices() {
  const supabase = supabaseBrowser();
  const [devices, setDevices] = useState<Device[]>([]);
  // Nothing is "empty" until the first answer: before it, "no devices yet"
  // was shown to people who had several.
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("devices").select(COLUMNS).order("created_at");
    if (error) setLoadFailed(true);
    else {
      setLoadFailed(false);
      setDevices((data ?? []) as unknown as Device[]);
    }
    setLoaded(true);
  }, [supabase]);

  // Telemetry arrives once a minute; polling every 30 seconds is plenty.
  useEffect(() => {
    void load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const claimByCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const { data, error } = await supabase.rpc("claim_device", { p_code: code });
    if (error) setMessage("השיוך נכשל");
    else if (!data?.ok) setMessage(data?.error ?? "השיוך נכשל");
    else {
      setMessage(data.replayed_scans ? `המכשיר נוסף, ו־${data.replayed_scans} סריקות נכנסו לרשימה` : "המכשיר נוסף");
      setCode("");
      void load();
    }
  };

  const onlineCount = devices.filter((d) => isOnline(d.last_seen_at)).length;
  const summary =
    devices.length === 0
      ? null
      : devices.length === 1
        ? onlineCount === 1
          ? "הסורק מחובר"
          : "הסורק לא מחובר"
        : `${onlineCount} מתוך ${devices.length} מחוברים`;

  // How to add one: the first thing to do when there is none, and out of the
  // way once there is.
  const addPanel = (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        חברו את הלוח לרשת הבית דרך עמוד ההגדרה שלו, ואז הוסיפו אותו עם הכרטיס שבקופסה. בפעם הראשונה כדאי ללכת לפי
        ההגדרה המודרכת.
      </p>
      <Link href="/setup" className="block text-center rounded-xl bg-accent text-accent-foreground py-3 font-medium">
        הגדרה צעד אחר צעד
      </Link>

      <PairPanel
        onPaired={(result) => {
          setMessage(
            result.replayed_scans ? `המכשיר נוסף, ו־${result.replayed_scans} סריקות נכנסו לרשימה` : "המכשיר נוסף",
          );
          void load();
        }}
      />

      <details className="text-sm">
        <summary className="text-muted cursor-pointer select-none py-1">אין כרטיס?</summary>
        <div className="mt-3">
          <p className="text-muted mb-2">
            הקלידו את הקוד בן שש האותיות שמופיע בדף ההגדרה של הסורק (כשהטלפון מחובר לרשת{" "}
            <span dir="ltr">ScanCart-XXXX</span>):
          </p>
          <form onSubmit={claimByCode} className="flex gap-2">
            <label htmlFor="device-code" className="sr-only">
              הקוד מדף ההגדרה
            </label>
            <input
              id="device-code"
              dir="ltr"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="ABC234"
              autoCapitalize="characters"
              className="flex-1 min-w-0 border rounded-lg px-3 py-1.5 bg-background font-mono text-base"
            />
            <button className="rounded-lg border px-3">שיוך</button>
          </form>
        </div>
      </details>
    </div>
  );

  return (
    <section className="md:max-w-xl">
      <header className="mb-4">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">הסורקים</h1>
        <p className="flex items-baseline gap-3 text-sm text-muted mt-0.5">
          {summary && <span>{summary}</span>}
          <Link href="/devices/troubleshooting" className="underline underline-offset-4 ms-auto">
            פתרון תקלות
          </Link>
        </p>
      </header>

      {message && (
        <p role="status" className="mb-3 text-sm text-accent font-medium">
          {message}
        </p>
      )}
      {!loaded && <p className="text-muted py-6">טוען…</p>}
      {loadFailed && (
        <p role="alert" className="text-danger text-sm py-3">
          טעינת המכשירים נכשלה.{" "}
          <button onClick={() => void load()} className="underline">
            לנסות שוב
          </button>
        </p>
      )}

      <ul className="divide-y border-y">
        {devices.map((d) => {
          const online = isOnline(d.last_seen_at);
          return (
            <li key={d.id} className="py-4">
              <div className="flex items-center gap-2.5">
                <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${online ? "bg-accent" : "bg-warn"}`} />
                <Link href={`/devices/${d.id}`} className="text-lg font-semibold">
                  {d.name ?? d.serial}
                </Link>
                <span className={`ms-auto text-sm ${online ? "text-accent font-medium" : "text-warn font-medium"}`}>
                  {online ? "מחובר" : "לא מחובר"}
                </span>
              </div>
              <p className="text-sm text-muted mt-0.5 ps-5">
                נראה {ago(d.last_seen_at)}
                {d.firmware_version && (
                  <>
                    {" · "}
                    <span dir="ltr">v{d.firmware_version}</span>
                  </>
                )}
              </p>
              {online && d.scanner_attached === false && (
                <p className="text-sm text-warn mt-2 ps-5">המכשיר לא רואה את הסורק. בדקו שהדונגל מחובר.</p>
              )}
              {d.safe_mode && <p className="text-sm text-danger mt-2 ps-5">המכשיר במצב בטוח אחרי אתחולים כושלים.</p>}

              <details className="mt-2 ps-5 text-sm">
                <summary className="text-muted cursor-pointer select-none py-1">פרטים טכניים</summary>
                <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-xs mt-2">
                  <Stat label="גרסה" value={d.firmware_version} />
                  <Stat label="WiFi" value={d.last_rssi !== null ? `${d.last_rssi} dBm` : null} />
                  <Stat label="סורק" value={d.scanner_attached === null ? null : d.scanner_attached ? "מחובר" : "לא מחובר"} />
                  <Stat label="תווים מהסורק" value={d.keys_seen} />
                  <Stat label="בתור" value={d.queue_size} />
                  <Stat label="זיכרון פנוי" value={d.free_heap !== null ? `${Math.round(d.free_heap / 1024)}KB` : null} />
                  <Stat label="מינימום זיכרון" value={d.min_heap !== null ? `${Math.round(d.min_heap / 1024)}KB` : null} />
                  <Stat label="ניתוקי WiFi" value={d.wifi_reconnects} />
                  <Stat label="אתחולי USB" value={d.usb_restarts} />
                  <Stat label="שגיאות" value={d.error_count} />
                  <Stat label="נזרקו מהתור" value={d.queue_dropped} />
                  <Stat label="אתחול אחרון" value={d.reset_reason} />
                </dl>
              </details>
              {online && (
                <div className="ps-5">
                  <LocateButton deviceId={d.id} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {loaded && !loadFailed && devices.length === 0 ? (
        <div className="py-8">
          <h2 className="text-xl font-bold">עוד אין סורק</h2>
          <p className="text-muted mt-1 mb-5">כשיש סורק, כל ברקוד שסורקים מגיע לרשימה של כל הבית.</p>
          {addPanel}
        </div>
      ) : (
        <details className="group mt-2">
          <summary className="flex items-center gap-2 py-4 font-medium text-accent cursor-pointer list-none">
            <svg className="transition-transform group-open:rotate-45" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            הוספת סורק
          </summary>
          <div className="pb-4">{addPanel}</div>
        </details>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd dir="ltr" className="text-end">
        {value ?? "–"}
      </dd>
    </div>
  );
}
