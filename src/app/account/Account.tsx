"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Turnstile } from "@/components/Turnstile";
import { AUTH_MESSAGES, authProblem } from "@/lib/authErrors";
import { otpLength, smsEnabled, turnstileSiteKey } from "@/lib/features";
import { formatPhone, toE164 } from "@/lib/phone";
import { supabaseBrowser } from "@/lib/supabase/client";

export function Account({ email, phone, recentAuth }: { email: string | null; phone: string | null; recentAuth: boolean }) {
  const router = useRouter();

  // "local" ends this device's session only, on the server too; "global"
  // ends every session the account has, on every device.
  const signOut = async (scope: "local" | "global" = "local") => {
    await supabaseBrowser().auth.signOut({ scope });
    router.replace("/login");
    router.refresh();
  };

  return (
    <section className="md:max-w-lg">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight mb-5">החשבון שלי</h1>

      <div className="flex flex-col gap-4 border-y py-4">
        <EmailSection current={email} identity={{ email, phone }} />
        {smsEnabled && <PhoneSection initial={phone} identity={{ email, phone }} />}
      </div>

      <Group title="הבית">
        <MenuLink href="/household" title="בני הבית והרשאות" hint="מי בבית, ומה כל אחד יכול" />
        <MenuLink href="/plan" title="המנוי של הבית" hint="מה כלול, וכמה נוצל" />
        <MenuLink href="/history" title="היסטוריה ותובנות" hint="מה נסרק, ומה כנראה נגמר" />
      </Group>

      <Group title="החשבון">
        <li>
          <ExportButton />
        </li>
        <li>
          <button onClick={() => void signOut("local")} className="row-link">
            יציאה
          </button>
        </li>
        <li>
          <button onClick={() => void signOut("global")} className="row-link text-muted">
            יציאה מכל המכשירים
          </button>
        </li>
      </Group>

      <div className="mt-8">
        <DeleteAccount recentAuth={recentAuth} identity={{ email, phone }} onDeleted={() => void signOut("local")} />
      </div>
    </section>
  );
}

/** A titled group of rows, the way a settings screen groups them. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-7">
      <h2 className="text-sm font-semibold text-muted mb-1">{title}</h2>
      <ul className="divide-y border-y">{children}</ul>
    </div>
  );
}

/** A row that goes somewhere: what it is, one line on what is there, and an arrow. */
function MenuLink({ href, title, hint }: { href: string; title: string; hint: string }) {
  return (
    <li>
      <Link href={href} className="row-link">
        <span className="flex-1 min-w-0">
          <span className="block font-medium">{title}</span>
          <span className="block text-sm text-muted">{hint}</span>
        </span>
        <svg className="shrink-0 text-muted rtl:-scale-x-100" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </Link>
    </li>
  );
}

/**
 * Closing the account. Deliberately a little awkward: the person confirms by
 * typing a word, and the server also insists on a recent sign-in, so neither a
 * stray click nor a left-open session can do it.
 */
