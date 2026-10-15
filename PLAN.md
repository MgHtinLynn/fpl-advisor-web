# FPL Advisor Web: Build Plan

**Date:** 15 Oct 2026 · **Demo:** 14 Nov 2026 (second showing 21 Nov) · **Status:** plan only, nothing scaffolded yet

**Sources:**
- Claude Design canvas "FPL Advisor Dashboard" (https://claude.ai/artifact/GfqTuRUd4xK7QZYToSEgZi): 1 · Landing, 2 · Dashboard, 3 · History
- `kmutt/CPE - 663/Term Project/ARCHITECTURE.md`
- The submitted proposal (`draft.md`)

**Sibling repo:** `../fpl-advisor` (Go collector plus the Supabase schema; it owns all SQL).

---

## 1. What this repo is

The FPL Advisor web app:
- a landing page with the team-ID form
- a dashboard with suggestion cards, squad and fixtures, and a chat panel
- a history page with the decision log, profile and "your data"
- three server routes that call FPL and the LLM

Public game data comes from the Supabase project that the Go collector fills every hour. Everything personal stays in the manager's browser.

```
 browser ──(publishable key, read-only)──► Supabase: collector_runs, gameweeks, changes, player_gw_stats, players
    │
    ├─ IndexedDB (idb-keyval): teamId, pending, suggestions[], feedback, goal, chat, lastSeen
    │
    └─ POST (team ID in body only) ─► Next.js route handlers on Cloudflare Workers
            /api/manager/state ─► FPL public manager endpoints (no CORS, so server side; nothing stored)
                               ─► Supabase (publishable key) ─► lib/kg: club, availability, next 5 fixtures
            /api/suggest       ─► lib/kg + lib/advisor (rules, confidence) ─► LLM ranks/explains ─► zod check
                                  ─► fallback = rule-only ranking
            /api/chat          ─► LLM + tools over lib/kg (SSE)
```

---

## 2. Tech stack (decisions)

**Framework:** Next.js 16.4.1 (App Router) with React 19.3 and TypeScript 5.9 in strict mode.
- 16.4.1 is pinned on purpose. It patches two critical remote-code-execution bugs and one denial-of-service bug published on 14 Oct.
- TypeScript 7 is out: typescript-eslint doesn't support it yet.

**Styling:** Tailwind CSS v4.3 with `@tailwindcss/postcss`, so a `--webpack` build still works.
- The design tokens become one `@theme` block (§4).
- No dark mode: the design has none.

**UI kit:** shadcn/ui on Radix (`-b radix`, nova preset), chosen 15 Oct. Only four primitives are installed: button, badge, input and label, in `components/ui/`.
- They are restyled to the design: 44 px buttons, no ring classes (the global 3 px blue focus ring applies), and the badge variants ink, neutral, warn, info and outline.
- `lib/utils.ts` configures the `cn` merger with the custom font-size and tracking tokens.
- "Why?" is a `<button aria-expanded>`, and delete-all is the design's inline `role="alertdialog"` box (no modal).
- Icons are inline SVGs, so `lucide-react` was removed.

**Fonts:** IBM Plex Sans (variable) and IBM Plex Mono (400/500/600), loaded with `next/font/google`.
- The fonts are self-hosted at build time, so the browser never calls Google.

**Supabase:** `@supabase/supabase-js` 2.117 with the **publishable key** (`sb_publishable_…`).
- The legacy anon key is being deprecated by the end of 2026.
- The browser reads freshness, deadline, `changes`, `player_gw_stats` and players for the add-move form.
- Route handlers build the knowledge graph.
- Both read under the read-only policy.
- Types are generated (`supabase gen types`) into `lib/database.types.ts`; this repo has no SQL.

**Personal data:** `idb-keyval` 6.3, client only. Export uses `entries()`; delete-all uses `clear()`.

**LLM:** `@anthropic-ai/sdk` 0.131 with `claude-sonnet-5-5` for the reasoner and chat. The Go collector uses Haiku for news.
- Structured JSON via `messages.parse()` with a zod output format. Every ID and fact is still re-checked in code.
- The chat tool runner is capped at `max_iterations` of about 5.
- **Sonnet 5.5 rules (from the migration guide; I load the claude-api reference before writing this code):**
  - These return 400: a forced `tool_choice`, `thinking: disabled` or a thinking budget, a non-default `temperature`/`top_p`/`top_k`, and an assistant prefill.
  - Use `thinking: {type: "between_tools"}` and set `output_config.effort` explicitly (`low`/`medium` for chat).
  - Handle `stop_reason: "refusal"`.

**Validation:** zod 4.6 at every trust boundary: request bodies, FPL responses and LLM output.

**Hosting:** Cloudflare Workers (Free) via `@opennextjs/cloudflare` 1.20.12, with wrangler 4.148 as a devDependency.
- **I write `open-next.config.ts` by hand:**
  - `defineCloudflareConfig({ incrementalCache: staticAssetsIncrementalCache, enableCacheInterception: true })`
  - Prerendered pages are then served as static assets and never rendered by the Worker.
  - The default "dummy" cache would re-render every page inside the 10 ms CPU budget.
- No ISR, no cache components, no `proxy.ts`/middleware, and `images.unoptimized`.
- **Environment:**
  - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` go in `.env`; they must exist at build time.
  - `ANTHROPIC_API_KEY` is set with `wrangler secret put` and read inside the handler.
  - `.dev.vars` holds only `NEXTJS_ENV=development`.

**Tests:** Vitest 5 in the Node environment on pure `lib/` functions (about 5 files). A curl smoke test covers the routes. No jsdom, no Playwright.

**Package manager:** npm 10.9.
- pnpm 12 blocks install scripts (esbuild, workerd) by default.
- OpenNext has an open Turbopack path bug under pnpm.

**Skipped on purpose:**
- **No state library:** React state plus one hook over idb-keyval.
- **No TanStack Query, no ORM, no Vercel AI SDK.**
- **No analytics.**
- **No auth.**

Versions were checked on 15 Oct. I re-check them on scaffold day, and patch releases are fine.

---

## 3. Repo layout

```
fpl-advisor-web/
  app/
    layout.tsx               fonts, <html lang="en">, global 3px blue focus ring
    page.tsx                 Landing (prerendered)
    dashboard/page.tsx       prerendered shell → <Dashboard/> (client)
    history/page.tsx         prerendered shell → <History/> (client)
    api/manager/state/route.ts
    api/suggest/route.ts
    api/chat/route.ts        SSE
    globals.css              Tailwind v4 + @theme tokens (§4)
  components/
    ui/                      shadcn (Radix): button, badge, input, label, restyled to the design
    landing/                 LandingHeader, Hero, TeamIdForm, ExampleSuggestion, HowItWorks, PrivacySection
    app-shell/               AppHeader, MainNav, FreshnessPill, Footer
    dashboard/               StatusStrip, ReconsiderationBanner, GoalQuestionBanner, SuggestionCard,
                             EvidenceList, WhyRating, CaptainCard, ChipCard, PendingMovesBar,
                             SquadTable, FixtureStrip, ChatPanel
    history/                 HistorySummary, DecisionLog, ProfilePanel, DataPanel
  lib/
    supabase.ts              createClient<Database>(publishable key). The browser keeps one client;
                             each route handler request creates its own (never share a client across
                             requests on Workers; cache only the plain KG object)
    database.types.ts        generated from the Go repo's migrations
    store.ts                 idb-keyval: typed keys, export JSON, clear
    fpl.ts                   server only: FPL manager endpoints, User-Agent, 1 retry, typed errors
    kg.ts                    buildKg(rows) is pure. Live rows come from `players` (module-scope cache keyed
                             by collector_runs.ran_at); replay rows come from player_snapshots + changes as of
                             a past time (ARCHITECTURE §3.4). nextFixtures (blank/double), availability, clubCount
    advisor/
      chips.ts               CHIP_RULES: WC/FH GW2–19, BB/TC GW1–19, all four GW20–38 (from bootstrap `chips`)
      state.ts               pending overlay (skips moves the live picks already contain), chipsLeft, selling price
      candidates.ts          transfers, captain, chips (hold value drops near the GW19 cut-off)
      confidence.ts          from chance of playing, score margin, fixture certainty (code, not LLM)
      episodes.ts, profile.ts
      reasoner.ts            LLM + ID/fact check + rule-only fallback, sets llmCheckFailed
    schemas.ts               zod: API bodies, FPL payloads, LLM output
    fixtures/                sample manager + snapshot JSON (tests)
  public/replay/             recorded demo states (phase 5)
  scripts/replay.ts          evaluation replay (local only)
  open-next.config.ts  wrangler.jsonc  next.config.ts  postcss.config.mjs
```

---

## 4. Design system (from the Claude Design canvas)

**Look:**
- IBM Plex Sans for the interface and IBM Plex Mono for every number, price, fixture cell and evidence chip.
- Off-white ground `#F4F5F2`, ink `#15201B`, white cards with 1 px `#DADDD6` borders, no shadows.
- One green accent `#1E6B45`.
- Info blue (`#1D4ED8` / `#1E3A8A`) for evidence and the focus ring; amber (`#9A3412` on `#FFF4E8`) for "re-checked"; danger `#9F1239`.
- Radii: 6 px badges, 8 px buttons, 14 px cards.

**Tokens:** one `@theme` block holds:
- background, foreground, card and primary (plus strong and subtle)
- the ink scale, info, warn and danger
- the FDR 1–5 palette, the availability palette (fit, 75, 50, out), the decision palette and the outcome-delta colours
- the off-scale text sizes only (11, 13, 15, 17, 22, 26, 28 and 52 px)

**Layout:**
- The design uses no breakpoints. It relies on flex-wrap (main column `flex: 999 1 640px`, chat `1 1 360px`) and `grid auto-fit minmax(170px,1fr)`, so it works at phone width without media queries. I keep that.
- Wide tables scroll inside a focusable region.

**Accessibility fixes the design needs:**
- A visually hidden `h1` on the dashboard.
- Real `<table>`/`<th scope>` for the squad and history.
- A difficulty digit or legend, so difficulty isn't shown by colour alone.
- Input border `#848B83` (the design's `#A9B0A7` is only 2.2:1).
- `role="log"` on chat.
- `aria-invalid` on the team-ID input.
- `sr-only` text in fixture cells.
- 44 px filter buttons.
- "Ask about this" moves focus to the chat input.

---

## 5. Screens

**`/` Landing:** prerendered.
- `LandingHeader` (logo plus #how/#privacy links) and the hero.
- `TeamIdForm`: validates `^\d{1,10}$`, saves `teamId` to IndexedDB, then goes to `/dashboard`.
- The example card, "How it works" (4 steps) and the privacy panel.
- A returning visitor sees "Continue to your dashboard".

**`/dashboard`:** a prerendered shell plus a client `Dashboard`.
- **No team ID:** redirect to `/`.
- **On load:**
  1. Read IndexedDB (`teamId`, `pending`, `suggestions`, `feedback`, `goal`, `lastSeen`). Drop pending moves whose gameweek deadline has passed.
  2. `POST /api/manager/state` with `pending`.
  3. If `suggestions` has no entry for the next gameweek, `POST /api/suggest` with `trigger: "initial"`. Otherwise show the stored one, with **no LLM call**.
  4. Read `changes` where `player_id` is a player in the stored suggestion or the pending moves, and `collected_at > lastSeen` (default: the suggestion's `createdAt`).
     - If any row exists, `POST /api/suggest` with `trigger: "reconsideration"`.
     - **Append** the new version, keeping the old one for History and the Tuesday-vs-deadline check.
     - Set `lastSeen` to the newest `collected_at`.
  5. Adding or undoing a pending move re-runs suggest with `trigger: "pending"`.
- **Top of page:**
  - `FreshnessPill`: "collector ran 14 min ago", computed in the browser; it turns amber after 2 hours.
  - `StatusStrip`: deadline in Thailand time, bank, free transfers, squad value, chips left. All of it includes pending moves.
  - `ReconsiderationBanner`.
  - `GoalQuestionBanner` (rank or rival).
- **Cards:** 3 transfer cards, 1 captain card (with vice) and 1 chip card (play or hold, with a note near GW19). Each card has:
  - rank, its own confidence meter, sell→buy, estimated points over 3 GWs, bank after and hit/FT after
  - a "Why?" panel: an evidence list (source, text, meta) and the 1–5 rating
  - Accept / Reject / Ask, and "Mark as made" after Accept
  - a "Rule-only ranking" chip when the LLM check failed
- **Below the cards:**
  - `PendingMovesBar` plus "add a move you made in the FPL app": two native selects, and the in-player list filtered to the same position.
  - `SquadTable` from `/api/manager/state`: grouped by position, with price, availability badge, a Pending tag, and the next 5 fixtures with difficulty colour and digit, blank (—) and double (2×).
- **Right column:** `ChatPanel`, with streamed answers and source chips. When `get_player` finds several matches, a `choices` event shows one button per player ("Which Bruno do you mean?").

**`/history`:** a prerendered shell plus a client `History`.
- **Summary tiles.**
- **Decision log:** filters All / Accepted / Rejected / Ignored / Re-checked / Captain.
  - Transfer rows: points of the player bought minus the player sold after 1 and 3 GWs, −4 per hit, from `player_gw_stats`.
  - Captain rows: the suggested captain's points minus your captain's (1 GW only).
  - Chip rows: "—" (chips are a case study).
- **"What the advisor learned":** the profile returned by `/api/suggest`, plus "Your goal · Change". There is no reset: the server rebuilds the profile on every call, and Delete all covers it.
- **"Your data on this device":** counts, "Team ID · Change", Export JSON (with `version` and `exportedAt`), and Delete all with the inline confirmation.

**Loading and error states the design doesn't show:**
- skeleton cards
- "FPL is busy, try again"
- "Check your team ID"
- stale collector
- the rule-only explanation line
- chat "Checking live data…"

---

## 6. Server routes (contracts)

All three routes are `POST` with a zod-checked body. The team ID appears only in the `/api/manager/state` body: never in a URL, header, log line or LLM payload.

**`/api/manager/state`**
- **Request:** `{ teamId, pending[] }`
  - `pending = { gw, kind: "transfer" | "captain" | "chip", outId?, inId?, captainId?, chip? }`
- **Response:** `{ gw, squad[], bank, freeTransfers, chipsLeft, past[] }`
  - `squad[]`: selling price, club, position, availability, next 5 fixtures with blank/double flags
  - `past[] = { gw, points, overallRank, bank, transfers: {outId, inId, inCost}[], hit, captainId, chip? }`
- **Behaviour:**
  - Fetches `entry/{id}/`, `/history/` and `/transfers/`, plus `/event/{gw}/picks/` for the current gameweek and each finished one. That is about 11 calls by the demo, under the 50-subrequest limit.
  - Purchase price = `element_in_cost` from `/transfers/`, otherwise `now_cost − cost_change_start` for the GW1 squad. Selling price follows FPL's half-the-rise rule.
  - Applies pending moves the live picks don't already include.
  - `ponytail:` FPL is re-fetched on every call. Cache `past[]` in IndexedDB only if FPL rate-limits.

**`/api/suggest`**
- **Request:** `{ state, feedback[], goal?, trigger: "initial" | "reconsideration" | "pending" }`
  - The client posts back the state from `/api/manager/state`, so the team ID never reaches this route. This replaces ARCHITECTURE §4's `{teamId, pending[], …}`; I'll update §4 to match.
- **Response:** `{ gw, createdAt, transfers: Card[3], captain: Card & {viceId}, chip: Card & {play}, question?, profile, mode: "llm" | "rule-only", llmCheckFailed }`
  - `Card = { candidateId, rank, kind, outId?, inId?, estPoints3, bankAfter, ftAfter, hit, confidence: {label, value}, why, evidence: {factId, src, text, meta}[] }`
- **What the LLM receives:** candidate IDs, graph and news facts, the closest past cases, the profile, squad, bank, free transfers and chips left. Never a team ID or a name. A unit test checks this.

**`/api/chat`**
- **Request:** `{ state, messages[] }`
- **Response:** an SSE stream with these events: `delta` (text), `tool` (status), `choices` (`{players: [{id, name, team, pos}]}` from entity linking) and `done`.
- **Tools:** `get_player` (one match → ID; several → choices; none → say so), `next_fixtures`, `availability`, `evaluate_transfer` and `evaluate_chip`.
- **Behaviour:** the route returns the `Response` first and writes in the background, with `Cache-Control: no-cache, no-transform`.

---

## 7. Build phases (one student; each phase ends with something that runs)

0. **Oct 15–18: probes and data safety.** These come before any UI.
   - Turn on the GitHub Actions cron in `fpl-advisor` now. Right now the collector runs only on the laptop, and hours missed before the GW8 deadline are lost for good.
   - Check browser access: `curl "$SUPABASE_URL/rest/v1/players?select=id&limit=1" -H "apikey: sb_publishable_…"` should return 200. If it returns 42501, migration 0002 adds the grants (below).
   - Deploy a throwaway Worker that calls the four FPL manager endpoints for my team about 20 times over a day. Log the status and whether the body is JSON.
   - Deploy a hello-world Next 16.4.1 app to workers.dev.
   - Create the agent's own FPL team.
1. **Oct 16–22: scaffold and design port (sample data).**
   - Run create-next-app, add Tailwind v4, the tokens and the fonts.
   - Port all three artboards with the design's sample data, fix the copy (§9) and apply the accessibility fixes.
   - **Done when** the pages match the canvas at 1440 px and at phone width, and the site is deployed.
2. **Oct 19–25: data layer.**
   - **Go repo (its own commits), migration `0002`:**
     - `grant select … to anon` on the nine tables
     - `players` gains the live columns (`now_cost`, `status`, `news`, `chance_next`, `ep_next`, `selected_pct`, `transfers_in_event`, `transfers_out_event`) plus `first_name`, `second_name` and `cost_change_start`
     - `news_facts` drops `chance` and makes `expected_return` a `date`
     - the collector struct and the `players` upsert are extended to fill them
     - a new step fills `player_gw_stats` from `event/{gw}/live/` for each finished gameweek, backfilling GW1–7
     - `news.go` (rules → Haiku), plus the ~100-note labelled sample
   - **Web:**
     - generated types, the freshness pill and the deadline
     - `lib/kg.ts`, with Vitest on fixture JSON
     - the fixture strip comes only from `/api/manager/state`, so the blank/double logic exists once
3. **Oct 26–Nov 1: walking skeleton.**
   - `lib/fpl.ts` and `/api/manager/state` (with `past[]` and the pending overlay).
   - Candidates for transfers, captain and chips, and code confidence.
   - Rule-only `/api/suggest`, IndexedDB store, Accept/Reject/Mark as made, and browser reconsideration (a rule-only re-run).
   - Deploy and read CPU time per route from the Workers log; aim for p95 under 7 ms.
4. **Nov 2–8: cognition.**
   - **First:** the reasoner (zod check plus fallback), live before the **GW10 deadline, Fri 6 Nov 18:30 UTC (Sat 01:30 Thailand)**, because the agent's team follows it from GW10.
   - **Then:** episodes, profile, goal question, the 1–5 rating, and History with real outcomes.
   - **Chat last:** test streaming with `curl -N` on day one. If it isn't done by Nov 7, ship the non-streaming fallback.
5. **Nov 9–13: evidence and demo.**
   - `scripts/replay.ts` over GW8–10, with switches `--rule-only`, `--no-cases-profile`, `--no-news`, `--repeat 3` and `--perturb`. It writes JSON with legality, `llmCheckFailed`, the top transfer, the captain vs the real captain, and the explanations for the 30-explanation read.
   - `replay.ts --record gw8-tue` writes `public/replay/gw8-tue.json` (`{state, suggestion, changes, ranAt, deadline}`). `/dashboard?replay=gw8-tue` loads that file instead of the routes and Supabase, shows the "Replay · GW8 as of Tue" chip and writes nothing to IndexedDB. The demo then never depends on live FPL.
   - Classmates rate GW11 suggestions and send their exports by Nov 12.

---

## 8. Top risks and what I do about them

1. **Workers Free CPU limit of 10 ms per request:**
   - Pages come from static assets (the `open-next.config.ts` above), so the Worker never renders them.
   - The graph is built once per isolate, and only the needed columns are selected.
   - I measure CPU time from the first deploy.
   - **Fallback:** move `/api/suggest` to a Supabase Edge Function (2 s CPU on Free), or pay for Workers Paid ($5/month).
2. **FPL may block Cloudflare's IPs:** unknown until the phase 0 probe.
   - **Fallback:** a Supabase Edge Function proxy, then `next start` on the laptop for the demo, then Replay mode.
3. **OpenNext build or deploy friction:**
   - Deploy on day 1 and after every new dependency.
   - No `proxy.ts`.
   - `--webpack` is the escape hatch.
   - **Fallback:** demo from the laptop.
4. **SSE buffering on Workers:**
   - Test early.
   - **Fallback:** a non-streaming `/api/chat` that returns JSON, with a typing indicator. The UI stays the same.
5. **Data gaps:** the collector is laptop-only until the cron is on, `player_gw_stats` is empty until phase 2, and anon reads may need grants. All three are handled in phases 0 and 2.

Smaller risks:
- Safari evicts IndexedDB after 7 days without use. Classmates export on the day they rate.
- Schema drift. The types are regenerated after every Go migration.

---

## 9. Design copy to fix while porting (the proposal is the source of truth)

**Landing**
- **Hero:** "It suggests three transfer options, a captain and a chip decision, each with a confidence level. You decide."
- **Step 01:** the extractor reads the injury type and return date; the chance of playing is FPL's own number.
- **Step 03:** "…learns your style. What it learns is saved on your device."
- **Step 04 title:** "Transfers, captain and chip, with reasons".
- **Privacy line 1:** add the profile and pending moves, and say that the team ID passes through the server only to fetch the team and is never stored.
- **Privacy line 3:** "The AI model sees your squad, bank, free transfers, chips left, a summary of your past gameweeks and your chat questions. It never receives your name, team name or team ID."

**Dashboard**
- **Header pill:** "Your team data stays on this device" → "Your data is saved on this device only".
- **"Sample data" chips (Dashboard and History headers):** removed. A "Replay · GW8 as of Tue" chip appears only in Replay mode. The landing example keeps "Sample data, fictional players."
- **Card:** "+4.1 estimated points over next 3 GWs". The price trend reads "(estimate)".
- **Footer:** `ep_next` is next gameweek only; the 3-GW figure is our own estimate.
- **Reconsideration banner:** "R. Calder's status changed at 15:00 Fri (75% → 50%), so suggestion #1 was re-checked."
- **Clarify prompt:** the act-now-or-wait timing question leaves chat. Chat's clarify box becomes "Which Bruno do you mean?", and the goal question becomes a banner.

**History**
- **Scoring line:** compute "Rejecting was the right call" from the actual number.
- **Scoring note:** "compared with making no transfer, minus 4 per hit."
- **Delete-all confirmation:** also lists the team ID, ratings and pending moves.

---

## 10. Decisions (answered 15 Oct)

1. **UI kit:** shadcn/ui on Radix (four primitives, restyled).
2. **Settings page:** dropped. "Team ID · Change" and "Your goal" live on the History page.
3. **Repo:** local `git init` is done, with `origin` = `git@github.com-htinlynn:MgHtinLynn/fpl-advisor-web.git`. You create the private repo on GitHub. Commits only when you ask (GPG-signed, Conventional Commits). Nothing is pushed.
4. **Start:** phase 0 now, then phase 1.
5. **Accent:** green `#1E6B45` only.
6. **Footer course code:** "CPE 633" (matches the proposal).

**Phase 0 results (15 Oct):**
- The anon role can already SELECT all nine tables, so no grant is needed.
- `player_gw_stats` and `news_facts` are empty (phase 2).
- The collector runs on the laptop. The GitHub cron needs the three Actions secrets.
- **Deferred (you, 15 Oct):** the FPL Worker probe and every Cloudflare deploy are skipped for now. The app runs locally (`npm run dev`). The probe Worker is written; re-check risks 1–4 in §8 when deploying resumes.

**Phase 1 status (15 Oct):** all three screens are ported with sample data, and the review findings are fixed.
- tsc, eslint and `next build` are clean, and all routes are static.
- Checked in the browser at 1440 px and at 375 px.
- Deploying is deferred (see above).
