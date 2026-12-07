import { getFal } from "@/lib/server/fal";
import { guard, jsonError } from "@/lib/server/http";
import { toArtifactFiles } from "@/lib/server/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/artifacts/:id
 * Returns fresh file URLs for a generated artifact. fal file URLs can expire,
 * so when an old image in the history fails to load, the UI asks for new ones.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    const fal = getFal();
    const artifact = await fal.agent.artifacts.retrieve(id);
    return Response.json({ files: toArtifactFiles(artifact) });
  } catch (err) {
    return jsonError(err);
  }
}
