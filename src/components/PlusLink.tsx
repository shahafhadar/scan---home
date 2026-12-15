import Link from "next/link";

/** Where a limit of the free plan is reached: what Plus adds, on /plan. */
export function PlusLink({ children = "מה יש ב־Plus ←" }: { children?: React.ReactNode }) {
  return (
    <Link href="/plan" className="text-accent font-medium whitespace-nowrap">
      {children}
    </Link>
  );
}
