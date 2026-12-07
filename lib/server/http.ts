import type { StreamEvent, TurnView, ViewError } from "../types";
import { NotConfiguredError, serverMode } from "./fal";
import { toView } from "./view";

/* ------------------------------------------------------------------ */
/* Friendly errors                                                     */
/* ------------------------------------------------------------------ */

type ErrLike = {
  name?: string;
  message?: string;
  status?: number;
  statusCode?: number;
  code?: string;
  body?: unknown;
  response?: { status?: number };
};

export function errorStatus(err: unknown): number | undefined {
  const e = (err ?? {}) as ErrLike;
  return e.status ?? e.statusCode ?? e.response?.status;
}

/**
 * Turns SDK/network errors into one sentence a user can act on.
 * `retryable` tells the UI whether a plain "Try again" makes sense.
 */
export function friendlyError(err: unknown): { error: ViewError; retryable: boolean; status: number } {
  if (err instanceof NotConfiguredError) {
    return { error: { message: err.message, code: "not_configured" }, retryable: false, status: 503 };
  }
  const e = (err ?? {}) as ErrLike;
  const status = errorStatus(err);
  const raw = `${e.message ?? ""} ${typeof e.body === "string" ? e.body : JSON.stringify(e.body ?? "")}`.toLowerCase();

  if (e.name === "BadRequestError" || (status === 400 && e.message)) {
    return { error: { message: e.message || "That request was not valid.", code: "bad_request" }, retryable: false, status: 400 };
  }
  if (e.name === "AbortError") {
    return { error: { message: "Stopped.", code: "aborted" }, retryable: true, status: 499 };
  }
  if (raw.includes("locked")) {
    return {
      error: {
        message:
          "The fal account behind this app is locked because its credit balance is too low. Add credit at fal.ai/dashboard/billing and try again.",
        code: "account_locked",
      },
      retryable: false,
      status: 402,
    };
  }
  if (status === 403 || raw.includes("forbidden") || raw.includes("permission")) {
    return {
      error: {
        message:
          "The fal key works, but it is not allowed to use fal Agent. Create a key with the Agent (or Full access) permission and put it in FAL_KEY.",
        code: "auth_permission",
      },
      retryable: false,
      status: 403,
    };
  }
  if (status === 401 || raw.includes("unauthorized")) {
    return {
      error: {
        message: "fal did not accept the API key. Check that FAL_KEY holds the complete key (it can look like id:secret).",
        code: "auth_invalid",
      },
      retryable: false,
      status: 401,
    };
  }
  if (status === 402 || raw.includes("balance") || raw.includes("insufficient") || raw.includes("credit")) {
    return {
      error: {
        message: "The fal account behind this app is out of credit. Top up at fal.ai/dashboard/billing and try again.",
        code: "no_credit",
      },
      retryable: false,
      status: 402,
    };
  }
  if (status === 409) {
    return {
      error: { message: "That request changed while it was running. Refresh and try again.", code: "conflict" },
      retryable: true,
      status: 409,
    };
  }
  if (status === 429) {
    return {
      error: { message: "Too many requests right now. Wait a few seconds and try again.", code: "rate_limited" },
      retryable: true,
      status: 429,
    };
  }
  if (status && status >= 500) {
    return {
      error: { message: "fal is having trouble right now. Try again in a moment.", code: "upstream" },
      retryable: true,
      status: 502,
    };
  }
  return {
    error: { message: e.message || "Something went wrong. Try again.", code: e.code || "unknown" },
    retryable: true,
    status: status ?? 500,
  };
}

export function jsonError(err: unknown): Response {
  const { error, retryable, status } = friendlyError(err);
  if (status >= 401 && status !== 499) {
    // Log the upstream status and message (never the key) for the Vercel runtime logs.
    const e = (err ?? {}) as ErrLike;
    console.error("[api error]", errorStatus(err) ?? "-", e.name ?? "", e.message ?? "");
  }
  return Response.json({ error, retryable }, { status });
}

/* ------------------------------------------------------------------ */
/* Access code + simple rate limit                                     */
/* ------------------------------------------------------------------ */

const hits = new Map<string, number[]>();

/**
 * Protects a public deployment:
 * 1. If ACCESS_CODE is set, every request must send it (header x-access-code).
 * 2. A per-IP limit stops one visitor from burning the whole fal balance.
 *    It lives in memory, so it is per server instance: good enough for a demo,
 *    not a replacement for real auth (listed in Version 2).
 */
export function guard(req: Request, opts: { limit?: number; windowMs?: number } = {}): Response | null {
  const code = process.env.ACCESS_CODE;
  if (code && req.headers.get("x-access-code") !== code) {
    return Response.json(
      { error: { message: "This demo is protected. Enter the access code, then try again.", code: "access_code" }, retryable: true },
      { status: 401 },
    );
  }
  if (serverMode() === "unconfigured") {
    return jsonError(new NotConfiguredError());
  }
  if (opts.limit) {
    const windowMs = opts.windowMs ?? 10 * 60 * 1000;
    const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= opts.limit) {
      return Response.json(
        {
          error: {
            message: "You have hit the request limit for this demo. Please wait a few minutes.",
            code: "rate_limited",
          },
          retryable: true,
        },
        { status: 429 },
      );
    }
    recent.push(now);
    hits.set(ip, recent);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* NDJSON streaming                                                    */
/* ------------------------------------------------------------------ */

const encoder = new TextEncoder();
const line = (event: StreamEvent) => encoder.encode(JSON.stringify(event) + "\n");

/**
 * Streams fal response snapshots to the browser as newline-delimited JSON.
 *
 * - Each fal snapshot is the *full* state (not a delta), so the browser simply
 *   replaces what it shows. We skip snapshots that did not change.
 * - A ping every 15 s keeps proxies from closing a quiet connection while a
 *   video renders.
 * - If the browser disconnects we stop observing. That does NOT cancel the task
 *   on fal; the browser can reconnect with GET /api/responses/:id/stream.
 */
export function ndjsonStream(
  req: Request,
  produce: (signal: AbortSignal) => AsyncIterable<unknown> | Promise<AsyncIterable<unknown>>,
): Response {
  const controller = new AbortController();
  req.signal.addEventListener("abort", () => controller.abort(), { once: true });

  const body = new ReadableStream<Uint8Array>({
    async start(stream) {
      let closed = false;
      const send = (event: StreamEvent) => {
        if (closed) return;
        try {
          stream.enqueue(line(event));
        } catch {
          closed = true;
        }
      };
      const ping = setInterval(() => send({ type: "ping" }), 15000);
      let last = "";
      try {
        const iterable = await produce(controller.signal);
        for await (const snapshot of iterable) {
          if (controller.signal.aborted) break;
          const view: TurnView = toView(snapshot);
          const key = JSON.stringify(view);
          if (key === last) continue;
          last = key;
          send({ type: "snapshot", view });
        }
        send({ type: "done" });
      } catch (err) {
        if (!controller.signal.aborted) {
          const { error, retryable } = friendlyError(err);
          console.error("[agent stream]", err);
          send({ type: "error", error, retryable });
        }
      } finally {
        clearInterval(ping);
        if (!closed) {
          closed = true;
          try {
            stream.close();
          } catch {
            /* already closed */
          }
        }
      }
    },
    cancel() {
      controller.abort();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export function newKey(): string {
  return crypto.randomUUID();
}