function DeleteAccount({
  recentAuth,
  identity,
  onDeleted,
}: {
  recentAuth: boolean;
  identity: Identity;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reverify, setReverify] = useState(false);

  const remove = async () => {
    setBusy(true);
    setProblem(null);
    const response = await fetch("/api/account/delete", { method: "POST" });
    setBusy(false);
    if (response.ok) {
      onDeleted();
      return;
    }
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (body.error === "reauth_required") {
      setReverify(true);
      return;
    }
    setProblem("המחיקה נכשלה. נסו שוב בעוד רגע.");
  };

  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="text-sm text-danger py-1 self-start">
        מחיקת החשבון
      </button>
    );

  return (
    <div className="rounded-2xl border border-danger/40 p-4 flex flex-col gap-3">
      <p className="font-medium text-danger">מחיקת החשבון</p>
      <p className="text-sm text-muted">
        החשבון ייסגר וכל המכשירים שמחוברים אליו ינותקו. הרשימות, המכשירים וההעדפות יינעלו ולא תהיה אליהם גישה. לאישור,
        הקלידו <b>מחיקה</b>.
      </p>
      {!recentAuth && (
        <p className="text-sm text-muted">מטעמי אבטחה, לפני המחיקה נבקש לאמת אתכם שוב בקוד.</p>
      )}
      <input
        value={confirm}
        onChange={(event) => setConfirm(event.target.value)}
        aria-label="הקלדת האישור"
        className="border rounded-xl px-3 py-3 bg-background focus:outline-2 focus:outline-danger"
      />
      <div className="flex gap-3">
        <button
          onClick={remove}
          disabled={busy || confirm.trim() !== "מחיקה"}
          className="rounded-xl bg-danger text-white py-3 px-4 font-medium disabled:opacity-50"
        >
          {busy ? "מוחק…" : "מחיקת החשבון"}
        </button>
        <button
          onClick={() => {
            setOpen(false);
            setConfirm("");
            setProblem(null);
          }}
          className="rounded-xl border py-3 px-4"
        >
          ביטול
        </button>
      </div>
      {reverify && (
        <Reverify
          identity={identity}
          onDone={() => {
            setReverify(false);
            void remove();
          }}
        />
      )}
      {problem && <p className="text-danger text-sm">{problem}</p>}
    </div>
  );
}

/**
 * Adds a mobile number to the account, so the same person can sign in with the
 * number (and get the shopping list by SMS) without starting a second account.
 */
function PhoneSection({ initial, identity }: { initial: string | null; identity: Identity }) {
  const [phone, setPhone] = useState(initial);
  const [step, setStep] = useState<"show" | "number" | "code">("show");
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reverify, setReverify] = useState(false);

  const sendCode = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const e164 = toE164(input);
    if (!e164) {
      setProblem("המספר לא נראה תקין. נייד ישראלי, למשל 050-123-4567.");
      return;
    }
    setBusy(true);
    setProblem(null);
    // Changing how the account signs in needs a recent sign-in; the server checks.
    const response = await fetch("/api/account/phone", { method: "POST", body: JSON.stringify({ phone: e164 }) });
    setBusy(false);
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (body.error === "reauth_required") {
      setReverify(true);
      return;
    }
    if (!response.ok) {
      setProblem(response.status === 429 ? "נשלחו יותר מדי הודעות. נסו שוב בעוד כמה דקות." : "השליחה נכשלה. נסו שוב בעוד רגע.");
      return;
    }
    setPending(e164);
    setCode("");
    setStep("code");
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pending) return;
    setBusy(true);
    setProblem(null);
    const { error } = await supabaseBrowser().auth.verifyOtp({ phone: pending, token: code, type: "phone_change" });
    setBusy(false);
    if (error) {
      setProblem(AUTH_MESSAGES[authProblem(error, "verify") ?? "wrong-or-expired"]);
      return;
    }
    setPhone(pending);
    setStep("show");
  };

  if (step === "number")
    return (
      <form onSubmit={sendCode} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">מספר הנייד</span>
          <input
            type="tel"
            required
            autoComplete="tel"
            inputMode="tel"
            dir="ltr"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="050-123-4567"
            className="border rounded-xl px-3 py-3 bg-background text-lg focus:outline-2 focus:outline-accent"
          />
        </label>
        <button disabled={busy} className="rounded-xl bg-accent text-accent-foreground py-3 font-medium disabled:opacity-60">
          {busy ? "שולח…" : "שלחו לי קוד"}
        </button>
        <button type="button" onClick={() => setStep("show")} className="text-sm text-muted">
          ביטול
        </button>
        {reverify && (
          <Reverify
            identity={identity}
            onDone={() => {
              setReverify(false);
              void sendCode();
            }}
          />
        )}
        {problem && <p className="text-danger text-sm">{problem}</p>}
      </form>
    );

  if (step === "code" && pending)
    return (
      <form onSubmit={confirm} className="flex flex-col gap-3">
        <p className="text-sm">
          שלחנו הודעה ל־<span dir="ltr">{formatPhone(pending)}</span>. מקלידים את {otpLength} הספרות:
        </p>
        <input
          autoFocus
          required
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern={`[0-9]{${otpLength}}`}
          maxLength={otpLength}
          dir="ltr"
          aria-label="קוד מההודעה"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
          className="border rounded-xl px-3 py-3 bg-background text-center text-3xl tracking-[0.4em] font-mono focus:outline-2 focus:outline-accent"
        />
        <button disabled={busy || code.length < otpLength} className="rounded-xl bg-accent text-accent-foreground py-3 font-medium disabled:opacity-60">
          {busy ? "בודק…" : "לאשר"}
        </button>
        <button type="button" onClick={() => setStep("number")} className="text-sm text-muted">
          מספר אחר
        </button>
        {problem && <p className="text-danger text-sm">{problem}</p>}
      </form>
    );

  return (
    <div>
      <p className="text-sm text-muted">טלפון</p>
      {phone ? (
        <div className="flex items-center justify-between gap-3">
          <p dir="ltr">{formatPhone(phone)}</p>
          <button onClick={() => setStep("number")} className="text-sm text-accent">
            החלפה
          </button>
        </div>
      ) : (
        <button onClick={() => setStep("number")} className="text-accent font-medium">
          + הוספת מספר נייד
        </button>
      )}
      <p className="text-xs text-muted mt-1">עם מספר מאומת אפשר להיכנס בקוד SMS ולקבל את הרשימה להודעה.</p>
    </div>
  );
}

