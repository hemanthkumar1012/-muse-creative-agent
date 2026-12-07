import type { Attachment, ChatRequestBody } from "../types";
import { isDemoMode } from "./fal";

/**
 * Builds the fal Agent request body from what the user typed and attached.
 *
 * fal input parts we use:
 *   input_text          - the message
 *   input_image         - an image by URL (uploads are stored on fal storage first)
 *   input_file          - a video or other file by URL, with its MIME type
 *   fal.input_artifact  - something the agent generated earlier in this chat
 */

const MAX_TEXT = 4000;
const MAX_ATTACHMENTS = 6;

export class BadRequestError extends Error {
  status = 400;
  name = "BadRequestError";
}

function isHttpUrl(value: string): boolean {
  // The demo agent stores uploads as data: URLs instead of on fal storage.
  if (isDemoMode() && value.startsWith("data:")) return true;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function partFor(a: Attachment): Record<string, unknown> {
  if (a.kind === "artifact") {
    if (!a.artifactId) throw new BadRequestError("Attachment is missing its artifact id.");
    return { type: "fal.input_artifact", artifact_id: a.artifactId };
  }
  if (!isHttpUrl(a.url)) throw new BadRequestError(`"${a.name}" is not a valid http(s) link.`);
  if (a.kind === "image") return { type: "input_image", image_url: a.url };
  return {
    type: "input_file",
    file_url: a.url,
    ...(a.mimeType ? { mime_type: a.mimeType } : a.kind === "video" ? { mime_type: "video/mp4" } : {}),
  };
}

function preferenceText(prefs: ChatRequestBody["preferences"]): string | null {
  if (!prefs) return null;
  const notes: string[] = [];
  if (prefs.quality === "draft") notes.push("Prefer fast, low-cost models; this is a draft.");
  if (prefs.quality === "best") notes.push("Prefer the highest-quality models, even if slower.");
  if (prefs.aspect === "square") notes.push("Use a square 1:1 aspect ratio.");
  if (prefs.aspect === "portrait") notes.push("Use a portrait 9:16 aspect ratio.");
  if (prefs.aspect === "landscape") notes.push("Use a landscape 16:9 aspect ratio.");
  return notes.length ? `(User preferences: ${notes.join(" ")})` : null;
}

export function parseChatBody(raw: unknown): ChatRequestBody {
  const b = (raw ?? {}) as Partial<ChatRequestBody>;
  const text = typeof b.text === "string" ? b.text.trim() : "";
  const attachments = Array.isArray(b.attachments) ? b.attachments : [];
  if (!text && attachments.length === 0) throw new BadRequestError("Type a message or attach something first.");
  if (text.length > MAX_TEXT) throw new BadRequestError(`Messages can be up to ${MAX_TEXT} characters.`);
  if (attachments.length > MAX_ATTACHMENTS) {
    throw new BadRequestError(`You can attach up to ${MAX_ATTACHMENTS} items per message.`);
  }
  if (typeof b.idempotencyKey !== "string" || b.idempotencyKey.length < 8) {
    throw new BadRequestError("Missing request key.");
  }
  return {
    text,
    attachments,
    conversationId: typeof b.conversationId === "string" && b.conversationId ? b.conversationId : undefined,
    idempotencyKey: b.idempotencyKey,
    preferences: b.preferences,
  };
}

export function buildAgentRequest(body: ChatRequestBody): Record<string, unknown> {
  const content: Record<string, unknown>[] = [];
  const text = body.text || "Use the attached media.";
  content.push({ type: "input_text", text });
  const prefs = preferenceText(body.preferences);
  if (prefs) content.push({ type: "input_text", text: prefs });
  for (const a of body.attachments) content.push(partFor(a));

  const request: Record<string, unknown> = {
    input: [{ role: "user", content }],
  };
  if (body.conversationId) request.conversation = body.conversationId;
  if (body.preferences?.askBeforeGuessing !== false) {
    // Ask a clarifying question instead of guessing when the request is ambiguous.
    request.fal = { on_ambiguity: "ask" };
  }
  return request;
}
