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
    <main className="mx-auto max-w-sm md:max-w-md px-5 pt-[max(3.5rem,env(safe-area-inset-top))] md:pt-28 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center gap-2.5">
        <Logo size={36} />
        <span className="font-semibold tracking-tight">scan home</span>
      </div>
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight mt-10 mb-8">סורקים בבית, והרשימה מתמלאת לבד.</h1>
      {error && (
        <p role="alert" className="mb-4 text-danger text-sm">
          {LINK_MESSAGES[(error in LINK_MESSAGES ? error : "link") as LinkProblem]}
        </p>
      )}
      <LoginForm next={safeNext(next)} />
    </main>
  );
}
