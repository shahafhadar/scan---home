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

  return (
    <section className="flex flex-col gap-6">
      <div className="rounded-2xl bg-surface border p-4 shadow-sm">
        <h2 className="font-bold mb-1">הוספת מכשיר</h2>
        <p className="text-sm text-muted mb-3">
          חברו את הלוח לרשת הבית דרך עמוד ההגדרה שלו, ואז הוסיפו אותו עם הכרטיס שבקופסה. בפעם הראשונה כדאי ללכת לפי
          ההגדרה המודרכת.
        </p>
        <Link
          href="/setup"
          className="block text-center rounded-xl bg-accent text-accent-foreground py-3 mb-3 font-medium"
        >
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

        <details className="mt-4 text-sm">
          <summary className="text-muted cursor-pointer select-none">אין כרטיס?</summary>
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
        {message && <p className="mt-2 text-sm">{message}</p>}
      </div>

      <div>
        <div className="flex items-baseline justify-between mb-2">
          <h2 className="font-bold">המכשירים שלי</h2>
          <Link href="/devices/troubleshooting" className="text-sm text-muted underline">
            פתרון תקלות
          </Link>
        </div>
        {!loaded && <p className="text-muted">טוען…</p>}
        {loadFailed && (
          <p role="alert" className="text-danger text-sm">
            טעינת המכשירים נכשלה.{" "}
            <button onClick={() => void load()} className="underline">
              לנסות שוב
            </button>
          </p>
        )}
        {loaded && !loadFailed && devices.length === 0 && <p className="text-muted">עוד אין מכשירים.</p>}
        <ul className="flex flex-col gap-3">
          {devices.map((d) => {
            const online = isOnline(d.last_seen_at);
            return (
              <li key={d.id} className="rounded-2xl bg-surface border p-3 shadow-sm">
                <div className="flex items-baseline gap-2">
                  <span className={online ? "text-accent" : "text-danger"}>●</span>
                  <Link href={`/devices/${d.id}`} className="font-medium underline">
                    {d.name ?? d.serial}
                  </Link>
                  <span className="text-xs text-muted ms-auto">נראה {ago(d.last_seen_at)}</span>
                </div>
                {online && d.scanner_attached === false && (
                  <p className="text-sm text-warn mt-1">המכשיר לא רואה את הסורק. בדקו שהדונגל מחובר.</p>
                )}
                {d.safe_mode && <p className="text-sm text-danger mt-1">המכשיר במצב בטוח אחרי אתחולים כושלים.</p>}
                <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs mt-2 opacity-80">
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
                {online && <LocateButton deviceId={d.id} />}
              </li>
            );
          })}
        </ul>
      </div>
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
