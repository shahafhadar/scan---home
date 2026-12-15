import { NotConfigured } from "@/components/NotConfigured";
import { requireUser } from "@/lib/requireUser";
import { Join } from "./Join";

export const dynamic = "force-dynamic";

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Must be signed in to accept; a signed-out visitor signs in and comes back here.
  const user = await requireUser(`/join/${encodeURIComponent(token)}`);
  if (!user) return <NotConfigured />;
  return (
    <main className="mx-auto max-w-sm px-5 pt-[max(6rem,env(safe-area-inset-top))] text-center">
      <Join token={token} />
    </main>
  );
}
