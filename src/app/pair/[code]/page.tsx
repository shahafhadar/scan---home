import { NotConfigured } from "@/components/NotConfigured";
import { requireUser } from "@/lib/requireUser";
import { Pair } from "./Pair";

export const dynamic = "force-dynamic";

/** Where the QR on a device's card leads. */
export default async function PairPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const user = await requireUser(`/pair/${encodeURIComponent(code)}`);
  if (!user) return <NotConfigured />;
  return (
    <main className="mx-auto max-w-sm px-5 pt-[max(6rem,env(safe-area-inset-top))] text-center">
      <Pair code={decodeURIComponent(code)} />
    </main>
  );
}
