import { getFal } from "@/lib/server/fal";
import { guard, jsonError, ndjsonStream } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/responses/:id/stream
 * Re-attaches to a task that is still running: after a page reload, a dropped
 * connection, or a serverless timeout. The task kept running on fal the whole time.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    const fal = getFal();
    return ndjsonStream(req, (signal) => fal.agent.responses.stream(id, { signal }));
  } catch (err) {
    return jsonError(err);
  }
}
