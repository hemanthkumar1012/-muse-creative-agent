import { getFal, type FalHandle } from "@/lib/server/fal";
import { guard, jsonError, ndjsonStream } from "@/lib/server/http";
import { buildAgentRequest, parseChatBody } from "@/lib/server/request";
import type { ChatRequestBody } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Videos can take minutes. If the function hits this limit the browser
// reconnects through /api/responses/:id/stream, so nothing is lost.
export const maxDuration = 300;

/**
 * POST /api/chat
 * Starts one agent task (a "response") and streams its snapshots back as NDJSON.
 */
export async function POST(req: Request) {
  const blocked = guard(req, { limit: 30 });
  if (blocked) return blocked;

  let body: ChatRequestBody;
  try {
    body = parseChatBody(await req.json());
  } catch (err) {
    return jsonError(err);
  }

  let fal: FalHandle;
  try {
    fal = getFal();
  } catch (err) {
    return jsonError(err);
  }

  const request = buildAgentRequest(body);
  return ndjsonStream(req, (signal) =>
    // The idempotency key comes from the browser and is reused on retry, so a
    // dropped connection never creates (and bills) the same task twice.
    fal.agent.stream(request, { signal, idempotencyKey: body.idempotencyKey }),
  );
}
