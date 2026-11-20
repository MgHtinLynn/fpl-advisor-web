# FPL Advisor Web

A cognitive assistant for weekly Fantasy Premier League decisions (KMUTT Cognitive Computing term project). Code
generates every legal transfer, captain and chip option and gives each a confidence score; the manager's own AI
key ranks and explains them with cited facts; the manager decides. Without a key the app shows the rule-only order.

The public game data comes from the sibling repo [`fpl-advisor`](https://github.com/MgHtinLynn/fpl-advisor) (an
hourly Go collector that writes into Supabase). This repo has no SQL and stores nothing about a manager on the server.

## Requirements

- Node.js 22.12 or newer
- pnpm 12 (pinned in `package.json`; `corepack enable` installs it)
- A Supabase project filled by the collector (URL and publishable key)
- Optional: a Gemini API key from Google AI Studio, pasted into the app's "Connect AI" panel

## Setup

```bash
pnpm install
```

Create `.env` with the two public values (the key must start with `sb_publishable_`):

```
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Never put a secret in `.env`: the build copies every `.env` variable into the Worker. A local Gemini key for the
scripts below goes in `.env.gemini` (`GEMINI_API_KEY=...`), which is gitignored.

## Run

```bash
pnpm dev
```

Open http://localhost:3000, enter an FPL team ID on the dashboard, and optionally connect a Gemini key.

## Test

```bash
pnpm test
```

```bash
pnpm lint && pnpm exec tsc --noEmit && pnpm build
```

`pnpm test:coverage` is what CI runs; it fails below the thresholds in `vitest.config.mts`.
`pnpm test:gemini` is an opt-in live check of the ranking prompt against your own key.

## Replay (evaluation)

`pnpm replay` rebuilds the knowledge graph and each manager's record as they were before past deadlines, runs the
advisor, and scores every method against the points that followed. It writes `results/replay-<label>.json`.

Put the team IDs to replay in `.env.replay` (gitignored); the output names managers A, B, C only:

```
REPLAY_TEAMS=<id>,<id>
```

```bash
pnpm replay
```

Switches are environment variables: `REPLAY_GWS=7-10`, `REPLAY_NO_NEWS=1`, `REPLAY_NO_MEMORY=1`,
`REPLAY_DAYS_BEFORE=2` (an earlier snapshot), `REPLAY_LLM=1` (uses `.env.gemini`; `GEMINI_MODEL` picks the model),
`REPLAY_REPEAT=3` and `REPLAY_OUT=<label>`. Two probes of the ranker's input exist for the replay only:
`REPLAY_SHUFFLE=1` sends its lists in a seeded random order, and `REPLAY_HIDE_SCORES=1` withholds each option's gain,
points and confidence. The logic is in `lib/replay/replay.ts`, the runner in
`lib/replay/run.live.test.ts`.

## Deploy

Cloudflare Workers through OpenNext. `.github/workflows/deploy.yml` checks every push and deploys `main`.

```bash
pnpm run deploy
```

Use `pnpm run deploy`, not `pnpm deploy` (that is pnpm's own workspace command). The Worker needs the secrets
`SITE_USER` and `SITE_PASSWORD` for the site lock; without them it answers 503.

## Layout

- `app/api/` — three POST routes: `manager/state`, `suggest`, `tools`. None calls an LLM or logs a body.
- `lib/kg.ts`, `lib/kg-load.ts` — the knowledge graph over the public tables.
- `lib/advisor/` — candidates, confidence, chips, episodic cases, profile, chat tools (pure functions).
- `lib/llm/` — the browser's calls to the user's own Gemini key, with the checks that fall back to rule-only.
- `lib/replay/` — the evaluation replay.
- `PLAN.md` — design decisions, contracts and status.
