# Muse: write-up

**V. Hemanth Kumar · Product Engineering Intern assignment, GoStudio.ai**

## The user problems I focused on

1. **"I don't know which model to use."** Most people know what they want to see, not which of hundreds of models makes it. So the user only describes the goal; the agent picks the model, and the app shows which one it used.
2. **"Is it doing anything?"** Image and video generation can take seconds to minutes. A blank spinner makes people refresh, and refreshing usually loses the work. So the agent's steps and a live progress card are always visible, and a refresh or dropped connection never loses the task.
3. **"I'm scared of the bill."** Video costs real money. Every chat shows what it has spent, and expensive steps wait for an Approve click.
4. **"The first result is never quite right."** Real creative work is a loop. Every result has Edit and Animate buttons that feed it back into the next message, inside the same fal conversation, so the agent keeps the context.

## What I built (Version 1) and why

- **Chat thread with live streaming and an "Agent steps" panel** – the core of feeling agentic: you see it think, pick a model and work.
- **Progress cards, image cards, video and audio players** – each output type shown in the form people expect.
- **Questions and approvals as forms** (option chips, free text, Approve / Not now) – answering by clicking is faster and clearer than typing, and it maps exactly to fal's input requests.
- **Attach photos, videos, audio or links** – editing your own photo is one of the most common real uses.
- **History sidebar** with thumbnails and spend per chat, saved per browser.
- **One-click example cards** – a first-time user gets a result without writing a prompt.
- **Reliability work** – automatic re-attach to running tasks, idempotency keys on every send and answer, real cancel on fal, refresh of expired links, and plain-language errors for missing key, wrong key and no credit.
- **Optional access code and rate limit** – because a public demo spends real credit.

I put reliability ahead of extra features because the brief judges whether the core flow "works end to end and fails gracefully". A video that is lost because the tab reloaded is worse than a missing feature.

## What I left for Version 2 (priority order)

1. **Accounts and server-side history** – needed before real users; today history is per browser.
2. **Saved skills** – one-click recipes for repeated jobs.
3. **Model picker for power users** – today users choose quality and shape, which is what most people care about.
4. **Editing a plan before running it.**
5. **Gallery of all generations.**
6. **Direct uploads for large videos** (over 4 MB).
7. **Per-user spend caps.**
8. **Audio and 3D as first-class flows.**

## What I learned

- **fal streams full snapshots, not text deltas.** Replacing state on every update (instead of appending) made the UI simpler and made reconnecting almost free.
- **Stopping and cancelling are different.** Closing a stream only stops watching; the task keeps running and billing. I added a real cancel call and made the UI clear about it.
- **Idempotency keys matter for money.** Saving the key with each message means a retry after a network failure can never pay twice.
- **Keep an alpha SDK behind one adapter.** All SDK calls live in one file and its response shape is read in one other file, so an SDK change does not ripple through the UI.
- **A demo agent pays for itself.** A mock that returns the same snapshot shape let me test questions, approvals, plans, stop and reload without spending credit, and it lets reviewers explore the UI with no key.
