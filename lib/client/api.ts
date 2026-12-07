import type { AnswerBody, ArtifactFile, ChatRequestBody, HealthInfo, StreamEvent, TurnView, ViewError } from "../types";

/** Browser-side helpers for talking to our own API routes (never to fal directly). */

const ACCESS_KEY = "muse.accessCode";

export function getAccessCode(): string {
  try {
    return localStorage.getItem(ACCESS_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setAccessCode(code: string) {
  try {
    localStorage.setItem(ACCESS_KEY, code);
  } catch {
    /* storage unavailable */
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const code = getAccessCode();
  return { ...(code ? { "x-access-code": code } : {}), ...extra };
}

export class ApiError extends Error {
  constructor(
    public error: ViewError,
    public retryable: boolean,
    public status: number,
  ) {
    super(error.message);
  }
}

async function failure(res: Response): Promise<ApiError> {
  try {
    const data = (await res.json()) as { error?: ViewError; retryable?: boolean };
    return new ApiError(data.error ?? { message: `Request failed (${res.status}).` }, Boolean(data.retryable), res.status);
  } catch {
    return new ApiError({ message: `Request failed (${res.status}).` }, res.status >= 500, res.status);
  }
}

export async function getHealth(): Promise<HealthInfo> {
  const res = await fetch("/api/health", { cache: "no-store" });
  if (!res.ok) throw await failure(res);
  return res.json();
}

/**
 * Reads an NDJSON stream line by line and calls `onEvent` for each event.
 * Resolves when the server closes the stream.
 */
async function readStream(res: Response, onEvent: (e: StreamEvent) => void): Promise<void> {
  if (!res.ok) throw await failure(res);
  if (!res.body) throw new ApiError({ message: "The server sent an empty reply." }, true, 500);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        try {
          onEvent(JSON.parse(line) as StreamEvent);
        } catch {
          /* ignore a malformed line */
        }
      }
      newline = buffer.indexOf("\n");
    }
  }
  const rest = buffer.trim();
  if (rest) {
    try {
      onEvent(JSON.parse(rest) as StreamEvent);
    } catch {
      /* ignore */
    }
  }
}

export function startTurn(body: ChatRequestBody, onEvent: (e: StreamEvent) => void, signal: AbortSignal) {
  return fetch("/api/chat", {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
    signal,
  }).then((res) => readStream(res, onEvent));
}

export function resumeTurn(responseId: string, onEvent: (e: StreamEvent) => void, signal: AbortSignal) {
  return fetch(`/api/responses/${encodeURIComponent(responseId)}/stream`, {
    headers: headers(),
    signal,
    cache: "no-store",
  }).then((res) => readStream(res, onEvent));
}

export function answerTurn(
  responseId: string,
  body: { inputRequestId: string; answer: AnswerBody; idempotencyKey: string },
  onEvent: (e: StreamEvent) => void,
  signal: AbortSignal,
) {
  return fetch(`/api/responses/${encodeURIComponent(responseId)}/answer`, {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
    signal,
  }).then((res) => readStream(res, onEvent));
}

export function runPlan(
  planId: string,
  body: { conversationId: string; idempotencyKey: string },
  onEvent: (e: StreamEvent) => void,
  signal: AbortSignal,
) {
  return fetch(`/api/plans/${encodeURIComponent(planId)}/run`, {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
    signal,
  }).then((res) => readStream(res, onEvent));
}

export async function cancelTurn(responseId: string): Promise<TurnView | null> {
  const res = await fetch(`/api/responses/${encodeURIComponent(responseId)}/cancel`, {
    method: "POST",
    headers: headers(),
  });
  if (!res.ok) throw await failure(res);
  const data = (await res.json()) as { view?: TurnView };
  return data.view ?? null;
}

export async function refreshArtifact(artifactId: string): Promise<ArtifactFile[]> {
  const res = await fetch(`/api/artifacts/${encodeURIComponent(artifactId)}`, { headers: headers(), cache: "no-store" });
  if (!res.ok) throw await failure(res);
  const data = (await res.json()) as { files?: ArtifactFile[] };
  return data.files ?? [];
}

export async function getCost(conversationId: string): Promise<{ usd: number; unpriced: number }> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/cost`, {
    headers: headers(),
    cache: "no-store",
  });
  if (!res.ok) throw await failure(res);
  return res.json();
}

export async function uploadFile(file: Blob, name: string): Promise<string> {
  const form = new FormData();
  form.append("file", file, name);
  const res = await fetch("/api/upload", { method: "POST", headers: headers(), body: form });
  if (!res.ok) throw await failure(res);
  const data = (await res.json()) as { url: string };
  return data.url;
}

/** Shrinks a large photo in the browser so it fits the upload limit and uploads fast. */
export async function shrinkImage(file: File, maxSide = 2048, maxBytes = 3.5 * 1024 * 1024): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.type === "image/svg+xml") return file;
  if (file.size <= maxBytes) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/jpeg", 0.88));
}

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
