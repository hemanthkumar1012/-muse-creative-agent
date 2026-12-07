# Muse: an AI creative agent

A chat app where you describe an image or video in plain words, and an agent built on the **fal Agent SDK** makes it, asks when something is unclear, shows its work live, and lets you keep editing the result by chatting.

- **Live app:** https://muse-creative-agent.vercel.app
  - Currently in **demo mode**: my fal account has no credit, so fal locks it and real generations cannot run. Demo mode shows every flow with placeholder images. To run it live, set `FAL_KEY` (a key with Agent permission on an account with credit) and set `MOCK_AGENT=0`.
- **Demo video:** _optional, add link here_
- **Write-up:** [WRITEUP.md](./WRITEUP.md)

---

## Version 1: what is live now

1. **Prompt in, image or video out.** One text box. Enter sends. Four example cards start a real task in one click, so a first-time user gets a result without typing.
2. **Live, agentic thread.** Replies stream in as they arrive. An "Agent steps" panel shows what the agent is doing (reading the request, picking a model, generating), and each running generation gets a progress card with model name, percentage and elapsed time.
3. **Questions and approvals as forms.** When the request is unclear, the agent's questions appear as clickable option chips plus a free-text box. Approvals (for example "this video costs about $0.35, continue?") get Approve / Not now buttons. Plans proposed by the agent are shown step by step and can be run with one click.
4. **Results you can use.** Images as cards (click for full screen), videos in a player, audio in a player. Every result has **Edit** (use it in the next message), **Animate** (image to video in one click) and **Open original**.
5. **Bring your own media.** Attach photos, short videos or audio (button, drag and drop, or paste), or paste a link. Large photos are shrunk in the browser before upload.
6. **Conversation history.** Sidebar with every chat, a thumbnail of its latest image, and what it cost. Reopen any chat and keep going in the same fal conversation, or start a new one.
7. **Cost you can see.** Each chat shows how much it has spent (from fal's generation summary). Videos ask before spending.
8. **Fails gracefully.**
   - A dropped connection, a page reload or a serverless timeout does not lose the task: the app re-attaches to the running task.
   - Every send carries an idempotency key, so a retry never creates or bills the same task twice.
   - Stop cancels the task on fal's side, not only in the browser.
   - Expired file links refresh themselves.
   - Missing key, no credit, wrong key and rate limits each show a plain-language message with the next step.
9. **Simple preferences.** Quality (Auto / Fast draft / Best), shape (square, portrait, landscape) and an "Ask before guessing" switch. These are framed the way users think (speed, cost, look) rather than model names; the agent still picks the exact model.
10. **Safe to share.** The fal key stays on the server. An optional access code and a per-visitor rate limit stop strangers from spending the credit.

## Version 2: what I would build next (in priority order)

1. **User accounts and server-side history** - so chats follow you across devices and each user has their own private library (today history lives in one browser).
2. **Saved skills (one-click recipes)** - users repeat the same jobs (product shots, social crops, "animate this"); saving them as fal skills turns a paragraph of prompt into one click.
3. **Explicit model picker for power users** - list models with `models.list`, show price and speed, and pin one through generation settings, for people who already know what they want.
4. **Edit a plan before running it** - reorder or change steps with `plans.update` so users fix a plan instead of re-prompting.
5. **Gallery view of all generations** - a grid across all chats with search and favourites, because people come back for the asset, not the conversation.
6. **Direct-to-storage uploads for large videos** - remove the 4 MB upload limit so long clips can be edited without hosting them elsewhere.
7. **Spend caps per user** - a daily budget and a confirmation above a set amount, using fal's cost preferences.
8. **Audio and 3D as first-class outputs** - they already render; next is prompts, examples and players designed for them.

---

## Setup

### Requirements

- Node.js **22.22 or newer** (required by the fal Agent SDK; Vercel uses Node 24)
- A fal account with a little credit, and an API key created with the **AGENT** permission preset: https://fal.ai/dashboard/keys

### Run it locally

```bash
git clone https://github.com/hemanthkumar1012/-muse-creative-agent.git muse-agent
cd muse-agent
npm install
cp .env.example .env.local     # then put your key in FAL_KEY
npm run dev
```

Open http://localhost:3000 and click one of the example cards.

**No key yet?** Set `MOCK_AGENT=1` in `.env.local`. The app then runs a built-in demo agent that returns placeholder pictures, so you can try every screen (questions, approvals, plans, progress, stop, history) without spending anything. A "Demo mode" badge makes this clear.

### Environment variables

| Name | Required | What it does |
| --- | --- | --- |
| `FAL_KEY` | Yes (for real generations) | fal API key with the AGENT preset. Server-side only. `FAL_KEY_ID` + `FAL_KEY_SECRET` also work. |
| `ACCESS_CODE` | No | If set, visitors must enter this code once before using the app. Use it on a public deployment so nobody else spends your credit. |
| `MOCK_AGENT` | No | `1` runs the demo agent: placeholder results, no fal calls, no cost. For local UI work only. |

### Deploy (Vercel)

1. Import the repository in Vercel (framework: Next.js, no extra settings).
2. Add `FAL_KEY` (and optionally `ACCESS_CODE`) under Project Settings > Environment Variables.
3. Deploy. Long videos are fine: if a function reaches its time limit the browser re-attaches to the same task automatically.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build (includes the TypeScript check) |
| `npm start` | Run the production build |
| `npm run typecheck` | TypeScript check only |

---

## How it works

```
Browser (React)                     Next.js server (route handlers)            fal Agent
───────────────                     ───────────────────────────────            ─────────
type a message ── POST /api/chat ──▶ build request (text + media parts) ──▶ agent.stream()
                ◀── NDJSON lines ─── snapshot → compact view, every update ◀─ full snapshots
answer a form ─ POST /api/responses/:id/answer ─▶ responses.answer() then responses.stream()
press Stop ──── POST /api/responses/:id/cancel ─▶ responses.cancel()
reload / drop ─ GET  /api/responses/:id/stream ─▶ responses.stream()   (re-attach)
attach a file ─ POST /api/upload ──────────────▶ fal storage upload → public URL
old link dead ─ GET  /api/artifacts/:id ───────▶ artifacts.retrieve()  (fresh URLs)
cost badge ──── GET  /api/conversations/:id/cost ▶ conversations.generationSummary()
run a plan ──── POST /api/plans/:id/run ───────▶ plans.retrieve() + plans.run()
```

Key decisions:

- **The browser never talks to fal.** The key stays on the server; the browser only calls our own routes.
- **Snapshots, not deltas.** fal sends the whole state of the task on every update, so the UI replaces what it shows instead of appending. This makes reconnecting trivial: the first snapshot after re-attaching is the full truth.
- **One adapter file.** `lib/server/fal.ts` is the only place that touches the SDK, and `lib/server/view.ts` is the only place that reads its response shape. The SDK is alpha; if it changes, those two files change.
- **Idempotency keys come from the browser** and are saved with each message, so "Try again" after a network failure reuses the same key and fal does not run the task twice.
- **History in the browser.** Everyone using the demo shares one fal key, so listing conversations from fal would show each visitor other people's chats. Per-browser history keeps it private without building login (accounts are Version 2, item 1).

### Project structure

```
app/
  page.tsx, layout.tsx, globals.css    UI shell and styles
  api/chat/route.ts                    start a task, stream snapshots
  api/responses/[id]/stream|answer|cancel/route.ts
  api/upload/route.ts                  attachments → fal storage
  api/artifacts/[id]/route.ts          refresh expired file URLs
  api/conversations/[id]/cost/route.ts spend for a chat
  api/plans/[id]/run/route.ts          run a proposed plan
  api/health/route.ts                  is the server configured?
components/
  App.tsx          state, streaming loop, reconnects, actions
  TurnView.tsx     one user message + the agent's reply
  cards.tsx        agent steps, progress, media, questions/approvals, plan
  Composer.tsx     text box, attachments, preferences
  Sidebar.tsx      history
  EmptyState.tsx   first screen with one-click examples
lib/
  types.ts         shared types (server + browser)
  server/fal.ts    SDK client (the only file that imports it)
  server/view.ts   raw fal snapshot → compact view
  server/request.ts  user message → fal request
  server/http.ts   NDJSON streaming, friendly errors, access code, rate limit
  server/mock-agent.ts  demo agent for MOCK_AGENT=1
  client/api.ts    browser fetch helpers, NDJSON reader, image shrinking
  client/store.ts  history in localStorage
```

### How failures are handled

| What goes wrong | What the user sees |
| --- | --- |
| Connection drops / tab reloads / function times out mid-video | Nothing breaks. The app re-attaches to the same task and the progress card keeps going. |
| Network fails before fal replies | "Try again" resends with the same idempotency key, so no duplicate charge. |
| No `FAL_KEY` on the server | A setup banner with the exact fix; sending is disabled. |
| Wrong key / key without AGENT permission | "fal rejected the API key…" with what to check. |
| Out of credit | "The fal account behind this app is out of credit…" |
| Agent's question expires or was already answered | The card says so; the latest state is shown. |
| An answer was saved but not applied | A banner with Retry, which resends the exact same answer and key. |
| Generated file link has expired | The card fetches a fresh link by itself. |
| Upload too big or wrong type | A short message suggesting a link instead. |
| Some steps fail but others succeed | Successful results stay; the failed step is marked. |

## Known limitations

- History is per browser (see Version 2).
- Uploads are limited to about 4 MB by the hosting platform; use a link for bigger videos.
- The in-memory rate limit is per server instance; it slows down abuse but is not a substitute for accounts.
- The fal Agent SDK is in alpha (`@fal-ai/client@1.11.0-alpha.4`); the version is pinned on purpose.
