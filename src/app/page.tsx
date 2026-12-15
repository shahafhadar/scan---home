/**
 * What the public address shows while the product is built and tried on the
 * development environment. Deliberately plain: no links out, no scripts, no
 * promises about when. It is replaced by the app itself when the owner
 * decides to release (docs/processes/pull-requests.md on `develop`).
 */
export default function ComingSoon() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <div aria-hidden="true" className="coming-soon-mark">
        <svg viewBox="0 0 48 48" width="72" height="72" fill="none">
          <rect x="3" y="3" width="42" height="42" rx="12" fill="var(--brand)" />
          <path d="M14 25.5l7 7L34.5 17" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <h1 className="text-4xl font-bold tracking-tight" dir="ltr">
        scan home
      </h1>
      <p className="text-2xl font-semibold">בקרוב</p>
      <p className="max-w-sm text-lg opacity-80">רשימת קניות שמתמלאת מסורק ברקודים בבית. אנחנו עוד בונים אותה, ונחזור עם הגרסה הראשונה.</p>
    </main>
  );
}
