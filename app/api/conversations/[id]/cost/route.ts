import { getFal } from "@/lib/server/fal";
import { guard, jsonError } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/conversations/:id/cost
 * How much this chat has spent on generations, so users are never surprised.
 * fal reports costs in nano-USD (billionths of a dollar).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    const fal = getFal();
    const summary = (await fal.agent.conversations.generationSummary(id)) as {
      totalCostNanoUsd?: number;
      unpricedRequestCount?: number;
    };
    const nano = typeof summary?.totalCostNanoUsd === "number" ? summary.totalCostNanoUsd : 0;
    return Response.json({
      usd: nano / 1_000_000_000,
      unpriced: summary?.unpricedRequestCount ?? 0,
    });
  } catch (err) {
    return jsonError(err);
  }
}
