"use client";
import { useRouter } from "next/navigation";
import { useUpgrade } from "@/components/UpgradeSheet";
import type { Moment } from "@/lib/upgrade";

/**
 * "What is in Plus": opens the offer when there is one to make, and goes to
 * the plan page when there is not (the trial is spent, or it is on Plus
 * already). For a person who asked, not for a limit that stopped them: that
 * one opens the offer by itself (see UpgradeProvider).
 */
export function PlusButton({
  moment,
  onUpgraded,
  children = "מה יש ב־Plus ←",
}: {
  moment: Moment;
  onUpgraded?: () => void;
  children?: React.ReactNode;
}) {
  const { offer } = useUpgrade();
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={async () => {
        if (!(await offer(moment, { force: true, onUpgraded }))) router.push("/plan");
      }}
      className="text-accent font-medium whitespace-nowrap"
    >
      {children}
    </button>
  );
}
