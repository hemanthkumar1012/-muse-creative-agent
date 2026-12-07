import { getFal } from "@/lib/server/fal";
import { guard, jsonError, ndjsonStream } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/plans/:id/run   body: { conversationId, idempotencyKey }
 * Runs a plan the agent proposed. We read the plan first to get its current
 * revision (fal rejects a stale revision with 409), then stream the new task.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = guard(req, { limit: 30 });
  if (blocked) return blocked;
  const { id } = await ctx.params;
  let body: { conversationId?: string; idempotencyKey?: string };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  if (!body.conversationId || !body.idempotencyKey) {
    return Response.json({ error: { message: "Missing conversation." }, retryable: false }, { status: 400 });
  }
  const conversation = body.conversationId;
  const idempotencyKey = body.idempotencyKey;

  try {
    const fal = getFal();
    const plan = (await fal.agent.plans.retrieve(id, { conversation })) as { revision?: number };
    const started = (await fal.agent.plans.run(
      id,
      { conversation, expected_revision: plan?.revision ?? 1 },
      { idempotencyKey },
    )) as { id?: string };
    if (!started?.id) throw new Error("The plan did not start. Try again.");
    const responseId = started.id;
    return ndjsonStream(req, (signal) => fal.agent.responses.stream(responseId, { signal }));
  } catch (err) {
    return jsonError(err);
  }
}
