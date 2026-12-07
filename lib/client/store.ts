import type { AnswerBody, Attachment, ChatRequestBody, TurnView, ViewError } from "../types";

/**
 * Conversation history, saved in the browser (localStorage).
 *
 * Why the browser and not fal's conversation list? Every visitor of this demo
 * shares one fal API key, so listing conversations from fal would show each
 * visitor everyone else's chats. Keeping history per browser keeps it private
 * without building login. Real accounts are the first item in Version 2.
 */

export type TurnStatus = "sending" | "streaming" | "waiting" | "done" | "error" | "stopped";

export interface Turn {
  id: string;
  /** What the user sent. Empty for turns started by a button (for example "Run plan"). */
  userText: string;
  attachments: Attachment[];
  createdAt: number;
  status: TurnStatus;
  view?: TurnView;
  error?: ViewError & { retryable?: boolean };
  /** Saved so a failed send can be retried with the same idempotency key. */
  request?: ChatRequestBody;
  /** Labels of answers the user gave, keyed by input request id, for display. */
  answers?: Record<string, string>;
  /** Saved answer body, so a lost acknowledgement can be retried with the same key. */
  lastAnswer?: { inputRequestId: string; answer: AnswerBody; idempotencyKey: string };
}

export interface Thread {
  id: string;
  title: string;
  conversationId?: string;
  createdAt: number;
  updatedAt: number;
  turns: Turn[];
  costUsd?: number;
}

const KEY = "muse.threads.v1";
const MAX_THREADS = 40;

export function loadThreads(): Thread[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Thread[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => t && typeof t.id === "string" && Array.isArray(t.turns))
      .map((t) => ({
        ...t,
        // A turn that was mid-send when the tab closed never reached fal.
        turns: t.turns.map((turn) =>
          turn.status === "sending" && !turn.view
            ? { ...turn, status: "error" as const, error: { message: "This message was not sent.", retryable: true } }
            : turn,
        ),
      }));
  } catch {
    return [];
  }
}

export function saveThreads(threads: Thread[]) {
  const sorted = [...threads].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_THREADS);
  try {
    localStorage.setItem(KEY, JSON.stringify(sorted));
  } catch {
    // Storage full: drop the oldest half and try once more.
    try {
      localStorage.setItem(KEY, JSON.stringify(sorted.slice(0, Math.ceil(sorted.length / 2))));
    } catch {
      /* give up quietly; the current session still works */
    }
  }
}

export function titleFrom(text: string, attachments: Attachment[]): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean) return clean.length > 52 ? clean.slice(0, 50).trimEnd() + "…" : clean;
  if (attachments.length) return `Edit ${attachments[0].name}`;
  return "New chat";
}

/** The newest image in a thread, used as its thumbnail in the sidebar. */
export function threadThumbnail(thread: Thread): string | undefined {
  for (let i = thread.turns.length - 1; i >= 0; i--) {
    const items = thread.turns[i].view?.items ?? [];
    for (let j = items.length - 1; j >= 0; j--) {
      const item = items[j];
      if (item.type === "artifact" && item.mediaType === "image" && item.files[0]?.url) return item.files[0].url;
    }
  }
  return undefined;
}
