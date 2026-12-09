"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { linkProblem } from "@/lib/authErrors";
import { takeNext } from "@/lib/next";
import { tokenSubject } from "@/lib/reauth";
import { supabaseBrowser } from "@/lib/supabase/client";

/**
 * The last stop of a sign-in link.
 *
 * Arriving from /auth/callback, the session is already set (in cookies) and
 * this only sends the person on to where they were going. A link from before
 * PKCE carries the session in the URL fragment (`#access_token=…`), which
 * never reaches the server: it is read here, stored, and wiped from the
 * address bar -- unless someone else is already signed in in this browser.
 * A link can be planted on a person to sign them into an account that is not
 * theirs, so switching accounts is never silent.
 */
export function Confirm() {
  const router = useRouter();
  const started = useRef(false);
  const [switchTo, setSwitchTo] = useState<{ access: string; refresh: string } | null>(null);

  const adopt = async (tokens: { access: string; refresh: string }) => {
    const { error } = await supabaseBrowser().auth.setSession({ access_token: tokens.access, refresh_token: tokens.refresh });
    if (error) {
      router.replace(`/login?error=${linkProblem(error)}`);
      return;
    }
    router.replace(takeNext());
    router.refresh();
  };

  useEffect(() => {
    if (started.current) return; // strict mode runs effects twice; the fragment is only there once
    started.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(null, "", window.location.pathname);

    if (params.get("error") || params.get("error_code")) {
      router.replace(`/login?error=${linkProblem({ error_code: params.get("error_code"), error: params.get("error") })}`);
      return;
    }
    const access = params.get("access_token");
    const refresh = params.get("refresh_token");

    void supabaseBrowser()
      .auth.getUser()
      .then(({ data }) => {
        if (!access || !refresh) {
          // Arrived from /auth/callback: signed in already, or not at all.
          router.replace(data.user ? takeNext() : "/login?error=link");
          if (data.user) router.refresh();
          return;
        }
        if (data.user && data.user.id !== tokenSubject(access)) {
          setSwitchTo({ access, refresh });
          return;
        }
        void adopt({ access, refresh });
      });
    // adopt is stable for this purpose: it only uses router.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  if (switchTo)
    return (
      <div className="flex flex-col items-center gap-4">
        <p>כבר מחובר בדפדפן הזה חשבון אחר. הקישור שפתחתם שייך לחשבון אחר.</p>
        <button onClick={() => void adopt(switchTo)} className="rounded-xl border py-3 px-6 font-medium">
          לעבור לחשבון מהקישור
        </button>
        <button onClick={() => router.replace("/")} className="rounded-xl bg-accent text-accent-foreground py-3 px-6 font-medium">
          להישאר בחשבון הנוכחי
        </button>
      </div>
    );

  return <p className="text-muted">נכנסים…</p>;
}
