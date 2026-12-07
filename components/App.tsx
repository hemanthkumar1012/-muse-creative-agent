"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  answerTurn,
  cancelTurn,
  getAccessCode,
  getCost,
  getHealth,
  refreshArtifact,
  resumeTurn,
  runPlan,
  setAccessCode,
  startTurn,
  uid,
} from "@/lib/client/api";
import { loadThreads, saveThreads, titleFrom, type Thread, type Turn, type TurnStatus } from "@/lib/client/store";
import {
  isTerminal,
  isWaitingForUser,
  type AnswerBody,
  type ArtifactItem,
  type Attachment,
  type ChatRequestBody,
  type HealthInfo,
  type StreamEvent,
  type TurnView as View,
  type ViewError,
} from "@/lib/types";
import { Composer, type Draft, type DraftAttachment, type Prefs } from "./Composer";
import { EmptyState, type Example } from "./EmptyState";
import { Sidebar } from "./Sidebar";
import { TurnView, type TurnHandlers } from "./TurnView";
import { IconAlert, IconDownload, IconMenu, IconWand, IconX } from "./icons";

type Starter = (onEvent: (e: StreamEvent) => void, signal: AbortSignal) => Promise<void>;

const DEFAULT_PREFS: Prefs = { quality: "auto", aspect: "auto", askBeforeGuessing: true };
const PREFS_KEY = "muse.prefs.v1";
const MAX_RESUMES = 8;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function statusFor(view: View): TurnStatus {
  if (isWaitingForUser(view)) return "waiting";
  if (isTerminal(view)) return view.status === "cancelled" ? "stopped" : "done";
  return "streaming";
}

function toAttachment(a: DraftAttachment): Attachment {
  if (a.kind === "artifact") {
    return { kind: "artifact", artifactId: a.artifactId, name: a.name, mediaType: a.mediaType, previewUrl: a.previewUrl };
  }
  return {
    kind: a.kind,
    url: a.url,
    name: a.name,
    mimeType: a.mimeType,
    source: a.source,
    // Never store blob: previews; they stop working after a reload.
    previewUrl: a.previewUrl?.startsWith("blob:") ? undefined : a.previewUrl,
  };
}

const isRunning = (t: Turn) => t.status === "sending" || t.status === "streaming";

