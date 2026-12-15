"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PairPanel } from "@/app/devices/PairPanel";
import { ScanMark } from "@/components/ScanMark";
import { TickMark } from "@/components/TickMark";
import { supabaseBrowser } from "@/lib/supabase/client";
import { STEPS, type ScanRow, type Step, firstScanSince } from "./progress";

type Saved = { step: Step; scanSince: string | null; deviceId?: string | null };

// How long the test scan is waited for. After that the page stops asking the
// server every two seconds, and says what to check instead.
const TEST_SCAN_WAIT_MS = 5 * 60_000;
// A half-finished setup from long ago is not where the person is now.
const STALE_AFTER_MS = 60 * 60_000;

// The phone may leave this page to join the scanner's WiFi and come back to a
// reloaded tab, so where the person was must survive that.
const KEY = "scan-home-setup";
const restore = (): Saved | null => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
};
const persist = (saved: Saved) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // private mode: the wizard still works, it just forgets on reload
  }
};

export function Setup() {
  const supabase = supabaseBrowser();
  const [state, setState] = useState<Saved>({ step: 0, scanSince: null });
  const [scan, setScan] = useState<{ barcode: string; name: string } | null>(null);

  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    const saved = restore();
    if (!saved) return;
    if (saved.scanSince && Date.now() - Date.parse(saved.scanSince) > STALE_AFTER_MS) {
      persist({ step: 0, scanSince: null });
      return;
    }
    setState(saved);
  }, []);

  const go = useCallback((patch: Partial<Saved>) => {
    setState((current) => {
      const next = { ...current, ...patch };
      persist(next);
      return next;
    });
    window.scrollTo({ top: 0 });
  }, []);

  // Test scan: wait for the first scan to land on the list.
  useEffect(() => {
    if (state.step !== 1 || !state.scanSince) return;
    let stopped = false;
    setGaveUp(false);
    const startedAt = Date.parse(state.scanSince);
    const poll = async () => {
      if (Date.now() - startedAt > TEST_SCAN_WAIT_MS) {
        stopped = true;
        clearInterval(timer);
        setGaveUp(true);
        return;
      }
      // The scanner just added, when known: another device in the house
      // scanning something is not this one's test.
      let request = supabase
        .from("scans")
        .select("scan_id, barcode, received_at, list_item_id")
        .gte("received_at", state.scanSince!);
      if (state.deviceId) request = request.eq("device_id", state.deviceId);
      const { data } = await request.order("received_at").limit(5);
      const first = firstScanSince((data ?? []) as ScanRow[], state.scanSince!);
      if (!first || stopped) return;
      const { data: item } = await supabase.from("list_items").select("name").eq("id", first.list_item_id!).maybeSingle();
      if (!stopped) setScan({ barcode: first.barcode, name: item?.name ?? first.barcode });
    };
    const timer = setInterval(poll, 2000);
    void poll();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [supabase, state.step, state.scanSince, state.deviceId]);

  const finish = () => {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // nothing to forget
    }
  };

  return (
    <section className="pb-8 md:max-w-xl">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">הגדרת סורק</h1>
      <ol className="flex gap-1 mt-3 mb-2" aria-label="שלבים">
        {STEPS.map((label, i) => (
          <li
            key={label}
            aria-current={i === state.step ? "step" : undefined}
            className={`h-1.5 flex-1 rounded-full transition-colors ${i <= state.step ? "bg-accent" : "bg-border"}`}
            title={label}
          />
        ))}
      </ol>
      <p className="text-sm text-muted mb-6">
        שלב {state.step + 1} מתוך {STEPS.length}
      </p>

      {state.step === 0 && (
        <Stage title="חיבור לאינטרנט">
          <ol className="flex flex-col gap-5">
            <Numbered n={1}>
              מחברים את הלוח לחשמל. הוא פותח רשת WiFi בשם <b dir="ltr">ScanCart-XXXX</b>.
              <span className="block text-sm text-muted mt-1">
                לוח שכבר הוגדר פעם: מחזיקים את כפתור <b>BOOT</b> עשר שניות כדי לאפס. הכרטיס שבקופסה ממשיך לעבוד גם אחרי איפוס.
              </span>
            </Numbered>
            <Numbered n={2}>
              בטלפון מתחברים לרשת <b dir="ltr">ScanCart-XXXX</b>, ואז פותחים את דף ההגדרה בכפתור שמתחת.
              <a href="http://192.168.4.1" className="block text-center rounded-xl border py-3 mt-3 font-medium">
                פתח את דף ההגדרה של הסורק
              </a>
              <span className="block text-xs text-muted mt-1.5">
                עובד רק כשאתם מחוברים לרשת <span dir="ltr">ScanCart-XXXX</span>. אם הדף לא נפתח מעצמו — זה הכפתור.
              </span>
            </Numbered>
            <Numbered n={3}>בוחרים את רשת הבית, מקלידים סיסמה ולוחצים &quot;התחבר&quot;. חוזרים לרשת הבית ולעמוד הזה.</Numbered>
            <Numbered n={4}>
              <span className="font-medium">כשהלוח מחובר לרשת הבית — מוסיפים אותו:</span>
              <div className="mt-2">
                <PairPanel
                  onPaired={(result) => go({ step: 1, scanSince: new Date().toISOString(), deviceId: result.device_id ?? null })}
                />
              </div>
            </Numbered>
          </ol>

          <details className="mt-7 border-t pt-2 text-sm">
            <summary className="text-muted cursor-pointer select-none py-2">צריך לחבר קודם את החומרה?</summary>
            <div className="mt-3 flex flex-col gap-4">
              <div>
                <p className="font-medium">מה צריך</p>
                <ul className="list-disc ps-5 text-muted">
                  <li>לוח ESP32-S3-DevKitC-1, סורק ברקודים עם דונגל אלחוטי (2.4GHz)</li>
                  <li>שקע USB-A נקבה מחווט ללוח (או מפצל OTG עם הזנת חשמל), מטען USB-C</li>
                  <li>WiFi ביתי ב־2.4GHz והסיסמה שלו</li>
                </ul>
              </div>
              <div>
                <p className="font-medium">חיווט</p>
                <pre dir="ltr" className="text-xs leading-5 bg-border/40 rounded-lg p-3 overflow-x-auto font-mono">
{`USB-A          DevKitC-1
VBUS (red)  →  5V
D-  (white) →  GPIO19
D+  (green) →  GPIO20
GND (black) →  GND
buzzer +    →  GPIO21   buzzer - → GND`}
                </pre>
                <p className="text-muted mt-1">
                  ה-UART לחשמל ולצריבה; ה-USB שייך לסורק ולא מוציא 5V — הדונגל צריך הזנה נפרדת. מגדירים את הסורק למקלדת{" "}
                  <b dir="ltr">US</b>.
                </p>
              </div>
            </div>
          </details>
        </Stage>
      )}

      {state.step === 1 && (
        <Stage title="סריקת בדיקה">
          <p>סורקים מוצר כלשהו מהמטבח.</p>
          <div className="mt-6 text-center" aria-live="polite">
            {scan ? (
              <div className="py-4">
                <TickMark />
                <p className="text-accent font-bold text-lg mt-3">קיבלתי ✓</p>
                <p className="font-medium">{scan.name}</p>
                <p dir="ltr" className="font-mono text-xs text-muted">
                  {scan.barcode}
                </p>
              </div>
            ) : gaveUp ? (
              <p className="text-muted py-6">לא הגיעה סריקה. בדקו שהסורק דולק ושהלוח מחובר, ואז לחצו &quot;חזרה&quot; ושוב &quot;הוספה&quot;.</p>
            ) : (
              <div className="py-4">
                <ScanMark />
                <p className="text-muted mt-6">מחכים לסריקה…</p>
              </div>
            )}
          </div>
          {scan ? (
            <Link
              href="/"
              onClick={finish}
              className="block text-center w-full rounded-xl bg-accent text-accent-foreground py-3 mt-4 font-medium"
            >
              לרשימה
            </Link>
          ) : (
            <p className="text-sm text-muted mt-3">
              לא מגיע? ב<Link href="/devices" className="underline">עמוד המכשירים</Link> רואים אם הלוח מחובר ואם הוא רואה את הסורק.
            </p>
          )}
          <button onClick={() => go({ step: 0 })} className="w-full py-2 text-sm text-muted mt-1">
            חזרה
          </button>
        </Stage>
      )}
    </section>
  );
}

function Stage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="font-bold text-xl mb-4">{title}</h2>
      {children}
    </div>
  );
}

/** One instruction of a sequence, with its number where the eye starts. */
function Numbered({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden="true" className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border-2 border-accent text-sm font-semibold text-accent tabular-nums">
        {n}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}
