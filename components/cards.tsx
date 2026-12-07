"use client";

import { useEffect, useMemo, useState } from "react";
import type { Activity, AnswerBody, ArtifactItem, BlockItem, InputRequestItem, OperationItem } from "@/lib/types";
import {
  IconAlert,
  IconCheck,
  IconChevron,
  IconDownload,
  IconExpand,
  IconLayers,
  IconPlay,
  IconRefresh,
  IconWand,
} from "./icons";

/* ------------------------------------------------------------------ */
/* Agent steps: what the agent is doing right now                      */
/* ------------------------------------------------------------------ */

function formatMs(ms?: number) {
  if (!ms || ms < 0) return "";
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(s < 10 ? 1 : 0)} s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

export function AgentSteps({ activities, live }: { activities: Activity[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  if (!activities.length) return null;
  const running = activities.filter((a) => a.status === "running");
  const totalMs = activities.reduce((sum, a) => sum + (a.durationMs ?? 0), 0);
  const expanded = open || live;
  const visible = expanded ? (live && !open ? activities.slice(-4) : activities) : [];

  return (
    <div className={`steps ${live ? "steps-live" : ""}`}>
      <button className="steps-head" onClick={() => setOpen((v) => !v)} aria-expanded={expanded}>
        <span className={`dot ${running.length ? "dot-run" : "dot-done"}`} />
        <span className="steps-title">
          {running.length ? running[running.length - 1].label : `Agent steps · ${activities.length}`}
        </span>
        {!running.length && totalMs > 0 && <span className="muted">{formatMs(totalMs)}</span>}
        <IconChevron size={14} className={`chev ${expanded ? "chev-open" : ""}`} />
      </button>
      {expanded && (
        <ol className="steps-list">
          {visible.map((a) => (
            <li key={a.id} className={`step step-${a.status}`}>
              <span className="step-mark">{a.status === "completed" ? <IconCheck size={12} /> : <span className="spinner" />}</span>
              <div className="step-body">
                <div className="step-label">
                  {a.label}
                  {a.toolName && <span className="chip chip-quiet">{a.toolName}</span>}
                  {a.durationMs ? <span className="muted"> · {formatMs(a.durationMs)}</span> : null}
                </div>
                {a.kind === "reasoning" && a.content && <p className="step-reason">{a.content}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Live progress card for a running generation                          */
/* ------------------------------------------------------------------ */

function useElapsed(active: boolean) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return Math.max(0, Math.round((now - start) / 1000));
}

function prettyModel(name: string) {
  return name.replace(/^fal-ai\//, "");
}

export function ProgressCard({ op }: { op: OperationItem }) {
  const active = op.status === "queued" || op.status === "in_progress";
  const elapsed = useElapsed(active);

  if (op.status === "completed") {
    return (
      <div className="op-done">
        <IconCheck size={13} /> {prettyModel(op.name)}
      </div>
    );
  }
  if (op.status === "failed" || op.status === "cancelled") {
    return (
      <div className="op-failed">
        <IconAlert size={15} />
        <span>
          {op.status === "cancelled" ? "Stopped" : "This step failed"}: {prettyModel(op.name)}
          {op.error?.message ? ` — ${op.error.message}` : ""}
        </span>
      </div>
    );
  }

  const total = op.progress?.total;
  const pct = total ? Math.min(100, Math.round(((op.progress?.completed ?? 0) / total) * 100)) : null;

  return (
    <div className="op-card" role="status" aria-live="polite">
      <div className="op-shimmer" />
      <div className="op-row">
        <span className="spinner" />
        <div className="op-text">
          <div className="op-title">
            {op.status === "queued" ? "Waiting in queue" : op.progress?.message || "Generating"}
            <span className="muted"> · {prettyModel(op.name)}</span>
          </div>
          <div className="op-sub muted">
            {elapsed}s elapsed{pct !== null ? ` · ${pct}%` : ""}
            {elapsed > 25 && " · videos can take a few minutes, you can keep chatting"}
          </div>
        </div>
      </div>
      <div className="bar">
        <div className={`bar-fill ${pct === null ? "bar-indeterminate" : ""}`} style={pct !== null ? { width: `${pct}%` } : undefined} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Generated media                                                      */
/* ------------------------------------------------------------------ */

export interface MediaActions {
  onOpen: (artifact: ArtifactItem) => void;
  onUse: (artifact: ArtifactItem, presetText?: string) => void;
  onRefresh: (artifact: ArtifactItem) => Promise<void>;
}

export function MediaCard({
  artifact,
  modelLabel,
  actions,
}: {
  artifact: ArtifactItem;
  modelLabel?: string;
  actions: MediaActions;
}) {
  const file = artifact.files.find((f) => f.role === "primary") ?? artifact.files[0];
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const type =
    artifact.mediaType ??
    (file?.mimeType.startsWith("video") ? "video" : file?.mimeType.startsWith("audio") ? "audio" : file?.mimeType.startsWith("image") ? "image" : undefined);

  const retryLoad = async () => {
    setRefreshing(true);
    try {
      await actions.onRefresh(artifact);
      setFailed(false);
    } finally {
      setRefreshing(false);
    }
  };

  const onError = () => {
    // fal file links can expire. Ask the server for fresh ones once, automatically.
    if (!failed && !refreshing) {
      setFailed(true);
      void retryLoad();
    }
  };

  const meta = artifact.metadata ?? {};
  const dims = typeof meta.width === "number" && typeof meta.height === "number" ? `${meta.width}×${meta.height}` : null;
  const model = (typeof meta.model === "string" && meta.model) || modelLabel;

  return (
    <figure className={`media media-${type ?? "file"}`}>
      <div className="media-frame">
        {!file ? (
          <div className="media-missing">No file yet</div>
        ) : failed && !refreshing ? (
          <button className="media-missing" onClick={retryLoad}>
            <IconRefresh size={16} /> This link expired. Reload
          </button>
        ) : type === "image" ? (
          <button className="media-imgbtn" onClick={() => actions.onOpen(artifact)} aria-label="Open full size">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={file.url} alt={model ? `Generated with ${model}` : "Generated image"} loading="lazy" onError={onError} />
            <span className="media-zoom">
              <IconExpand size={14} />
            </span>
          </button>
        ) : type === "video" ? (
          <video src={file.url} controls playsInline preload="metadata" loop onError={onError} />
        ) : type === "audio" ? (
          <div className="media-audio">
            <audio src={file.url} controls preload="metadata" onError={onError} />
          </div>
        ) : (
          <a className="media-missing" href={file.url} target="_blank" rel="noreferrer noopener">
            <IconLayers size={16} /> Open {type === "3d" ? "3D model" : "file"}
          </a>
        )}
      </div>
      <figcaption className="media-bar">
        <span className="media-model" title={model}>
          {model ? prettyModel(model) : type ?? "file"}
          {dims && <span className="muted"> · {dims}</span>}
        </span>
        <span className="media-actions">
          {(type === "image" || type === "video") && (
            <button className="icon-btn" title="Edit this: use it in your next message" onClick={() => actions.onUse(artifact)}>
              <IconWand size={15} />
              <span>Edit</span>
            </button>
          )}
          {type === "image" && (
            <button
              className="icon-btn"
              title="Turn this image into a short video"
              onClick={() => actions.onUse(artifact, "Animate this image into a 5-second video with gentle, natural motion.")}
            >
              <IconPlay size={14} />
              <span>Animate</span>
            </button>
          )}
          {file && (
            <a className="icon-btn" href={file.url} target="_blank" rel="noreferrer noopener" title="Open or download the original">
              <IconDownload size={15} />
            </a>
          )}
        </span>
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Questions and approvals from the agent                              */
/* ------------------------------------------------------------------ */

export function InputRequestCard({
  request,
  answeredLabel,
  disabled,
  onSubmit,
}: {
  request: InputRequestItem;
  answeredLabel?: string;
  disabled: boolean;
  onSubmit: (answer: AnswerBody, label: string) => void;
}) {
  const questions = useMemo(() => request.questions ?? [], [request.questions]);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const pending = request.status === "pending";

  if (!pending) {
    const label =
      request.status === "answered"
        ? answeredLabel ?? "Answered"
        : request.status === "rejected"
          ? answeredLabel ?? "Declined"
          : request.status === "expired"
            ? "This question expired"
            : "Cancelled";
    return (
      <div className="ask ask-closed">
        <span className="ask-prompt">{request.prompt || (request.kind === "approval" ? "Approval" : "Question")}</span>
        <span className="ask-answer">
          <IconCheck size={13} /> {label}
        </span>
      </div>
    );
  }

  if (request.kind === "approval") {
    const allowed: Array<"approve" | "reject"> = request.acceptedAnswers?.length
      ? request.acceptedAnswers
      : ["approve", "reject"];
    return (
      <div className="ask ask-approval">
        <div className="ask-kicker">Needs your OK</div>
        <p className="ask-text">{request.prompt || "The agent wants to continue. Approve?"}</p>
        <div className="ask-buttons">
          {allowed.includes("approve") && (
            <button className="btn btn-primary" disabled={disabled} onClick={() => onSubmit({ kind: "approval", decision: "approve" }, "Approved")}>
              <IconCheck size={15} /> Approve
            </button>
          )}
          {allowed.includes("reject") && (
            <button className="btn" disabled={disabled} onClick={() => onSubmit({ kind: "approval", decision: "reject" }, "Declined")}>
              Not now
            </button>
          )}
        </div>
      </div>
    );
  }

  const toggle = (qid: string, oid: string, multiple: boolean) =>
    setSelected((prev) => {
      const cur = prev[qid] ?? [];
      if (!multiple) return { ...prev, [qid]: cur[0] === oid ? [] : [oid] };
      return { ...prev, [qid]: cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid] };
    });

  const complete = questions.every((q) => (selected[q.id]?.length ?? 0) > 0 || (q.allowText && (texts[q.id] ?? "").trim()));

  const submit = () => {
    const answers = questions.map((q) => {
      const text = q.allowText ? (texts[q.id] ?? "").trim().slice(0, 2000) : "";
      return { question_id: q.id, selected_option_ids: selected[q.id] ?? [], ...(text ? { text } : {}) };
    });
    const label = questions
      .map((q) => {
        const chosen = (selected[q.id] ?? []).map((oid) => q.options.find((o) => o.id === oid)?.label).filter(Boolean);
        const t = (texts[q.id] ?? "").trim();
        return [...chosen, ...(t ? [`“${t}”`] : [])].join(", ");
      })
      .filter(Boolean)
      .join(" · ");
    onSubmit({ kind: "answers", answers }, label || "Answered");
  };

  return (
    <div className="ask">
      <div className="ask-kicker">Quick question</div>
      {request.prompt && <p className="ask-text">{request.prompt}</p>}
      {questions.map((q) => (
        <fieldset key={q.id} className="ask-q" disabled={disabled}>
          <legend>{q.text}</legend>
          {q.options.length > 0 && (
            <div className="ask-options" role={q.multiple ? "group" : "radiogroup"}>
              {q.options.map((o) => {
                const on = (selected[q.id] ?? []).includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    role={q.multiple ? "checkbox" : "radio"}
                    aria-checked={on}
                    className={`opt ${on ? "opt-on" : ""}`}
                    title={o.description}
                    onClick={() => toggle(q.id, o.id, q.multiple)}
                  >
                    {on && <IconCheck size={12} />} {o.label}
                  </button>
                );
              })}
            </div>
          )}
          {q.allowText && (
            <input
              className="ask-input"
              placeholder={q.options.length ? "Or type your own…" : "Type your answer…"}
              value={texts[q.id] ?? ""}
              maxLength={2000}
              onChange={(e) => setTexts((p) => ({ ...p, [q.id]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && complete && !disabled) submit();
              }}
            />
          )}
          {q.multiple && q.options.length > 0 && <div className="hint">Pick any that apply</div>}
        </fieldset>
      ))}
      <div className="ask-buttons">
        <button className="btn btn-primary" disabled={!complete || disabled} onClick={submit}>
          Continue
        </button>
        {!complete && <span className="hint">Answer each question to continue</span>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Plans and other structured blocks                                   */
/* ------------------------------------------------------------------ */

interface PlanStep {
  id?: string;
  label?: string;
  endpoint_id?: string | null;
  requires_approval?: boolean;
}

export function BlockCard({
  block,
  canRun,
  onRunPlan,
}: {
  block: BlockItem;
  canRun: boolean;
  onRunPlan: (planId: string) => void;
}) {
  const data = (block.data ?? {}) as { title?: string; steps?: PlanStep[] };
  if (block.kind === "plan" && Array.isArray(data.steps) && data.steps.length) {
    return (
      <div className="plan">
        <div className="plan-head">
          <IconLayers size={15} />
          <span>{data.title || "Plan"}</span>
          <span className="muted">{data.steps.length} steps</span>
        </div>
        <ol className="plan-steps">
          {data.steps.map((s, i) => (
            <li key={s.id ?? i}>
              <span className="plan-num">{i + 1}</span>
              <span className="plan-label">{s.label}</span>
              {s.endpoint_id && <span className="chip chip-quiet">{prettyModel(s.endpoint_id)}</span>}
              {s.requires_approval && <span className="chip">asks first</span>}
            </li>
          ))}
        </ol>
        {canRun && (
          <button className="btn btn-primary" onClick={() => onRunPlan(block.id)}>
            <IconPlay size={13} /> Run this plan
          </button>
        )}
      </div>
    );
  }
  if (!block.fallbackText) return null;
  return <div className="block-fallback">{block.fallbackText}</div>;
}
