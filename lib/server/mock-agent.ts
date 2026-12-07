/**
 * Demo agent: a stand-in for the fal Agent used when MOCK_AGENT=1.
 *
 * It returns snapshots in the same shape as the real SDK (AgentResponseView),
 * so the whole pipeline (view.ts, the stream, the UI) is exercised without a
 * fal key or any cost. Results are placeholder pictures, and the UI shows a
 * "Demo mode" banner so nobody mistakes them for real generations.
 *
 * State lives in memory, so it only works on a single dev server process.
 */

import type { AgentLike, Opts, StorageLike } from "./fal";

type Raw = Record<string, unknown>;

interface MockState {
  id: string;
  conversationId: string;
  prompt: string;
  hasMedia: boolean;
  ask: boolean;
  status: string;
  phase: string;
  seq: number;
  output: Raw[];
  activities: Raw[];
  stage: "start" | "await_answer" | "await_approval" | "generate" | "done";
  answers: string[];
  cancelled: boolean;
  wantsVideo: boolean;
  wantsPlan: boolean;
}

const responses = new Map<string, MockState>();
const artifacts = new Map<string, Raw>();
const conversationCost = new Map<string, number>();
const conversationTurns = new Map<string, number>();

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });

const id = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

function hashHue(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}

function placeholderImage(prompt: string, variant: number): string {
  const hue = (hashHue(prompt) + variant * 47) % 360;
  const label = prompt.replace(/[<>&"']/g, "").slice(0, 42);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="hsl(${hue},70%,55%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},65%,25%)"/></linearGradient>
<radialGradient id="r" cx="0.3" cy="0.3" r="0.8"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<rect width="1024" height="1024" fill="url(#g)"/><circle cx="640" cy="420" r="260" fill="url(#r)"/>
<circle cx="420" cy="640" r="180" fill="hsl(${(hue + 180) % 360},60%,60%)" fill-opacity="0.35"/>
<text x="64" y="940" font-family="Georgia, serif" font-size="40" fill="#fff" fill-opacity="0.9">${label}</text>
<text x="64" y="984" font-family="monospace" font-size="22" fill="#fff" fill-opacity="0.6">demo placeholder</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

const SAMPLE_VIDEO = "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";

function snapshot(s: MockState): Raw {
  s.seq += 1;
  // Deep copy so later mutations do not change snapshots already sent.
  return JSON.parse(
    JSON.stringify({
      id: s.id,
      object: "response",
      status: s.status,
      output: s.output,
      error: null,
      usage: null,
      fal: {
        conversation_id: s.conversationId,
        phase: s.phase,
        sequence_number: s.seq,
        pending_input_ids: s.output
          .filter((o) => o.type === "fal.input_request" && o.status === "pending")
          .map((o) => o.id),
        final_artifact_ids: s.output.filter((o) => o.type === "fal.artifact").map((o) => o.id),
        activities: s.activities,
      },
    }),
  );
}

async function* typeMessage(s: MockState, text: string, signal?: AbortSignal) {
  const msg: Raw = { id: id("msg"), type: "message", role: "assistant", status: "in_progress", content: [] };
  const part: Raw = { type: "output_text", text: "", annotations: [] };
  (msg.content as Raw[]).push(part);
  s.output.push(msg);
  const words = text.split(" ");
  for (let i = 0; i < words.length; i += 3) {
    part.text = words.slice(0, i + 3).join(" ");
    yield snapshot(s);
    await sleep(90, signal);
  }
  msg.status = "completed";
  yield snapshot(s);
}

function activity(s: MockState, kind: "tool" | "reasoning", label: string, extra: Raw = {}): Raw {
  const a: Raw = { id: id("act"), turn_id: s.id, kind, label, status: "running", started_at: Date.now(), ...extra };
  s.activities.push(a);
  return a;
}

function finishActivity(a: Raw) {
  a.status = "completed";
  a.ended_at = Date.now();
  a.duration_ms = (a.ended_at as number) - (a.started_at as number);
}

async function* run(s: MockState, signal?: AbortSignal): AsyncGenerator<Raw> {
  if (s.stage === "start") {
    s.status = "in_progress";
    s.phase = "running";
    const think = activity(s, "reasoning", "Reading your request", {
      content: "Working out what the user wants to make and what is missing.",
    });
    yield snapshot(s);
    await sleep(700, signal);
    finishActivity(think);

    const vague = s.prompt.split(/\s+/).filter(Boolean).length < 5 && !s.hasMedia;
    if (s.ask && (vague || /logo/i.test(s.prompt))) {
      yield* typeMessage(s, "Happy to help. Two quick questions so the first try is close to what you have in mind:", signal);
      s.output.push({
        id: id("inp"),
        type: "fal.input_request",
        status: "pending",
        kind: "clarification",
        prompt: "A couple of details",
        questions: [
          {
            id: "style",
            text: "Which style fits best?",
            multiple: false,
            allow_text: false,
            options: [
              { id: "photo", label: "Photorealistic" },
              { id: "illustration", label: "Illustration" },
              { id: "minimal", label: "Minimal / flat" },
              { id: "3d", label: "3D render" },
            ],
          },
          {
            id: "colours",
            text: "Any colours or mood?",
            multiple: true,
            allow_text: true,
            options: [
              { id: "warm", label: "Warm" },
              { id: "cool", label: "Cool" },
              { id: "mono", label: "Black & white" },
            ],
          },
        ],
      });
      s.phase = "waiting_for_input";
      s.stage = "await_answer";
      yield snapshot(s);
      return;
    }

    if (s.wantsPlan) {
      const planId = id("plan");
      const msg: Raw = {
        id: id("msg"),
        type: "message",
        role: "assistant",
        status: "completed",
        content: [
          { type: "output_text", text: "Here is my plan. I will wait for your go-ahead before spending credit.", annotations: [] },
          {
            type: "fal.block",
            id: planId,
            kind: "plan",
            revision: 1,
            fallback_text: "Plan: 1) hero image 2) close-up detail 3) social square",
            data: {
              title: "Three-shot mini campaign",
              steps: [
                { id: "s1", label: "Hero image, wide shot", endpoint_id: "fal-ai/flux-pro/v1.1", requires_approval: false },
                { id: "s2", label: "Close-up detail shot", endpoint_id: "fal-ai/flux-pro/v1.1", requires_approval: false },
                { id: "s3", label: "Square crop for social", endpoint_id: "fal-ai/flux/schnell", requires_approval: false },
              ],
            },
          },
        ],
      };
      s.output.push(msg);
      s.output.push({
        id: id("inp"),
        type: "fal.input_request",
        status: "pending",
        kind: "approval",
        prompt: "Run this 3-step plan? Estimated cost about $0.12.",
        target: { item_id: planId, revision: 1 },
        accepted_answers: ["approve", "reject"],
      });
      s.phase = "waiting_for_input";
      s.stage = "await_approval";
      yield snapshot(s);
      return;
    }

    if (s.wantsVideo) {
      yield* typeMessage(s, "I'll make this as a 5-second video. Video models cost more than images, so please confirm first.", signal);
      s.output.push({
        id: id("inp"),
        type: "fal.input_request",
        status: "pending",
        kind: "approval",
        prompt: "Generate a 5-second video with Kling? Estimated cost about $0.35.",
        target: { item_id: "video", revision: 1 },
        accepted_answers: ["approve", "reject"],
      });
      s.phase = "waiting_for_input";
      s.stage = "await_approval";
      yield snapshot(s);
      return;
    }
    s.stage = "generate";
  }

  if (s.stage === "generate") {
    s.phase = "running";
    const count = s.wantsPlan ? 3 : 1;
    if (!s.wantsPlan && !s.wantsVideo) {
      yield* typeMessage(
        s,
        s.answers.length
          ? `Great, going with ${s.answers.join(", ")}. Generating now.`
          : "Got it. I'll pick a strong image model for this and generate it now.",
        signal,
      );
    }
    for (let n = 0; n < count; n++) {
      const tool = activity(s, "tool", s.wantsVideo ? "Generating video with Kling 2.1" : "Generating image with FLUX.1 [pro]", {
        name: "generate_media",
        node: "media",
      });
      const op: Raw = {
        id: id("op"),
        type: "fal.operation",
        kind: "generation",
        name: s.wantsVideo ? "kling-video/v2.1" : "flux-pro/v1.1",
        status: "queued",
        artifact_ids: [],
        error: null,
        progress: { completed: 0, total: 100, message: "Queued" },
      };
      s.output.push(op);
      yield snapshot(s);
      for (let p = 20; p <= 100; p += 20) {
        if (s.cancelled || signal?.aborted) return;
        await sleep(s.wantsVideo ? 900 : 450, signal);
        op.status = "in_progress";
        op.progress = { completed: p, total: 100, message: p < 100 ? "Rendering" : "Finishing" };
        yield snapshot(s);
      }
      const art: Raw = s.wantsVideo
        ? {
            id: id("art"),
            type: "fal.artifact",
            kind: "media",
            media_type: "video",
            revision: 1,
            produced_by: op.id,
            files: [{ role: "primary", url: SAMPLE_VIDEO, mime_type: "video/mp4", url_expires_at: null }],
            metadata: { model: "kling-video/v2.1", width: 1280, height: 720 },
          }
        : {
            id: id("art"),
            type: "fal.artifact",
            kind: "media",
            media_type: "image",
            revision: 1,
            produced_by: op.id,
            files: [{ role: "primary", url: placeholderImage(s.prompt, n), mime_type: "image/svg+xml", url_expires_at: null }],
            metadata: { model: "flux-pro/v1.1", width: 1024, height: 1024 },
          };
      artifacts.set(art.id as string, art);
      op.status = "completed";
      op.artifact_ids = [art.id];
      op.progress = { completed: 100, total: 100, message: "Done" };
      s.output.push(art);
      finishActivity(tool);
      conversationCost.set(
        s.conversationId,
        (conversationCost.get(s.conversationId) ?? 0) + (s.wantsVideo ? 350_000_000 : 40_000_000),
      );
      yield snapshot(s);
    }
    yield* typeMessage(
      s,
      s.wantsVideo
        ? "Here is your video. I can make it longer, change the camera move, or add sound."
        : "Here you go. Want variations, a different style, or should I animate it into a short video?",
      signal,
    );
    s.status = "completed";
    s.phase = "finished";
    s.stage = "done";
    yield snapshot(s);
  }
}

export function createMockFal(): { agent: AgentLike; storage: StorageLike } {
  const agent: AgentLike = {
    async *stream(request: unknown, options?: Opts) {
      const r = (request ?? {}) as Raw;
      const input = Array.isArray(r.input) ? (r.input[0] as Raw) : { content: [{ type: "input_text", text: String(r.input) }] };
      const parts = (input.content as Raw[]) ?? [];
      const prompt = String(parts.find((p) => p.type === "input_text")?.text ?? "");
      const conversationId = (r.conversation as string) || id("conv");
      const turn = (conversationTurns.get(conversationId) ?? 0) + 1;
      conversationTurns.set(conversationId, turn);
      const state: MockState = {
        id: id("resp"),
        conversationId,
        prompt,
        hasMedia: parts.some((p) => p.type !== "input_text"),
        ask: Boolean((r.fal as Raw | undefined)?.on_ambiguity === "ask") && turn === 1,
        status: "queued",
        phase: "queued",
        seq: 0,
        output: [],
        activities: [],
        stage: "start",
        answers: [],
        cancelled: false,
        wantsVideo: /video|animate|motion|clip/i.test(prompt),
        wantsPlan: /campaign|series|set of|three shots|3 shots/i.test(prompt),
      };
      responses.set(state.id, state);
      yield snapshot(state);
      await sleep(400, options?.signal);
      yield* run(state, options?.signal);
    },
    responses: {
      async retrieve(rid: string) {
        const s = responses.get(rid);
        if (!s) throw Object.assign(new Error("Response not found"), { status: 404 });
        return snapshot(s);
      },
      async *stream(rid: string, options?: Opts) {
        const s = responses.get(rid);
        if (!s) throw Object.assign(new Error("Response not found"), { status: 404 });
        yield snapshot(s);
        if (s.stage === "generate") yield* run(s, options?.signal);
      },
      async answer(rid: string, body: { input_request_id: string; answer: unknown }) {
        const s = responses.get(rid);
        if (!s) throw Object.assign(new Error("Response not found"), { status: 404 });
        const req = s.output.find((o) => o.id === body.input_request_id);
        if (!req || req.status !== "pending") {
          throw Object.assign(new Error("That question was already answered."), { status: 409 });
        }
        const answer = (body.answer ?? {}) as Raw;
        if (answer.kind === "approval") {
          req.status = answer.decision === "approve" ? "answered" : "rejected";
          if (answer.decision === "reject") {
            s.output.push({
              id: id("msg"),
              type: "message",
              role: "assistant",
              status: "completed",
              content: [{ type: "output_text", text: "No problem, I won't run it. Tell me what to change.", annotations: [] }],
            });
            s.status = "completed";
            s.phase = "finished";
            s.stage = "done";
            return snapshot(s);
          }
        } else {
          req.status = "answered";
          const questions = (req.questions as Raw[]) ?? [];
          for (const a of (answer.answers as Raw[]) ?? []) {
            const q = questions.find((x) => x.id === a.question_id);
            const labels = ((a.selected_option_ids as string[]) ?? []).map(
              (oid) => ((q?.options as Raw[]) ?? []).find((o) => o.id === oid)?.label as string,
            );
            if (a.text) labels.push(String(a.text));
            s.answers.push(...labels.filter(Boolean).map((l) => l.toLowerCase()));
          }
        }
        s.stage = "generate";
        s.phase = "running";
        return snapshot(s);
      },
      async cancel(rid: string) {
        const s = responses.get(rid);
        if (!s) throw Object.assign(new Error("Response not found"), { status: 404 });
        s.cancelled = true;
        s.status = "cancelled";
        s.phase = "finished";
        s.stage = "done";
        return snapshot(s);
      },
    },
    artifacts: {
      async retrieve(aid: string) {
        const a = artifacts.get(aid);
        if (!a) throw Object.assign(new Error("Artifact not found"), { status: 404 });
        return a;
      },
    },
    conversations: {
      async generationSummary(cid: string) {
        return { totalCostNanoUsd: conversationCost.get(cid) ?? 0, unpricedRequestCount: 0, items: [] };
      },
    },
    plans: {
      async retrieve() {
        throw Object.assign(new Error("Plans run through the approval card in demo mode."), { status: 400 });
      },
      async run() {
        throw Object.assign(new Error("Plans run through the approval card in demo mode."), { status: 400 });
      },
    },
  };

  const storage: StorageLike = {
    async upload(file: Blob) {
      const buf = Buffer.from(await file.arrayBuffer());
      return `data:${file.type || "application/octet-stream"};base64,${buf.toString("base64")}`;
    },
  };

  return { agent, storage };
}
