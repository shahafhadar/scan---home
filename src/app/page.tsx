import type { ReactNode } from "react";

/**
 * What the public address shows while the product is built and tried on the
 * development environment: what scan home is and what it can do, with no
 * sign-up and no way to buy, because there is nothing to sign up to yet.
 *
 * Everything said here is something the product does today (it lives on the
 * `develop` branch). The numbers under "מסלולים" are the plans' limits as they
 * are in `plan_limits`: change them here when they change there.
 *
 * No links out, no scripts, no forms, no tracking, no dates.
 */

// ------------------------------------------------------------------ pieces

const Tick = ({ size = 22 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className="shrink-0">
    <circle cx="12" cy="12" r="11" fill="var(--tick)" />
    <path d="M7 12.6l3.3 3.3L17 9" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Line icons, 24px grid. Decorative: the words next to them carry the meaning. */
const ICONS = {
  live: "M3 12h4l3-8 4 16 3-8h4",
  lists: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  barcode: "M4 5v14M7.5 5v14M11 5v14M14 5v14M17.5 5v14M20 5v14",
  people: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  device: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM12 18h.01",
  sms: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
  qr: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v3M14 20h3M20 20h1",
  update: "M21 12a9 9 0 1 1-3-6.7M21 4v5h-5",
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICONS[name]} />
    </svg>
  );
}

