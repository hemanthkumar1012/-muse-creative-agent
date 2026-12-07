/**
 * Shared types used by both the server routes and the browser UI.
 *
 * The fal Agent SDK returns a large "response snapshot" object. The server turns
 * each snapshot into the smaller `TurnView` below (see lib/server/view.ts), so the
 * browser only receives what it renders. Keeping our own types here also means an
 * alpha SDK change only touches one adapter file, not the whole UI.
 */

export type ResponseStatus =
  | "queued"
  | "in_progress"
  | "completed"
  | "incomplete"
  | "failed"
  | "cancelled";

export type ResponsePhase =
  | "queued"
  | "running"
  | "waiting_for_input"
  | "cancelling"
  | "finished";

export interface ViewError {
  message: string;
  code?: string;
}

export interface ArtifactFile {
  role: string;
  url: string;
  mimeType: string;
  expiresAt?: string | null;
}

export interface Question {
  id: string;
  text: string;
  multiple: boolean;
  allowText: boolean;
  options: Array<{ id: string; label: string; description?: string }>;
}

export type ViewItem =
  | { type: "text"; id: string; text: string; streaming: boolean }
  | {
      type: "block";
      id: string;
      kind: string;
      revision: number;
      fallbackText: string;
      data: unknown;
    }
  | {
      type: "operation";
      id: string;
      kind: string;
      name: string;
      status: "queued" | "in_progress" | "completed" | "failed" | "cancelled";
      progress?: { completed: number; total?: number; message?: string };
      artifactIds: string[];
      error?: ViewError | null;
    }
  | {
      type: "artifact";
      id: string;
      kind: "media" | "file" | "data" | "composition";
      mediaType?: "image" | "video" | "audio" | "3d";
      files: ArtifactFile[];
      producedBy?: string;
      metadata?: Record<string, unknown>;
    }
  | {
      type: "input_request";
      id: string;
      status: "pending" | "answered" | "rejected" | "expired" | "cancelled";
      prompt: string;
      expiresAt?: string;
      kind: "clarification" | "approval";
      questions?: Question[];
      acceptedAnswers?: Array<"approve" | "reject">;
      target?: { itemId: string; revision: number };
    };

export type ArtifactItem = Extract<ViewItem, { type: "artifact" }>;
export type OperationItem = Extract<ViewItem, { type: "operation" }>;
export type InputRequestItem = Extract<ViewItem, { type: "input_request" }>;
export type BlockItem = Extract<ViewItem, { type: "block" }>;

export interface Activity {
  id: string;
  kind: "tool" | "reasoning";
  label: string;
  status: "running" | "completed";
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
  toolName?: string;
  content?: string;
}

/** A compact, render-ready copy of one fal Agent response snapshot. */
export interface TurnView {
  responseId: string;
  conversationId: string;
  status: ResponseStatus;
  phase: ResponsePhase;
  sequence: number;
  error: ViewError | null;
  items: ViewItem[];
  activities: Activity[];
  finalArtifactIds: string[];
  pendingSubmission?: { inputRequestId: string; error: ViewError } | null;
}

/** One line of the NDJSON stream sent from the server to the browser. */
export type StreamEvent =
  | { type: "snapshot"; view: TurnView }
  | { type: "error"; error: ViewError; retryable: boolean }
  | { type: "ping" }
  | { type: "done" };

/** Something the user attached to a message. */
export type Attachment =
  | {
      kind: "image" | "video" | "file";
      url: string;
      name: string;
      mimeType?: string;
      /** Where it came from: an upload from the device or a pasted link. */
      source: "upload" | "link";
      previewUrl?: string;
    }
  | {
      kind: "artifact";
      artifactId: string;
      name: string;
      mediaType?: string;
      previewUrl?: string;
    };

/** User answers for a clarification or approval request. */
export type AnswerBody =
  | {
      kind: "answers";
      answers: Array<{
        question_id: string;
        selected_option_ids: string[];
        text?: string;
      }>;
    }
  | { kind: "approval"; decision: "approve" | "reject" };

export interface ChatRequestBody {
  text: string;
  attachments: Attachment[];
  conversationId?: string;
  idempotencyKey: string;
  preferences?: {
    quality?: "auto" | "draft" | "best";
    aspect?: "auto" | "square" | "portrait" | "landscape";
    askBeforeGuessing?: boolean;
  };
}

export interface HealthInfo {
  mode: "live" | "demo" | "unconfigured";
  accessCodeRequired: boolean;
}

export const TERMINAL_STATUSES: ResponseStatus[] = [
  "completed",
  "incomplete",
  "failed",
  "cancelled",
];

export function isTerminal(view: Pick<TurnView, "status" | "phase">): boolean {
  return TERMINAL_STATUSES.includes(view.status) || view.phase === "finished";
}

export function isWaitingForUser(view: Pick<TurnView, "phase" | "items">): boolean {
  if (view.phase === "waiting_for_input") return true;
  return view.items.some((i) => i.type === "input_request" && i.status === "pending");
}
