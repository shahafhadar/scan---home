/** A filled circle with a tick: something has gone through. Decorative; the words beside it say what. */
export function TickMark({ size = 56 }: { size?: number }) {
  return (
    <span className="mx-auto grid place-items-center rounded-full bg-accent" style={{ width: size, height: size }} aria-hidden="true">
      <svg width={size / 2} height={size / 2} viewBox="0 0 24 24" fill="none" stroke="var(--accent-foreground)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path className="check-tick" pathLength="1" d="m5 12.5 4.5 4.5L19 7.5" />
      </svg>
    </span>
  );
}