type Identity = { email: string | null; phone: string | null };

/**
 * The e-mail the account signs in with: shown, added (a phone-only account
 * gets a second way back in), or changed. Supabase confirms the new address
 * by link -- and, when there is one, the current address too -- before
 * anything changes.
 */
function EmailSection({ current, identity }: { current: string | null; identity: Identity }) {
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ both: boolean } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reverify, setReverify] = useState(false);

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    setProblem(null);
    const response = await fetch("/api/account/email", { method: "POST", body: JSON.stringify({ email: input }) });
    setBusy(false);
    const body = (await response.json().catch(() => ({}))) as { error?: string; confirm_both?: boolean };
    if (body.error === "reauth_required") {
      setReverify(true);
      return;
    }
    if (!response.ok) {
      setProblem(
        body.error === "invalid_email"
          ? "הכתובת לא נראית תקינה."
          : body.error === "same_email"
            ? "זו כבר הכתובת של החשבון."
            : body.error === "limited"
              ? AUTH_MESSAGES.limited
              : AUTH_MESSAGES.failed,
      );
      return;
    }
    setSent({ both: Boolean(body.confirm_both) });
    setEditing(false);
  };

  return (
    <div>
      <p className="text-sm text-muted">מייל</p>
      {!editing && (
        <div className="flex items-center justify-between gap-3">
          {current ? <p dir="ltr">{current}</p> : <p className="text-muted">אין</p>}
          <button onClick={() => setEditing(true)} className="text-sm text-accent">
            {current ? "החלפה" : "+ הוספה"}
          </button>
        </div>
      )}
      {editing && (
        <form onSubmit={submit} className="flex flex-col gap-3 mt-1">
          <input
            type="email"
            required
            autoComplete="email"
            inputMode="email"
            dir="ltr"
            aria-label="כתובת מייל חדשה"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="you@example.com"
            className="border rounded-xl px-3 py-3 bg-background focus:outline-2 focus:outline-accent"
          />
          <button disabled={busy} className="rounded-xl bg-accent text-accent-foreground py-3 font-medium disabled:opacity-60">
            {busy ? "שולח…" : "שלחו קישור אישור"}
          </button>
          <button type="button" onClick={() => setEditing(false)} className="text-sm text-muted">
            ביטול
          </button>
          {reverify && (
            <Reverify
              identity={identity}
              onDone={() => {
                setReverify(false);
                void submit();
              }}
            />
          )}
          {problem && <p className="text-danger text-sm">{problem}</p>}
        </form>
      )}
      {sent && (
        <p role="status" className="text-sm mt-1">
          {sent.both
            ? "שלחנו קישור אישור לכתובת החדשה ולכתובת הנוכחית. הכתובת תתחלף אחרי האישור בשתיהן."
            : "שלחנו קישור אישור לכתובת. היא תתווסף לחשבון אחרי האישור."}
        </p>
      )}
    </div>
  );
}

