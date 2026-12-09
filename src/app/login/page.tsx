import { supabaseConfig } from "@/lib/supabase/config";
import { Logo } from "@/components/Logo";
import { NotConfigured } from "@/components/NotConfigured";
import { LINK_MESSAGES, type LinkProblem } from "@/lib/authErrors";
import { safeNext } from "@/lib/next";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  if (!supabaseConfig()) return <NotConfigured />;
  const { error, next } = await searchParams;
  return (
    <main className="mx-auto max-w-sm md:max-w-md px-5 pt-[max(4rem,env(safe-area-inset-top))] md:pt-28 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="flex flex-col items-center text-center mb-8">
        <Logo size={64} />
        <h1 className="text-2xl font-bold mt-4">scan home</h1>
        <p className="text-muted mt-1">סורקים בבית, והרשימה מתמלאת לבד.</p>
      </div>
      <div className="rounded-2xl bg-surface border p-5 md:p-7 shadow-sm">
        {error && (
          <p role="alert" className="mb-4 text-danger text-sm">
            {LINK_MESSAGES[(error in LINK_MESSAGES ? error : "link") as LinkProblem]}
          </p>
        )}
        <LoginForm next={safeNext(next)} />
      </div>
    </main>
  );
}
