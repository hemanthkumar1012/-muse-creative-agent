import { serverMode } from "@/lib/server/fal";
import type { HealthInfo } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/health - tells the UI whether the server is ready (never reveals the key). */
export async function GET() {
  const info: HealthInfo = {
    mode: serverMode(),
    accessCodeRequired: Boolean(process.env.ACCESS_CODE),
  };
  return Response.json(info);
}