/**
 * Proves, again, that the person holding this session is the account's
 * owner: a fresh code to the account's own phone or e-mail. Signing in with
 * it renews this session's sign-in time, which is what the server checks
 * before a sensitive action. Never creates an account.
 */
function Reverify({ identity, onDone }: { identity: Identity; onDone: () => void }) {
  const byPhone = smsEnabled && Boolean(identity.phone);
  const target = byPhone ? identity.phone : identity.email;
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  if (!target) return <p className="text-danger text-sm">אין לחשבון מייל או טלפון לאימות. פנו אלינו.</p>;

  const send = async () => {
    if (turnstileSiteKey && !captcha) {
      setProblem(AUTH_MESSAGES.captcha);
      return;
    }
    setBusy(true);
    setProblem(null);
    const options = { shouldCreateUser: false, captchaToken: captcha ?? undefined };
    const { error } = byPhone
      ? await supabaseBrowser().auth.signInWithOtp({ phone: target, options })
      : await supabaseBrowser().auth.signInWithOtp({ email: target, options });
    setCaptcha(null);
    setCaptchaReset((n) => n + 1);
    setBusy(false);
    if (error) {
      setProblem(AUTH_MESSAGES[authProblem(error, "send") ?? "failed"]);
      return;
    }
    setSent(true);
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const { error } = byPhone
      ? await supabaseBrowser().auth.verifyOtp({ phone: target, token: code, type: "sms" })
      : await supabaseBrowser().auth.verifyOtp({ email: target, token: code, type: "email" });
    setBusy(false);
    if (error) {
      setProblem(AUTH_MESSAGES[authProblem(error, "verify") ?? "wrong-or-expired"]);
      setCode("");
      return;
    }
    onDone();
  };

  return (
    <div className="rounded-xl bg-background border p-3 flex flex-col gap-3">
      <p className="text-sm">
        מטעמי אבטחה צריך לאמת אתכם שוב. נשלח קוד ל־
        <span dir="ltr">{byPhone ? formatPhone(target) : target}</span>.
      </p>
      {!sent ? (
        <>
          <Turnstile onToken={setCaptcha} resetKey={captchaReset} />
          <button type="button" onClick={() => void send()} disabled={busy} className="rounded-xl border py-2 font-medium disabled:opacity-60">
            {busy ? "שולח…" : "שלחו לי קוד"}
          </button>
        </>
      ) : (
        <form onSubmit={verify} className="flex flex-col gap-2">
          <input
            autoFocus
            required
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern={`[0-9]{${otpLength}}`}
            maxLength={otpLength}
            dir="ltr"
            aria-label="קוד אימות"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            className="border rounded-xl px-3 py-2 bg-surface text-center text-2xl tracking-[0.4em] font-mono focus:outline-2 focus:outline-accent"
          />
          <button disabled={busy || code.length < otpLength} className="rounded-xl bg-accent text-accent-foreground py-2 font-medium disabled:opacity-60">
            {busy ? "בודק…" : "אימות"}
          </button>
        </form>
      )}
      {problem && <p className="text-danger text-sm">{problem}</p>}
    </div>
  );
}

/**
 * "Download my data". Fetched rather than linked: a plain link to an expired
 * session saved an error message as the download. This sends the person to
 * sign in and back instead, and says so when the export fails.
 */
function ExportButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setProblem(null);
    const response = await fetch("/api/account/export").catch(() => null);
    setBusy(false);
    if (response?.status === 401) {
      router.replace("/login?next=%2Faccount");
      return;
    }
    if (!response?.ok) {
      setProblem("ההורדה נכשלה. נסו שוב בעוד רגע.");
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = "scan-home-export.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <button onClick={() => void download()} disabled={busy} className="row-link disabled:opacity-60">
        {busy ? "מכין…" : "הורדת הנתונים שלי"}
      </button>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
    </>
  );
}
