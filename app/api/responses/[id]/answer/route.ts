import { getFal, type FalHandle } from "@/lib/server/fal";
import { friendlyError, guard, jsonError, ndjsonStream } from "@/lib/server/http";
import type { AnswerBody } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface Body {
  inputRequestId?: string;
  answer?: AnswerBody;
  idempotencyKey?: string;
}

function validAnswer(a: AnswerBody | undefined): a is AnswerBody {
  if (!a) return false;
  if (a.kind === "approval") return a.decision === "approve" || a.decision === "reject";
  if (a.kind === "answers") {
    return (
      Array.isArray(a.answers) &&
      a.answers.length >= 1 &&
      a.answers.length <= 20 &&
      a.answers.every(
        (x) =>
          typeof x.question_id === "string" &&
          Array.isArray(x.selected_option_ids) &&
          (x.selected_option_ids.length > 0 || (typeof x.text === "string" && x.text.trim().length > 0)),
      )
    );
  }
  return false;
}

/**
 * POST /api/responses/:id/answer
 * Sends the user's answer to a clarification question or an approval, then keeps
 * streaming the same task so the reply arrives in one round trip.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = guard(req, { limit: 60 });
  if (blocked) return blocked;
  const { id } = await ctx.params;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return Response.json({ error: { message: "Invalid answer." }, retryable: false }, { status: 400 });
  }
  if (!body.inputRequestId || !validAnswer(body.answer) || !body.idempotencyKey) {
    return Response.json(
      { error: { message: "Please answer every question before continuing." }, retryable: false },
      { status: 400 },
    );
  }

  let fal: FalHandle;
  try {
    fal = getFal();
  } catch (err) {
    return jsonError(err);
  }

  try {
    // Same key + same body on retry means fal applies the answer only once.
    await fal.agent.responses.answer(
      id,
      { input_request_id: body.inputRequestId, answer: body.answer },
      { idempotencyKey: body.idempotencyKey },
    );
  } catch (err) {
    const { error, retryable, status } = friendlyError(err);
    return Response.json({ error, retryable }, { status });
  }

  return ndjsonStream(req, (signal) => fal.agent.responses.stream(id, { signal }));
}
