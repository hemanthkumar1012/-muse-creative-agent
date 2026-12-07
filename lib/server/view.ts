import type {
  Activity,
  ArtifactFile,
  Question,
  ResponsePhase,
  ResponseStatus,
  TurnView,
  ViewError,
  ViewItem,
} from "../types";

/**
 * Converts one raw fal Agent response snapshot (AgentResponseView) into our
 * compact TurnView.
 *
 * Why this file exists:
 * - The SDK is alpha, so we read its fields defensively in one place.
 * - `output_text`, `artifacts` and `pending_inputs` are getters on the SDK object,
 *   and getters are lost by JSON.stringify. We walk `output` ourselves instead.
 * - We drop large fields (tool arguments/outputs) the UI never shows, which keeps
 *   the stream small and lets the browser store history in localStorage.
 */

type Json = Record<string, unknown>;

const asObj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asStr = (v: unknown, fallback = ""): string =>
  typeof v === "string" ? v : fallback;
const asNum = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

const MAX_TEXT = 4000;
const clip = (s: string, max = MAX_TEXT) => (s.length > max ? s.slice(0, max) + "…" : s);

export function toError(raw: unknown): ViewError | null {
  if (!raw) return null;
  const o = asObj(raw);
  const message =
    asStr(o.message) || asStr(o.detail) || asStr(o.error) || asStr(o.code) || "Something went wrong.";
  const code = asStr(o.code) || asStr(o.type) || undefined;
  return { message, code };
}

function toFiles(raw: unknown): ArtifactFile[] {
  return asArr(raw)
    .map((f) => {
      const o = asObj(f);
      return {
        role: asStr(o.role, "primary"),
        url: asStr(o.url),
        mimeType: asStr(o.mime_type),
        expiresAt: (o.url_expires_at as string | null | undefined) ?? null,
      };
    })
    .filter((f) => f.url);
}

function toQuestions(raw: unknown): Question[] {
  return asArr(raw).map((q) => {
    const o = asObj(q);
    return {
      id: asStr(o.id),
      text: asStr(o.text),
      multiple: Boolean(o.multiple),
      allowText: Boolean(o.allow_text),
      options: asArr(o.options).map((opt) => {
        const p = asObj(opt);
        return {
          id: asStr(p.id),
          label: asStr(p.label),
          description: asStr(p.description) || undefined,
        };
      }),
    };
  });
}

function artifactItem(raw: unknown): ViewItem | null {
  const o = asObj(raw);
  const id = asStr(o.id);
  if (!id) return null;
  return {
    type: "artifact",
    id,
    kind: (asStr(o.kind, "media") as "media" | "file" | "data" | "composition"),
    mediaType: (asStr(o.media_type) || undefined) as
      | "image"
      | "video"
      | "audio"
      | "3d"
      | undefined,
    files: toFiles(o.files),
    producedBy: asStr(o.produced_by) || undefined,
    metadata: o.metadata ? asObj(o.metadata) : undefined,
  };
}

function inputRequestItem(raw: unknown): ViewItem | null {
  const o = asObj(raw);
  const id = asStr(o.id);
  if (!id) return null;
  const kind = asStr(o.kind) === "approval" ? "approval" : "clarification";
  const target = asObj(o.target);
  return {
    type: "input_request",
    id,
    status: (asStr(o.status, "pending") as
      | "pending"
      | "answered"
      | "rejected"
      | "expired"
      | "cancelled"),
    prompt: asStr(o.prompt),
    expiresAt: asStr(o.expires_at) || undefined,
    kind,
    questions: kind === "clarification" ? toQuestions(o.questions) : undefined,
    acceptedAnswers:
      kind === "approval"
        ? (asArr(o.accepted_answers).filter(
            (a) => a === "approve" || a === "reject",
          ) as Array<"approve" | "reject">)
        : undefined,
    target:
      kind === "approval"
        ? { itemId: asStr(target.item_id), revision: asNum(target.revision) ?? 0 }
        : undefined,
  };
}

