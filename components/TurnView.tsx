"use client";

import type { ReactNode } from "react";
import type { AnswerBody, ArtifactItem, Attachment, OperationItem, ViewItem } from "@/lib/types";
import { isTerminal } from "@/lib/types";
import type { Turn } from "@/lib/client/store";
import { Markdown } from "./Markdown";
import { AgentSteps, BlockCard, InputRequestCard, MediaCard, ProgressCard, type MediaActions } from "./cards";
import { IconAlert, IconImage, IconLayers, IconRefresh, IconVideo } from "./icons";

export interface TurnHandlers extends MediaActions {
  onAnswer: (turn: Turn, inputRequestId: string, answer: AnswerBody, label: string) => void;
  onRetry: (turn: Turn) => void;
  onContinue: () => void;
  onRunPlan: (turn: Turn, planId: string) => void;
}

function AttachmentChip({ a }: { a: Attachment }) {
  const isVideo = a.kind === "video" || (a.kind === "artifact" && a.mediaType === "video");
  return (
    <span className="att-chip">
      {a.previewUrl && !isVideo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={a.previewUrl} alt="" />
      ) : isVideo ? (
        <IconVideo size={14} />
      ) : (
        <IconImage size={14} />
      )}
      <span>{a.name}</span>
    </span>
  );
}

/**
 * Groups consecutive media into one grid so several images sit side by side.
 * A finished generation step is hidden when its results are on screen: the
 * media card already names the model, so the extra line would only add noise.
 */
function groupItems(items: ViewItem[]): Array<ViewItem | ArtifactItem[]> {
  const shown = new Set(items.filter((i) => i.type === "artifact").map((i) => i.id));
  const visible = items.filter(
    (i) => !(i.type === "operation" && i.status === "completed" && i.artifactIds.length > 0 && i.artifactIds.every((id) => shown.has(id))),
  );
  const out: Array<ViewItem | ArtifactItem[]> = [];
  for (const item of visible) {
    const last = out[out.length - 1];
    if (item.type === "artifact" && item.kind === "media") {
      if (Array.isArray(last)) last.push(item);
      else out.push([item]);
    } else out.push(item);
  }
  return out;
}

export function TurnView({ turn, handlers, busy }: { turn: Turn; handlers: TurnHandlers; busy: boolean }) {
  const view = turn.view;
  const items = view?.items ?? [];
  const live = turn.status === "streaming" || turn.status === "sending";
  const ops = new Map<string, OperationItem>();
  for (const i of items) if (i.type === "operation") ops.set(i.id, i);

  const pendingApprovalTargets = new Set(
    items.filter((i) => i.type === "input_request" && i.status === "pending" && i.kind === "approval").map((i) => (i.type === "input_request" ? i.target?.itemId : "")),
  );
  const finished = view ? isTerminal(view) : false;

  const lastItem = items[items.length - 1];
  const showTyping =
    live &&
    !(lastItem?.type === "operation" && (lastItem.status === "in_progress" || lastItem.status === "queued")) &&
    !(lastItem?.type === "text" && lastItem.streaming);

  const render = (entry: ViewItem | ArtifactItem[], idx: number): ReactNode => {
    if (Array.isArray(entry)) {
      return (
        <div key={`g${idx}`} className={`media-grid media-grid-${Math.min(entry.length, 4)}`}>
          {entry.map((a) => (
            <MediaCard key={a.id} artifact={a} modelLabel={a.producedBy ? ops.get(a.producedBy)?.name : undefined} actions={handlers} />
          ))}
        </div>
      );
    }
    switch (entry.type) {
      case "text":
        return <Markdown key={entry.id} text={entry.text} />;
      case "block":
        return (
          <BlockCard
            key={entry.id}
            block={entry}
            canRun={finished && !busy && entry.kind === "plan" && !pendingApprovalTargets.has(entry.id) && Boolean(view?.conversationId)}
            onRunPlan={(planId) => handlers.onRunPlan(turn, planId)}
          />
        );
      case "operation":
        return <ProgressCard key={entry.id} op={entry} />;
      case "artifact":
        return (
          <a key={entry.id} className="block-fallback" href={entry.files[0]?.url} target="_blank" rel="noreferrer noopener">
            <IconLayers size={14} /> {entry.kind} result
          </a>
        );
      case "input_request":
        return (
          <InputRequestCard
            key={entry.id}
            request={entry}
            answeredLabel={turn.answers?.[entry.id]}
            disabled={turn.status === "streaming" || turn.status === "sending"}
            onSubmit={(answer, label) => handlers.onAnswer(turn, entry.id, answer, label)}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="turn">
      {(turn.userText || turn.attachments.length > 0) && (
        <div className="user-row">
          <div className="user-bubble">
            {turn.attachments.length > 0 && (
              <div className="att-row">
                {turn.attachments.map((a, i) => (
                  <AttachmentChip key={i} a={a} />
                ))}
              </div>
            )}
            {turn.userText && <div className="user-text">{turn.userText}</div>}
          </div>
        </div>
      )}

      <div className="agent-row">
        <div className="agent-avatar" aria-hidden="true">
          M
        </div>
        <div className="agent-body">
          {view && <AgentSteps activities={view.activities} live={live} />}

          {groupItems(items).map(render)}

          {(turn.status === "sending" || showTyping) && (
            <div className="typing" aria-label="The agent is working">
              <span />
              <span />
              <span />
              <em>{turn.status === "sending" ? "Starting…" : view?.phase === "queued" ? "Queued…" : "Working…"}</em>
            </div>
          )}

          {view?.pendingSubmission && (
            <div className="err">
              <IconAlert size={15} />
              <span>Your answer was not applied: {view.pendingSubmission.error.message}</span>
              <button className="btn btn-small" onClick={() => handlers.onRetry(turn)}>
                <IconRefresh size={13} /> Retry
              </button>
            </div>
          )}

          {view?.status === "failed" && view.error && !turn.error && (
            <div className="err">
              <IconAlert size={15} />
              <span>The agent hit a problem: {view.error.message}</span>
            </div>
          )}

          {view?.status === "incomplete" && (
            <div className="note">
              The agent stopped before finishing.
              <button className="btn btn-small" disabled={busy} onClick={handlers.onContinue}>
                Continue
              </button>
            </div>
          )}

          {turn.status === "stopped" && <div className="note">Stopped. Anything already generated is kept above.</div>}

          {turn.error && (
            <div className="err">
              <IconAlert size={15} />
              <span>{turn.error.message}</span>
              {turn.error.retryable !== false && (
                <button className="btn btn-small" disabled={busy} onClick={() => handlers.onRetry(turn)}>
                  <IconRefresh size={13} /> Try again
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
