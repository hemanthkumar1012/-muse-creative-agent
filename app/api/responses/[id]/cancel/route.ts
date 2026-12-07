import { getFal } from "@/lib/server/fal";
import { guard, jsonError } from "@/lib/server/http";
import { toView } from "@/lib/server/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/responses/:id/cancel
 * Asks fal to stop the task on its side. Closing the browser stream alone only
 * stops *watching*; this actually stops the work (charges already made stay).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    const fal = getFal();
    const snapshot = await fal.agent.responses.cancel(id);
    return Response.json({ view: toView(snapshot) });
  } catch (err) {
    return jsonError(err);
  }
}
