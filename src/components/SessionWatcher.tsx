"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

/**
 * Notices a session that ends while a page is open -- it expired and could
 * not be renewed, it was signed out on another tab, or everywhere, or the
 * account was suspended -- and goes to the sign-in page, coming back here
 * afterwards. Without it a page would sit there showing an empty list,
 * because the database (rightly) stops answering. Renders nothing.
 */
export function SessionWatcher() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const { data } = supabaseBrowser().auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      router.replace(pathname && pathname !== "/" ? `/login?next=${encodeURIComponent(pathname)}` : "/login");
      router.refresh();
    });
    return () => data.subscription.unsubscribe();
  }, [router, pathname]);

  return null;
}