function Section({ id, title, lead, children }: { id: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mx-auto w-full max-w-6xl scroll-mt-20 px-5 py-16 md:py-24">
      <div className="reveal mx-auto mb-10 max-w-2xl text-center">
        <h2 id={`${id}-title`} className="text-3xl font-bold leading-tight tracking-tight md:text-4xl">
          {title}
        </h2>
        {lead && <p className="mt-3 text-lg text-muted">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

// -------------------------------------------------------------- the hero art

const SCANS = [
  { name: "חלב 3%", qty: "2" },
  { name: "לחם פרוס", qty: "1" },
  { name: "ביצים L", qty: "1" },
  { name: "יוגורט טבעי", qty: "4" },
  { name: "מלפפונים", qty: "1" },
];

/** A phone with a list that fills as the scanner beside it "beeps". All CSS, and still when motion is turned down. */
function HeroArt() {
  return (
    <div className="relative mx-auto flex w-full max-w-md items-center justify-center gap-5 md:max-w-lg" aria-hidden="true">
      <div className="hero-glow" />

      {/* the scanner on the kitchen counter */}
      <div className="float-slow relative z-10 flex w-20 shrink-0 flex-col items-center gap-3 sm:w-24 md:w-28">
        <div className="relative w-full rounded-3xl border bg-surface p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="led h-2.5 w-2.5 rounded-full bg-tick" />
            <span className="h-1 w-8 rounded-full bg-border" />
          </div>
          <div className="flex h-12 items-stretch justify-center gap-[3px] rounded-xl bg-background p-2">
            {[3, 1, 2, 1, 3, 2, 1, 2, 3, 1].map((w, i) => (
              <span key={i} className="rounded-sm bg-foreground/80" style={{ width: `${w + 1}px` }} />
            ))}
          </div>
          <div className="beam" />
        </div>
        <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">סורק</span>
      </div>

      {/* the phone */}
      <div className="relative z-10 w-48 shrink-0 rounded-[2.2rem] border-[7px] border-foreground/90 bg-surface p-3 shadow-2xl sm:w-56 md:w-60">
        <div className="mx-auto mb-3 h-1.5 w-14 rounded-full bg-foreground/15" />
        <div className="mb-3 flex items-center justify-between px-1">
          <span className="text-sm font-bold">רשימת קניות</span>
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-accent">
            <span className="led h-2 w-2 rounded-full bg-tick" />
            חי
          </span>
        </div>
        <ul className="flex flex-col gap-2">
          {SCANS.map((item, i) => (
            <li
              key={item.name}
              className="scan-item flex items-center gap-2.5 rounded-xl border bg-background px-3 py-2"
              style={{ "--n": i } as React.CSSProperties}
            >
              <Tick size={18} />
              <span className="flex-1 text-sm font-medium">{item.name}</span>
              <span className="rounded-md bg-accent-soft px-1.5 text-xs font-bold text-accent">×{item.qty}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 rounded-xl bg-accent px-3 py-2 text-center text-xs font-bold text-accent-foreground">שלחו לי את הרשימה</div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- data

const STEPS = [
  {
    title: "סורקים",
    text: "נגמר החלב? מעבירים את הברקוד מול הסורק, וזה נרשם.",
  },
  {
    title: "הרשימה מתעדכנת",
    text: "המוצר מופיע ברשימה בזמן אמת, אצל כל מי שבבית. מוצר חדש מקבל שם פעם אחת, ומאותו רגע הוא מוכר.",
  },
  {
    title: "קונים",
    text: "הרשימה בטלפון, או בהודעה לפני שיוצאים. מסמנים מה שנקנה, וכולם רואים.",
  },
];

const FEATURES: { icon: keyof typeof ICONS; title: string; text: string; plus?: boolean }[] = [
  { icon: "live", title: "רשימה חיה לכל הבית", text: "סורקים פעם אחת, והמוצר מופיע אצל כולם בתוך רגע. בלי רענון ובלי הודעות." },
  { icon: "barcode", title: "מוצרים שנלמדים", text: "מוצר שלא הכרנו מקבל שם פעם אחת. בפעם הבאה הסורק כבר יודע מה זה." },
  { icon: "people", title: "כל אחד בתפקיד שלו", text: "בעלים, חברים וצופים. מזמינים במייל, ומחליטים מי רק רואה ומי גם משנה." },
  { icon: "lists", title: "כמה רשימות", text: "סופר, פארם ומאפייה. רשימה ראשית אחת, וסורק שממלא רשימה משלו.", plus: true },
  { icon: "device", title: "כמה סורקים", text: "סורק במטבח, סורק במזווה, ועוד אחד בכניסה. כולם באותו בית.", plus: true },
  { icon: "sms", title: "הרשימה בהודעה", text: "שולחים את הרשימה בהודעה לטלפון, ממש לפני שיוצאים לקנות." },
  { icon: "chart", title: "היסטוריה ותובנות", text: "מה נקנה הכי הרבה, כל כמה זמן, ומה כנראה עומד להיגמר לפני שנגמר.", plus: true },
  { icon: "qr", title: "מוסיפים סורק בשנייה", text: "בקופסה יש כרטיס עם QR. סורקים אותו בטלפון, והסורק בבית שלכם." },
  { icon: "update", title: "מתעדכן לבד, ובטוח", text: "גרסאות חדשות מותקנות בשקט, כשאף אחד לא סורק. כל גרסה נחתמת ונבדקת לפני שהיא עולה, ואם משהו לא עובד הסורק חוזר לגרסה הקודמת." },
];

const MORE = ["כניסה בלי סיסמה, עם מייל", "עברית מלאה, מימין לשמאל", "עובד בדפדפן, בלי חנות אפליקציות", "מתאים לטלפון ולמחשב"];

const FREE = [
  "סורק אחד בבית",
  "רשימה אחת",
  "עד 3 אנשים בבית",
  "3 שליחות של הרשימה ב־SMS בחודש",
  "היסטוריית סריקות של 30 יום",
];
const PLUS = [
  "עד 5 סורקים בבית",
  "עד 10 רשימות, וכל סורק ממלא רשימה אחרת",
  "בלי הגבלה על מספר האנשים בבית",
  "30 שליחות של הרשימה ב־SMS בחודש",
  "כל היסטוריית הסריקות, ותובנות: מה נקנה הכי הרבה ומה כנראה עומד להיגמר",
  "כל מי שבבית נהנה, ולא רק מי שהפעיל",
];

// -------------------------------------------------------------------- page

export default function Landing() {
  return (
    <>
      <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-5">
          <a href="#top" className="flex items-center gap-2.5 font-bold" dir="ltr">
            <svg viewBox="0 0 48 48" width="28" height="28" aria-hidden="true" fill="none">
              <rect x="3" y="3" width="42" height="42" rx="12" fill="var(--brand)" />
              <path d="M14 25.5l7 7L34.5 17" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            scan home
          </a>
          <nav aria-label="בעמוד" className="hidden items-center gap-6 text-sm font-medium text-muted md:flex">
            <a href="#how" className="hover:text-foreground">איך זה עובד</a>
            <a href="#features" className="hover:text-foreground">יכולות</a>
            <a href="#plans" className="hover:text-foreground">מסלולים</a>
          </nav>
          <span className="rounded-full bg-accent-soft px-3 py-1 text-sm font-bold text-accent">בקרוב</span>
        </div>
      </header>

      <main id="top">
        {/* ------------------------------------------------------------ hero */}
        <div className="relative overflow-hidden">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-16 pt-14 md:grid-cols-2 md:gap-8 md:pb-24 md:pt-20">
            <div className="flex flex-col items-start gap-6">
              <span className="hero-in inline-flex items-center gap-2 rounded-full border bg-surface px-3.5 py-1.5 text-sm font-semibold" style={{ "--d": 0 } as React.CSSProperties}>
                <span className="led h-2 w-2 rounded-full bg-tick" />
                בונים עכשיו, והגרסה הראשונה בקרוב
              </span>
              <h1 className="hero-in text-4xl font-extrabold leading-[1.1] tracking-tight sm:text-5xl md:text-6xl" style={{ "--d": 1 } as React.CSSProperties}>
                סורקים בבית.
                <br />
                <span className="text-accent">הרשימה מתמלאת לבד.</span>
              </h1>
              <p className="hero-in max-w-xl text-xl leading-relaxed text-muted" style={{ "--d": 2 } as React.CSSProperties}>
                סורק ברקוד קטן במטבח, ואפליקציה שמתעדכנת בזמן אמת אצל כל מי שבבית. כשיוצאים לקנות, הרשימה כבר מחכה בטלפון.
              </p>
              <ul className="hero-in flex flex-col gap-2.5 text-lg font-medium" style={{ "--d": 3 } as React.CSSProperties}>
                {["בלי להקליד אף מוצר", "כל הבית על אותה רשימה, בזמן אמת", "האפליקציה בדפדפן, בלי להתקין כלום"].map((text) => (
                  <li key={text} className="flex items-center gap-3">
                    <Tick />
                    {text}
                  </li>
                ))}
              </ul>
              <div className="hero-in flex flex-wrap items-center gap-3 pt-2" style={{ "--d": 4 } as React.CSSProperties}>
                <a href="#how" className="rounded-2xl bg-accent px-6 py-3.5 text-lg font-bold text-accent-foreground shadow-lg transition-transform hover:-translate-y-0.5 active:scale-[0.98]">
                  איך זה עובד
                </a>
                <a href="#plans" className="rounded-2xl border bg-surface px-6 py-3.5 text-lg font-bold transition-transform hover:-translate-y-0.5 active:scale-[0.98]">
                  מה כלול
                </a>
              </div>
            </div>
            <HeroArt />
          </div>
        </div>

        {/* ------------------------------------------------------- how it works */}
        <div className="border-y bg-surface">
          <Section id="how" title="שלושה צעדים, ואף אחד מהם הוא לא הקלדה" lead="מהרגע שנגמר משהו ועד שהוא בעגלה.">
            <ol className="grid gap-5 md:grid-cols-3">
              {STEPS.map((step, i) => (
                <li key={step.title} className="reveal card-lift relative flex flex-col gap-3 rounded-3xl border bg-background p-6">
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent text-xl font-extrabold text-accent-foreground">{i + 1}</span>
                  <h3 className="text-xl font-bold">{step.title}</h3>
                  <p className="text-muted">{step.text}</p>
                </li>
              ))}
            </ol>
          </Section>
        </div>

        {/* ------------------------------------------------------------ features */}
        <Section id="features" title="הרבה יותר מרשימה" lead="כל מה שבית עמוס צריך כדי שאף אחד לא ישכח חלב.">
          <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="reveal card-lift flex flex-col gap-3 rounded-3xl border bg-surface p-6">
                <div className="flex items-center justify-between">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                    <Icon name={feature.icon} />
                  </span>
                  {feature.plus && <span className="rounded-full bg-accent px-3 py-1 text-xs font-bold text-accent-foreground">Plus</span>}
                </div>
                <h3 className="text-xl font-bold">{feature.title}</h3>
                <p className="text-muted">{feature.text}</p>
              </li>
            ))}
          </ul>
          <ul className="reveal mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-base font-medium">
            {MORE.map((text) => (
              <li key={text} className="flex items-center gap-2.5">
                <Tick size={20} />
                {text}
              </li>
            ))}
          </ul>
        </Section>

        {/* --------------------------------------------------------------- plans */}
        <div className="border-t bg-surface">
          <Section id="plans" title="מתחילים בחינם. מוסיפים כשצריך." lead="מנוי אחד לכל הבית, לא לכל אדם: כשהבית ב־Plus, כולם נהנים.">
            <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2">
              <div className="reveal card-lift flex flex-col gap-5 rounded-3xl border bg-background p-7">
                <div>
                  <h3 className="text-2xl font-bold">חינמי</h3>
                  <p className="mt-1 text-muted">כל מה שצריך כדי להתחיל.</p>
                </div>
                <ul className="flex flex-col gap-3">
                  {FREE.map((text) => (
                    <li key={text} className="flex items-start gap-3">
                      <Tick />
                      {text}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="reveal plus-card relative flex flex-col gap-5 rounded-3xl border-2 border-accent bg-background p-7 shadow-xl">
                <span className="absolute -top-3.5 start-6 rounded-full bg-accent px-4 py-1 text-sm font-bold text-accent-foreground">הכול כלול</span>
                <div>
                  <h3 className="text-2xl font-bold">Plus</h3>
                  <p className="mt-1 text-muted">כשהבית גדל, והרשימה כבר לא מספיקה.</p>
                </div>
                <ul className="flex flex-col gap-3">
                  {PLUS.map((text) => (
                    <li key={text} className="flex items-start gap-3 font-medium">
                      <Tick />
                      {text}
                    </li>
                  ))}
                </ul>
                <div className="mt-auto rounded-2xl bg-accent-soft px-4 py-3 text-center font-bold text-accent">14 יום ניסיון חינם, בלי כרטיס אשראי</div>
              </div>
            </div>
          </Section>
        </div>

        {/* ------------------------------------------------------------- closing */}
        <section aria-labelledby="soon-title" className="mx-auto w-full max-w-4xl px-5 py-20 text-center md:py-28">
          <div className="reveal flex flex-col items-center gap-5">
            <svg viewBox="0 0 48 48" width="64" height="64" aria-hidden="true" fill="none">
              <rect x="3" y="3" width="42" height="42" rx="12" fill="var(--brand)" />
              <path d="M14 25.5l7 7L34.5 17" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h2 id="soon-title" className="text-3xl font-extrabold leading-tight tracking-tight md:text-5xl">
              הרשימה הבאה שלכם תתמלא לבד
            </h2>
            <p className="max-w-xl text-lg text-muted">אנחנו עוד בונים את זה, ונחזור עם הגרסה הראשונה.</p>
          </div>
        </section>
      </main>

      <footer className="border-t py-8 text-center text-sm text-muted">
        <span dir="ltr">scan home</span> · בקרוב
      </footer>
    </>
  );
}
