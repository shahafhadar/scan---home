/**
 * The empty list's picture: a barcode with the scanner's line passing over it.
 * Decorative: the words next to it say what to do.
 */
const BARS: [number, number][] = [
  [0, 2], [4, 1], [7, 3], [12, 1], [15, 2], [19, 1], [22, 3], [27, 1], [30, 2], [34, 1],
  [37, 3], [42, 1], [45, 2], [49, 1], [52, 3], [57, 1], [60, 2], [64, 1], [67, 2],
];

export function ScanMark() {
  return (
    <div className="relative mx-auto w-44" style={{ "--scan-h": "4.4rem" } as React.CSSProperties} aria-hidden="true">
      <svg viewBox="0 0 69 40" className="block w-full text-foreground/80">
        {BARS.map(([x, w]) => (
          <rect key={x} x={x} y="0" width={w} height="40" fill="currentColor" />
        ))}
      </svg>
      <span className="scan-line absolute inset-x-[-6%] top-0 h-0.5 rounded-full bg-accent shadow-[0_0_14px_2px_var(--accent)]" />
    </div>
  );
}
