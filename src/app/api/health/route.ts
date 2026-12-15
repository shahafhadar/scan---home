import { checkHealth, type DatabaseState } from "@/lib/health";
import { query } from "@/server/db";

export const dynamic = "force-dynamic";

const probeDatabase = async (): Promise<DatabaseState> => {
  if (!process.env.DATABASE_URL) return "not_configured";
  await query("SELECT 1");
  return "ok";
};

/** 200 while the database answers, 503 when it does not. */
export async function GET() {
  const report = await checkHealth(probeDatabase);
  return Response.json(report, { status: report.status === "ok" ? 200 : 503, headers: { "cache-control": "no-store" } });
}