export default function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraftState] = useState<Draft>({ text: "", attachments: [] });
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULT_PREFS);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [lightbox, setLightbox] = useState<ArtifactItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [needCode, setNeedCode] = useState(false);
  const [codeInput, setCodeInput] = useState("");

  const controllers = useRef(new Map<string, AbortController>());
  const threadsRef = useRef<Thread[]>([]);
  threadsRef.current = threads;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const resumedOnLoad = useRef(false);

  const setDraft = useCallback((fn: (d: Draft) => Draft) => setDraftState(fn), []);

  /* ---------------- load + persist ---------------- */

  useEffect(() => {
    setThreads(loadThreads());
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) setPrefsState({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) });
    } catch {
      /* ignore */
    }
    setLoaded(true);
    getHealth()
      .then((h) => {
        setHealth(h);
        if (h.accessCodeRequired && !getAccessCode()) setNeedCode(true);
      })
      .catch(() => setHealth({ mode: "live", accessCodeRequired: false }));
  }, []);

  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => saveThreads(threads), 250);
    return () => clearTimeout(t);
  }, [threads, loaded]);

  const setPrefs = (p: Prefs) => {
    setPrefsState(p);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  /* ---------------- state helpers ---------------- */

  const patchThread = useCallback((threadId: string, fn: (t: Thread) => Thread) => {
    setThreads((prev) => prev.map((t) => (t.id === threadId ? fn(t) : t)));
  }, []);

  const patchTurn = useCallback(
    (threadId: string, turnId: string, fn: (turn: Turn) => Turn) => {
      patchThread(threadId, (t) => ({ ...t, updatedAt: Date.now(), turns: t.turns.map((x) => (x.id === turnId ? fn(x) : x)) }));
    },
    [patchThread],
  );

  const findTurn = (threadId: string, turnId: string) =>
    threadsRef.current.find((t) => t.id === threadId)?.turns.find((x) => x.id === turnId);

  const threadOfTurn = (turnId: string) => threadsRef.current.find((t) => t.turns.some((x) => x.id === turnId));

  const refreshCost = useCallback(
    (threadId: string, conversationId: string) => {
      getCost(conversationId)
        .then(({ usd }) => patchThread(threadId, (t) => ({ ...t, costUsd: usd })))
        .catch(() => undefined);
    },
    [patchThread],
  );

  /* ---------------- the streaming loop ---------------- */

  /**
   * Runs one stream (start, resume, answer or plan) for a turn and keeps the
   * turn's view in sync. If the stream ends while the task is still running on
   * fal (serverless timeout, flaky network, laptop sleep), it re-attaches with
   * /api/responses/:id/stream, backing off a little each time.
   */
  const runStream = useCallback(
    async (threadId: string, turnId: string, start: Starter, attempt = 0): Promise<void> => {
      controllers.current.get(turnId)?.abort();
      const ctrl = new AbortController();
      controllers.current.set(turnId, ctrl);

      const box: { view: View | undefined; error: (ViewError & { retryable: boolean }) | null } = {
        view: findTurn(threadId, turnId)?.view,
        error: null,
      };

      try {
        await start((e) => {
          if (e.type === "snapshot") {
            box.view = e.view;
            box.error = null;
            const status = statusFor(e.view);
            patchThread(threadId, (t) => ({
              ...t,
              conversationId: e.view.conversationId || t.conversationId,
              updatedAt: Date.now(),
              turns: t.turns.map((x) => (x.id === turnId ? { ...x, view: e.view, status, error: undefined } : x)),
            }));
          } else if (e.type === "error") {
            box.error = { ...e.error, retryable: e.retryable };
          }
        }, ctrl.signal);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        if (err instanceof ApiError) {
          box.error = { ...err.error, retryable: err.retryable };
          if (err.error.code === "access_code") setNeedCode(true);
        } else {
          box.error = { message: "Lost the connection to the server.", retryable: true };
        }
      } finally {
        if (controllers.current.get(turnId) === ctrl) controllers.current.delete(turnId);
      }
      if (ctrl.signal.aborted) return;

      const view = box.view;
      const stillRunning = view && view.responseId && !isTerminal(view) && !isWaitingForUser(view);
      const hardError = box.error && box.error.retryable === false;

      if (view && stillRunning && !hardError) {
        if (attempt < MAX_RESUMES) {
          await sleep(Math.min(8000, 800 * (attempt + 1)));
          if (findTurn(threadId, turnId)?.status === "stopped") return;
          const responseId = view.responseId;
          return runStream(threadId, turnId, (onEvent, signal) => resumeTurn(responseId, onEvent, signal), attempt + 1);
        }
        patchTurn(threadId, turnId, (x) => ({
          ...x,
          status: "error",
          error: { message: "Lost track of this task. It may still finish on fal: press Try again to check.", retryable: true },
        }));
        return;
      }

      if (box.error && !(view && isTerminal(view))) {
        const error = box.error;
        patchTurn(threadId, turnId, (x) => ({ ...x, status: "error", error }));
        return;
      }

      if (view && isTerminal(view) && view.conversationId) refreshCost(threadId, view.conversationId);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [patchThread, patchTurn, refreshCost],
  );

  // After a reload, re-attach to tasks that were still running.
  useEffect(() => {
    if (!loaded || resumedOnLoad.current) return;
    resumedOnLoad.current = true;
    for (const t of threadsRef.current) {
      for (const turn of t.turns) {
        if (turn.status === "streaming" && turn.view?.responseId) {
          const responseId = turn.view.responseId;
          void runStream(t.id, turn.id, (onEvent, signal) => resumeTurn(responseId, onEvent, signal));
        }
      }
    }
  }, [loaded, runStream]);

  /* ---------------- actions ---------------- */

  const activeThread = threads.find((t) => t.id === activeId) ?? null;
  const lastTurn = activeThread?.turns[activeThread.turns.length - 1];
  const busy = Boolean(activeThread?.turns.some(isRunning));
  const waiting = lastTurn?.status === "waiting";
  const runningIds = useMemo(() => new Set(threads.filter((t) => t.turns.some(isRunning)).map((t) => t.id)), [threads]);

  const send = (textOverride?: string) => {
    const text = (textOverride ?? draft.text).trim();
    const attachments = textOverride !== undefined ? [] : draft.attachments.map(toAttachment);
    if (!text && attachments.length === 0) return;
    if (health?.mode === "unconfigured") {
      setToast("The server is not set up yet: it needs a FAL_KEY.");
      return;
    }
    const existing = activeId ? threadsRef.current.find((t) => t.id === activeId) : undefined;
    if (existing?.turns.some(isRunning)) return;

    const now = Date.now();
    const threadId = existing?.id ?? uid();
    const request: ChatRequestBody = {
      text,
      attachments,
      conversationId: existing?.conversationId,
      idempotencyKey: uid(),
      preferences: prefs,
    };
    const turn: Turn = { id: uid(), userText: text, attachments, createdAt: now, status: "sending", request };

    if (existing) {
      setThreads((prev) => prev.map((t) => (t.id === threadId ? { ...t, updatedAt: now, turns: [...t.turns, turn] } : t)));
    } else {
      const thread: Thread = { id: threadId, title: titleFrom(text, attachments), createdAt: now, updatedAt: now, turns: [turn] };
      setThreads((prev) => [thread, ...prev]);
    }
    setActiveId(threadId);
    if (textOverride === undefined) setDraftState({ text: "", attachments: [] });
    stickToBottom.current = true;
    void runStream(threadId, turn.id, (onEvent, signal) => startTurn(request, onEvent, signal));
  };

  const stop = async () => {
    if (!activeThread) return;
    const turn = [...activeThread.turns].reverse().find((t) => isRunning(t) || t.status === "waiting");
    if (!turn) return;
    controllers.current.get(turn.id)?.abort();
    patchTurn(activeThread.id, turn.id, (x) => ({ ...x, status: "stopped" }));
    if (turn.view?.responseId) {
      try {
        const view = await cancelTurn(turn.view.responseId);
        if (view) patchTurn(activeThread.id, turn.id, (x) => ({ ...x, view, status: "stopped" }));
      } catch {
        setToast("Stopped here. The task may still finish on fal's side.");
      }
    }
  };

  const handlers: TurnHandlers = {
    onOpen: (artifact) => setLightbox(artifact),
    onUse: (artifact, presetText) => {
      const file = artifact.files[0];
      setDraftState((d) => ({
        text: presetText ?? d.text,
        attachments: [
          ...d.attachments.filter((a) => !(a.kind === "artifact" && a.artifactId === artifact.id)),
          {
            localId: uid(),
            kind: "artifact",
            artifactId: artifact.id,
            name: artifact.mediaType === "video" ? "video from chat" : "image from chat",
            mediaType: artifact.mediaType,
            previewUrl: artifact.mediaType === "image" ? file?.url : undefined,
          },
        ],
      }));
      setLightbox(null);
      setTimeout(() => inputRef.current?.focus(), 50);
    },
    onRefresh: async (artifact) => {
      const files = await refreshArtifact(artifact.id);
      if (!files.length) throw new Error("No files");
      setThreads((prev) =>
        prev.map((t) => ({
          ...t,
          turns: t.turns.map((turn) =>
            turn.view && turn.view.items.some((i) => i.type === "artifact" && i.id === artifact.id)
              ? {
                  ...turn,
                  view: {
                    ...turn.view,
                    items: turn.view.items.map((i) => (i.type === "artifact" && i.id === artifact.id ? { ...i, files } : i)),
                  },
                }
              : turn,
          ),
        })),
      );
    },
    onAnswer: (turn, inputRequestId, answer: AnswerBody, label) => {
      const thread = threadOfTurn(turn.id);
      const responseId = turn.view?.responseId;
      if (!thread || !responseId) return;
      const body = { inputRequestId, answer, idempotencyKey: uid() };
      patchTurn(thread.id, turn.id, (x) => ({
        ...x,
        status: "streaming",
        error: undefined,
        answers: { ...(x.answers ?? {}), [inputRequestId]: label },
        lastAnswer: body,
      }));
      stickToBottom.current = true;
      void runStream(thread.id, turn.id, (onEvent, signal) => answerTurn(responseId, body, onEvent, signal));
    },
    onRetry: (turn) => {
      const thread = threadOfTurn(turn.id);
      if (!thread) return;
      const view = turn.view;
      // 1. An answer that was saved but not applied: resend the exact same body and key.
      if (view?.pendingSubmission && turn.lastAnswer && view.responseId) {
        const body = turn.lastAnswer;
        const responseId = view.responseId;
        patchTurn(thread.id, turn.id, (x) => ({ ...x, status: "streaming", error: undefined }));
        void runStream(thread.id, turn.id, (onEvent, signal) => answerTurn(responseId, body, onEvent, signal));
        return;
      }
      // 2. The task may still be running on fal: re-attach to it.
      if (view?.responseId && !isTerminal(view) && !isWaitingForUser(view)) {
        const responseId = view.responseId;
        patchTurn(thread.id, turn.id, (x) => ({ ...x, status: "streaming", error: undefined }));
        void runStream(thread.id, turn.id, (onEvent, signal) => resumeTurn(responseId, onEvent, signal));
        return;
      }
      // 3. Send again. Same key if fal never answered (no duplicate task), new key otherwise.
      if (turn.request) {
        const request: ChatRequestBody = {
          ...turn.request,
          conversationId: turn.request.conversationId ?? thread.conversationId,
          idempotencyKey: view ? uid() : turn.request.idempotencyKey,
        };
        patchTurn(thread.id, turn.id, (x) => ({ ...x, status: "sending", error: undefined, view: undefined, request }));
        void runStream(thread.id, turn.id, (onEvent, signal) => startTurn(request, onEvent, signal));
      }
    },
    onContinue: () => send("Continue from where you stopped."),
    onRunPlan: (turn, planId) => {
      const thread = threadOfTurn(turn.id);
      const conversationId = thread?.conversationId ?? turn.view?.conversationId;
      if (!thread || !conversationId) return;
      const now = Date.now();
      const runTurn: Turn = { id: uid(), userText: "Run the plan", attachments: [], createdAt: now, status: "sending" };
      setThreads((prev) => prev.map((t) => (t.id === thread.id ? { ...t, updatedAt: now, turns: [...t.turns, runTurn] } : t)));
      stickToBottom.current = true;
      const body = { conversationId, idempotencyKey: uid() };
      void runStream(thread.id, runTurn.id, (onEvent, signal) => runPlan(planId, body, onEvent, signal));
    },
  };

  const pickExample = (ex: Example) => {
    if (ex.kind === "edit") {
      setDraftState((d) => ({ ...d, text: ex.prompt }));
      setToast("Attach a photo with the Attach button (or drop it on the box), then press Enter.");
      setTimeout(() => inputRef.current?.focus(), 50);
      return;
    }
    send(ex.prompt);
  };

  const newChat = () => {
    setActiveId(null);
    setSidebarOpen(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const deleteThread = (id: string) => {
    const t = threadsRef.current.find((x) => x.id === id);
    t?.turns.forEach((turn) => controllers.current.get(turn.id)?.abort());
    setThreads((prev) => prev.filter((x) => x.id !== id));
    if (activeId === id) setActiveId(null);
  };

  /* ---------------- scrolling ---------------- */

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [activeThread]);

  useEffect(() => {
    stickToBottom.current = true;
  }, [activeId]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setLightbox(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  /* ---------------- render ---------------- */

  const unconfigured = health?.mode === "unconfigured";
  const composer = (
    <Composer
      draft={draft}
      setDraft={setDraft}
      prefs={prefs}
      setPrefs={setPrefs}
      busy={busy || waiting}
      disabled={unconfigured}
      onSend={() => send()}
      onStop={() => void stop()}
      onError={setToast}
      inputRef={inputRef}
      compact={Boolean(activeThread)}
    />
  );

  return (
    <div className="app">
      <Sidebar
        threads={threads}
        activeId={activeId}
        open={sidebarOpen}
        runningIds={runningIds}
        onSelect={(id) => {
          setActiveId(id);
          setSidebarOpen(false);
        }}
        onNew={newChat}
        onDelete={deleteThread}
        onClose={() => setSidebarOpen(false)}
      />

      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
            <IconMenu />
          </button>
          <div className="topbar-title">{activeThread ? activeThread.title : "New chat"}</div>
          <div className="topbar-right">
            {health?.mode === "demo" && <span className="badge badge-demo">Demo mode</span>}
            {activeThread && typeof activeThread.costUsd === "number" && (
              <span className="badge" title="What this chat has spent on generations (from fal)">
                Spent ${activeThread.costUsd < 0.01 && activeThread.costUsd > 0 ? "<0.01" : activeThread.costUsd.toFixed(2)}
              </span>
            )}
          </div>
        </header>

        {unconfigured && (
          <div className="banner banner-warn">
            <IconAlert size={16} />
            <span>
              Setup needed: this server has no <code>FAL_KEY</code>. Add a fal key with the AGENT permission to the environment and
              restart. To try the interface without a key, set <code>MOCK_AGENT=1</code>.
            </span>
          </div>
        )}
        {health?.mode === "demo" && (
          <div className="banner">
            <span>
              Demo mode: results are placeholders and no fal credit is used. Set <code>FAL_KEY</code> and remove <code>MOCK_AGENT</code>{" "}
              for real generations.
            </span>
          </div>
        )}

        {activeThread ? (
          <>
            <div
              className="scroll"
              ref={scrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
              }}
            >
              <div className="thread-body">
                {activeThread.turns.map((turn) => (
                  <TurnView key={turn.id} turn={turn} handlers={handlers} busy={busy} />
                ))}
              </div>
            </div>
            <div className="dock">
              {waiting && <div className="dock-hint">Answer the agent above to continue, or press stop to start over.</div>}
              {composer}
            </div>
          </>
        ) : (
          <div className="scroll scroll-empty">
            <div className="hero-wrap">
              <EmptyState onPick={pickExample} disabled={unconfigured} />
              {composer}
              <p className="fineprint">Generations are billed to the fal account behind this app. Videos cost more than images, so the agent asks first.</p>
            </div>
          </div>
        )}
      </main>

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)} role="dialog" aria-modal="true" aria-label="Image preview">
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lightbox.files[0]?.url} alt="Generated image, full size" />
            <div className="lightbox-bar">
              <button className="btn" onClick={() => handlers.onUse(lightbox)}>
                <IconWand size={15} /> Edit this
              </button>
              <a className="btn" href={lightbox.files[0]?.url} target="_blank" rel="noreferrer noopener">
                <IconDownload size={15} /> Open original
              </a>
              <button className="btn" onClick={() => setLightbox(null)} aria-label="Close">
                <IconX size={15} /> Close
              </button>
            </div>
          </div>
        </div>
      )}

      {needCode && (
        <div className="lightbox">
          <form
            className="code-card"
            onSubmit={(e) => {
              e.preventDefault();
              setAccessCode(codeInput.trim());
              setNeedCode(false);
            }}
          >
            <h2>Enter access code</h2>
            <p className="muted">This demo spends real fal credit, so it is protected. The code is in the README / submission email.</p>
            <input className="ask-input" autoFocus value={codeInput} onChange={(e) => setCodeInput(e.target.value)} placeholder="Access code" />
            <button className="btn btn-primary" type="submit" disabled={!codeInput.trim()}>
              Continue
            </button>
          </form>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
          <button className="icon-btn" onClick={() => setToast(null)} aria-label="Dismiss">
            <IconX size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