function toActivities(raw: unknown): Activity[] {
  return asArr(raw).map((a) => {
    const o = asObj(a);
    const kind = asStr(o.kind) === "reasoning" ? "reasoning" : "tool";
    return {
      id: asStr(o.id),
      kind,
      label: clip(asStr(o.label, kind === "tool" ? "Using a tool" : "Thinking"), 200),
      status: asStr(o.status) === "completed" ? "completed" : "running",
      startedAt: asNum(o.started_at),
      endedAt: asNum(o.ended_at),
      durationMs: asNum(o.duration_ms),
      toolName: kind === "tool" ? asStr(o.name) || undefined : undefined,
      content: kind === "reasoning" ? clip(asStr(o.content), 1500) || undefined : undefined,
    };
  });
}

export function toView(snapshot: unknown): TurnView {
  const r = asObj(snapshot);
  const fal = asObj(r.fal);
  const items: ViewItem[] = [];
  const seen = new Set<string>();
  const push = (item: ViewItem | null) => {
    if (!item) return;
    const key = `${item.type}:${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  for (const entry of asArr(r.output)) {
    const o = asObj(entry);
    switch (o.type) {
      case "message": {
        const streaming = asStr(o.status) === "in_progress";
        asArr(o.content).forEach((part, index) => {
          const p = asObj(part);
          if (p.type === "output_text") {
            const text = asStr(p.text);
            if (text.trim()) {
              push({ type: "text", id: `${asStr(o.id)}:${index}`, text: clip(text, 20000), streaming });
            }
          } else if (p.type === "fal.block") {
            push({
              type: "block",
              id: asStr(p.id) || `${asStr(o.id)}:${index}`,
              kind: asStr(p.kind, "block"),
              revision: asNum(p.revision) ?? 0,
              fallbackText: clip(asStr(p.fallback_text)),
              data: p.data ?? null,
            });
          }
        });
        break;
      }
      case "fal.operation": {
        const progress = asObj(o.progress);
        push({
          type: "operation",
          id: asStr(o.id),
          kind: asStr(o.kind),
          name: asStr(o.name, "Generating"),
          status: (asStr(o.status, "in_progress") as
            | "queued"
            | "in_progress"
            | "completed"
            | "failed"
            | "cancelled"),
          progress: o.progress
            ? {
                completed: asNum(progress.completed) ?? 0,
                total: asNum(progress.total),
                message: asStr(progress.message) || undefined,
              }
            : undefined,
          artifactIds: asArr(o.artifact_ids).map((x) => asStr(x)).filter(Boolean),
          error: toError(o.error),
        });
        break;
      }
      case "fal.artifact":
        push(artifactItem(o));
        break;
      case "fal.input_request":
        push(inputRequestItem(o));
        break;
      default:
        break;
    }
  }

  // The SDK also exposes these as getters. Read them in case an item only
  // appears there (getters are not part of `output` when serialised).
  try {
    for (const a of asArr((snapshot as { artifacts?: unknown }).artifacts)) push(artifactItem(a));
  } catch {
    /* getter not available */
  }
  try {
    for (const p of asArr((snapshot as { pending_inputs?: unknown }).pending_inputs)) {
      push(inputRequestItem(p));
    }
  } catch {
    /* getter not available */
  }

  const pending = asObj(fal.pending_submission);

  return {
    responseId: asStr(r.id),
    conversationId: asStr(fal.conversation_id),
    status: (asStr(r.status, "in_progress") as ResponseStatus),
    phase: (asStr(fal.phase, "running") as ResponsePhase),
    sequence: asNum(fal.sequence_number) ?? 0,
    error: toError(r.error),
    items,
    activities: toActivities(fal.activities),
    finalArtifactIds: asArr(fal.final_artifact_ids).map((x) => asStr(x)).filter(Boolean),
    pendingSubmission: pending.input_request_id
      ? {
          inputRequestId: asStr(pending.input_request_id),
          error: toError(pending.error) ?? { message: "Your answer could not be applied." },
        }
      : null,
  };
}

export function toArtifactFiles(artifact: unknown): ArtifactFile[] {
  return toFiles(asObj(artifact).files);
}
