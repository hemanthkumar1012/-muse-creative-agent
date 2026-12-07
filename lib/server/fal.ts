import { createFalClient } from "@fal-ai/client";
import { createMockFal } from "./mock-agent";

/**
 * The only file that talks to the fal SDK directly.
 *
 * We describe the small part of the Agent client we use as our own interface.
 * The SDK is in alpha (@fal-ai/client 1.11.0-alpha.4), so if a method moves,
 * this is the single file to change. It also lets the demo agent
 * (mock-agent.ts) stand in for the real one during UI development.
 */

export type Opts = { signal?: AbortSignal; idempotencyKey?: string };

export interface AgentLike {
  stream(request: unknown, options?: Opts): AsyncIterable<unknown>;
  responses: {
    retrieve(id: string, options?: Opts): Promise<unknown>;
    stream(id: string, options?: Opts): AsyncIterable<unknown>;
    answer(
      id: string,
      body: { input_request_id: string; answer: unknown },
      options?: Opts,
    ): Promise<unknown>;
    cancel(id: string, options?: Opts): Promise<unknown>;
  };
  artifacts: {
    retrieve(id: string, params?: { revision?: 1 }): Promise<unknown>;
  };
  conversations: {
    generationSummary(id: string): Promise<unknown>;
  };
  plans: {
    retrieve(id: string, params: { conversation: string }): Promise<unknown>;
    run(
      id: string,
      params: { conversation: string; expected_revision: number },
      options?: Opts,
    ): Promise<unknown>;
  };
}

export interface StorageLike {
  upload(file: Blob): Promise<string>;
}

export interface FalHandle {
  agent: AgentLike;
  storage: StorageLike;
  mode: "live" | "demo";
}

export function isDemoMode(): boolean {
  return process.env.MOCK_AGENT === "1" || process.env.MOCK_AGENT === "true";
}

function credentials(): string | undefined {
  if (process.env.FAL_KEY) return process.env.FAL_KEY;
  if (process.env.FAL_KEY_ID && process.env.FAL_KEY_SECRET) {
    return `${process.env.FAL_KEY_ID}:${process.env.FAL_KEY_SECRET}`;
  }
  return undefined;
}

export function serverMode(): "live" | "demo" | "unconfigured" {
  if (isDemoMode()) return "demo";
  return credentials() ? "live" : "unconfigured";
}

export class NotConfiguredError extends Error {
  constructor() {
    super(
      "The server has no fal API key. Add FAL_KEY (a key with the AGENT permission) to the environment, or set MOCK_AGENT=1 to try the demo.",
    );
    this.name = "NotConfiguredError";
  }
}

let cached: FalHandle | null = null;

/** Returns one shared client per server instance. */
export function getFal(): FalHandle {
  if (cached) return cached;
  if (isDemoMode()) {
    cached = { ...createMockFal(), mode: "demo" };
    return cached;
  }
  const key = credentials();
  if (!key) throw new NotConfiguredError();
  const client = createFalClient({ credentials: key });
  cached = {
    agent: client.agent as unknown as AgentLike,
    storage: client.storage as unknown as StorageLike,
    mode: "live",
  };
  return cached;
}
