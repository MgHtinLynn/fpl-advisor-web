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
- server routes that call FPL and serve read-only data (they never call an LLM)
- **bring-your-own AI:** each user pastes their own Gemini API key (Google AI Studio); the browser calls Gemini directly (decided 15 Oct; OpenRouter login comes later)

Public game data comes from the Supabase project that the Go collector fills every hour. Everything personal stays in the manager's browser.

```
 browser ──(publishable key, read-only)──► Supabase: collector_runs, gameweeks, changes, player_gw_stats, players
    │
    ├─ IndexedDB (idb-keyval): teamId, pending, suggestions[], feedback, goal, chat, aiConnection
    │
    ├─ POST (team ID in body only) ─► Next.js route handlers (no LLM key, no prompts)
    │       /api/manager/state ─► FPL public manager endpoints (no CORS, so server side; nothing stored)
    │                          ─► Supabase (publishable key) ─► lib/kg: club, availability, next 5 fixtures
    │       /api/suggest       ─► lib/kg + lib/advisor: candidates, facts, confidence, rule-only ranking
    │       /api/tools         ─► one read-only KG tool per call (for the chat's tool loop)
    │
    └─ the user's own Gemini key ─► https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
                                     (OpenAI-compatible; browser CORS tested OK from localhost on 15 Oct)
            ranking: candidates + facts ─► JSON schema answer ─► zod + ID/fact check in the browser
                     ─► any failure, or no key = rule-only ranking
            chat:    streamed answer; tool calls run against /api/tools
```

Our server never sees a prompt, an answer or a user's AI key. Each user's data goes to the provider they chose, under that provider's terms (shown in the Connect panel).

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

**LLM: bring-your-own Gemini key (decided 15 Oct).** The app owns no AI key, and the Go collector's news extractor is rules-only.
- **Connect:** the user pastes their own Gemini API key from Google AI Studio (aistudio.google.com → Get API key). A student or personal Google account both work, though a school admin may block AI Studio on student accounts. A "Test" button makes one tiny call and shows the result.
- **Calls:** plain `fetch` (no SDK) to Gemini's **OpenAI-compatible** endpoint, `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`, with `Authorization: Bearer <user key>`.
  - The browser CORS preflight was tested from `http://localhost:3100` on 15 Oct: it allows POST with `authorization` and `content-type`.
  - Using the OpenAI format keeps one connector, so OpenRouter can be added later by changing only the base URL and the login.
- **Model:** the user picks from Gemini's current Flash models; the default is a Flash model that supports JSON schema and function calling. I check the model list on day one of phase 4, because model names change.
- **Ranking:** `response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}`. The browser checks the answer with zod and the ID/fact checks; any failure → rule-only ranking with `llmCheckFailed`.
  - Not yet tested: whether Gemini's compatible endpoint honours this exact format and tool calls. Google documents both. I test it on day one of phase 4, and the rule-only fallback covers any gap.
- **Chat:** OpenAI-format `tools`. The browser runs each tool call against `/api/tools`, sends back `role: "tool"` messages, and stops after 5 turns. Not streamed (your choice, 18 Oct): the answer appears whole after "Checking live data…". Gemini 3 tool calls carry a thought signature in `extra_content`, so the assistant message goes back exactly as received (checked live 18 Oct: stripped → 400). An overloaded model restarts the question once on `gemini-3.1-flash-lite`.
- **What users should know (shown in the Connect panel):**
  - Google's free tier may use prompts to improve its products; the paid tier doesn't. The data is mostly public FPL data, since squads are public, but the panel says so plainly.
  - Free limits are set per Google project and shown in the AI Studio console. A 429 error shows "Gemini's free limit reached, try later", and the cards fall back to rule-only.
- **Key safety:**
  - The key lives in IndexedDB (`aiConnection`). It is left out of Export JSON and removed by Delete all.
  - A strict CSP: `connect-src 'self' https://generativelanguage.googleapis.com <supabase>`, and no third-party scripts.
  - The key is never logged and never sent to our server.
  - "Disconnect" deletes the key locally and links to AI Studio's API keys page so the user can revoke it there.
- **Later (not now): "Connect with OpenRouter".** Notes from the 15 Oct research, for when it's added:
  - OAuth PKCE runs entirely in the browser: `https://openrouter.ai/auth?callback_url=…&code_challenge=…&code_challenge_method=S256`, then POST `/api/v1/auth/keys`. No client secret is needed, and localhost works.
  - CORS allows `*`.
  - Free models allow 50 requests a day, or 1,000 with $10+ of credits.
  - The best free model is on NVIDIA's trial terms, which allow training on prompts.

**Validation:** zod 4.6 at every trust boundary: request bodies, FPL responses and LLM output.

**Hosting:** Cloudflare Workers (Free) via `@opennextjs/cloudflare` 1.20.12, with wrangler 4.148 as a devDependency.
- **I write `open-next.config.ts` by hand:**
  - `defineCloudflareConfig({ incrementalCache: staticAssetsIncrementalCache, enableCacheInterception: true })`
  - Prerendered pages are then served as static assets and never rendered by the Worker.
  - The default "dummy" cache would re-render every page inside the 10 ms CPU budget.
- No ISR, no cache components, no `proxy.ts`/middleware, and `images.unoptimized`.
- **Environment:**
  - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` go in `.env`; they must exist at build time.
  - No LLM key on the server. Only local scripts read `GEMINI_API_KEY`, from `.env.gemini`: the live Gemini test and the evaluation replay, which run with your own key. It must not be in `.env`, because OpenNext copies every `.env` variable into the Worker (`.open-next/cloudflare/next-env.mjs`).
  - `.dev.vars` holds `NEXTJS_ENV=development` and local test values for the site lock (`SITE_USER`, `SITE_PASSWORD`).

**Tests:** Vitest 5 in the Node environment on `lib/` functions and both route handlers (FPL and Supabase stubbed with `fetch`). Logic that used to sit inside components lives in pure `lib/` functions, so it runs in Node. `pnpm test:coverage` measures `lib/` and `app/api/` and fails below the thresholds in `vitest.config.mts` (raised as coverage grows, never lowered); CI's `test` job runs it on every push and PR. No jsdom, no Playwright.

**Package manager:** pnpm 12.3 (your choice, 17 Oct), pinned in `package.json` `packageManager`; `package-lock.json` is gone.
- pnpm 12 blocks install scripts by default, so `pnpm-workspace.yaml` allows them for esbuild, workerd and unrs-resolver.
- The OpenNext Turbopack path bug under pnpm did not show: the 17 Oct deploy was built from a pnpm install and served every route.
- Use `pnpm run deploy`, not `pnpm deploy` (that is pnpm's own workspace command).

**Skipped on purpose:**
- **No state library:** React state plus one hook over idb-keyval.
- **No TanStack Query, no ORM, no AI SDK** (plain `fetch` to Gemini's OpenAI-compatible endpoint).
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
    api/tools/route.ts       one read-only KG tool per call (chat tool loop); no LLM on the server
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
    llm/                     browser only ("use client"): the user's own Gemini key
      client.ts              OpenAI-compatible fetch + SSE parsing; base URL = Gemini (OpenRouter later)
      rank.ts                prompt from candidates + facts, JSON-schema answer, zod + ID/fact check, rule-only fallback
      chat.ts                tool loop against /api/tools (max 5 turns), whole answer, cited fact ids → sources
    schemas.ts               zod: API bodies, FPL payloads, LLM output
    fixtures/                sample manager + snapshot JSON (tests)
  public/replay/             recorded demo states (phase 5)
  scripts/replay.ts          evaluation replay (local only)
  open-next.config.ts  wrangler.jsonc  worker.ts (site lock)  next.config.ts  postcss.config.mjs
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
  1. Read IndexedDB (`teamId`, `pending`, `suggestions`, `feedback`, `goal`). Drop pending moves whose gameweek deadline has passed.
  2. `POST /api/manager/state` with `pending`.
  3. If `suggestions` has no entry for the next gameweek, `POST /api/suggest` with `trigger: "initial"`. Otherwise show the stored one, with **no LLM call** (unless it fell back to rules while a key is connected: then it is ranked again).
  4. Read `changes` where `player_id` is a player in the stored suggestion or the pending moves, and `collected_at >` the suggestion's `createdAt` (the collector run its data came from).
     - If any row exists, `POST /api/suggest` with `trigger: "reconsideration"`.
     - **Append** the new version, keeping the old one for History and the Tuesday-vs-deadline check.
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
- **AI connection:** a `ConnectAiPanel` with these parts:
  - "Use your Gemini key": paste the key, then "Test"
  - a model picker (Gemini Flash models)
  - a plain note that prompts go to Google under your account's terms, and that the free tier may use them to improve Google products
  - "Disconnect"

  With no connection the dashboard runs in **rule-only mode**: cards show "Ranked by rules · connect an AI for explanations", and chat is disabled with a Connect link.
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

All routes are `POST` with a zod-checked body and never call an LLM. The team ID appears only in the `/api/manager/state` body: never in a URL, header, log line or LLM payload.

**`/api/manager/state`**
- **Request:** `{ teamId, pending[] }`
  - `pending = { label, out?, in?, outId?, inId?, gw?, chip?, inCost?, outSell? }` (transfer and chip moves only, at most 40; `inCost`/`outSell` are the tenths prices when the move was made)
- **Response:** `{ gw, deadline, gws, squad[], bank, freeTransfers, squadValue, chipsLeft, pendingChip?, past[], pendingApplied }`
  - `squad[]`: selling price, club, position, availability, next 5 fixtures with blank/double flags
  - `past[] = { gw, points, overallRank, bank, transfers: {outId, inId, inCost, out, in}[], hit, captainId, captain, chip }` (`captainId` and `captain` are null before the last 5 played gameweeks, `chip` is null when none was played)
- **Behaviour:**
  - Fetches `/history/` and `/transfers/`, plus `/event/{gw}/picks/` for the last 5 played gameweeks (`captainId` is null before them) and, for a manager who joined after GW1, up to 15 `element-summary/{id}/` calls for joining prices. With the 7 Supabase queries (never retried) that is 29 subrequests; FPL calls answered 429/5xx share the other 21 as retries (one per call at most), so a call stays within the 50-subrequest limit. A 404 from `element-summary/` falls back to the season-start price, and one from `picks/` answers 503 `fpl_busy`: only `/history/` can say the team doesn't exist.
  - Purchase price = `element_in_cost` from `/transfers/`, otherwise `now_cost − cost_change_start` for the GW1 squad. Selling price follows FPL's half-the-rise rule.
  - Applies pending moves the live picks don't already include.
  - `ponytail:` FPL is re-fetched on every call. Cache `past[]` in IndexedDB only if FPL rate-limits.

**`/api/suggest`**
- **Request:** `{ state, feedback[], goal?, trigger: "initial" | "reconsideration" | "pending" }`
  - The client posts back the state from `/api/manager/state`, so the team ID never reaches this route. This replaces ARCHITECTURE §4's old `{teamId, pending[], …}`. While the KG is behind the deadline (its next gameweek ≠ `state.gw`), the route answers 503 `kg_unavailable`. After GW38 both routes answer 503 `season_over`.
- **Response:** `{ gw, createdAt, facts[], cards: { transfers[], captains[], chips[] }, cases[], profile }`, every list in rule order (the first 3 transfers sell and buy different players). The browser then:
  1. asks the user's LLM to rank `candidates` with `facts`
  2. checks the answer
  3. stores the final `{ …cards, mode: "llm" | "rule-only", llmCheckFailed }` as the suggestion
  - Cards are `TransferSuggestion | CaptainSuggestion | ChipSuggestion` (`lib/contracts.ts`). Each has `id` (the candidate id: `t:<out>><in>`, `roll`, `c:<id>`, `chip:<name>:play|hold`), `rank?`, `kind`, `confidence: {label, value}`, `evidence: {src, text, meta, factId?}[]`, `move?` (what "Mark as made" adds), `score?` and `why?` (the LLM's, absent in rule-only mode). Transfers add `gain`, `bankAfter`, `ftAfter` and `hit`; captains `captain`, `vice` and `points`; chips `play`, `hold` and `note`.
- **What the LLM receives (built in the browser by `lib/llm/rank.ts`):** candidate IDs, graph and news facts, the closest past cases, the profile, squad, bank, free transfers and chips left. Never a team ID or a name. A unit test checks the payload builder.

**`/api/tools`** (chat runs in the browser against the user's own Gemini key)
- **Request:** `{ name, args, state? }`. Exactly one tool per call, three tools (18 Oct; fixtures and availability are folded into `get_player`):
  - `get_player { name }`: accent- and case-insensitive whole-word prefix match on web, first and second name ("son" is not Johnson; an exact name wins). One match → status, chance, news and return date, ep_next, ownership, recent games, next 5 fixtures; several → `choices: [{id, name, club, pos}]` (≤6, most owned first); none → say so.
  - `evaluate_transfer { outId, inId }` (needs `state`): scored by `transfers(ctx, only)` like a card, or `whyNot` in plain words.
  - `evaluate_chip { chip }` (needs `state`): now versus the best later gameweek in the half.
- **Response:** plain JSON whose `facts` carry ids (`pl:`, `nf:`, `ra:`, `ow:`, `fx:`, `gw:`, `tr:`, `ch:`). The browser sends them back as `role: "tool"` messages; the answer cites ids in brackets and only ids a tool returned become source chips. `choices` stop the loop and show as "Which Bruno do you mean?" buttons.
- The browser posts the state without `past[]`; the `adviceGw` staleness guard is the same as `/api/suggest`. Nothing streams on our server.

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
     - `news.go`, **rules only** (no app-owned LLM key). Unmatched notes are stored with `method = "unparsed"` for a manual look. Plus the ~100-note labelled sample.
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
   - **First:** the Connect panel (Gemini key and Test, plus a day-one check that the JSON-schema format and tool calls work on Gemini's compatible endpoint), then `lib/llm/rank.ts` (JSON schema, zod and ID/fact check, rule-only fallback). It must be live before the **GW10 deadline, Fri 6 Nov 18:30 UTC (Sat 01:30 Thailand)**, because the agent's team follows it from GW10.
   - **Then:** episodes, profile, goal question, the 1–5 rating, and History with real outcomes.
   - **Chat last:** `lib/llm/chat.ts` (streamed from Gemini, tool loop on `/api/tools`). If streaming misbehaves, use non-streaming with a typing indicator.
5. **Nov 9–13: evidence and demo.**
   - `scripts/replay.ts` over GW8–10, using your own `GEMINI_API_KEY` from `.env.gemini` and one fixed Flash model. The run is spread over days if the free limit bites. It has these switches: `--rule-only`, `--no-cases-profile`, `--no-news`, `--repeat 3` and `--perturb`. It writes JSON with legality, `llmCheckFailed`, the top transfer, the captain vs the real captain, and the explanations for the 30-explanation read.
   - `replay.ts --record gw8-tue` writes `public/replay/gw8-tue.json` (`{state, suggestion, changes, ranAt, deadline}`). `/dashboard?replay=gw8-tue` loads that file instead of the routes and Supabase, shows the "Replay · GW8 as of Tue" chip and writes nothing to IndexedDB. The demo then never depends on live FPL.
   - **Metrics borrowed from two reference repos (ideas only, re-implemented; cite both as related work):**
     - *Hindsight-best upper bound* (177arc/fpl-advisor, MIT): for each replayed gameweek, the best legal single transfer by actual points over 3 GWs. Report each method's share of it, so "+6" reads against what was possible.
     - *A 5th baseline, the naive community score* (Delaney/fpl-transfer-advisor, no license, so the formula only): `(2·total_points + 10·form + 5·points per £m) × (minutes > 500 ? 1 : 0.5)`, best same-position affordable swap. Computed from the pre-deadline `bootstrap-static` snapshot in the collector's raw store, never from later data.
     - *MAE of the 1-GW estimate*: our adjusted estimate (shrunk `ep_next`, return dates, relative FDR) vs raw `ep_next`, against actual points, over **every** player in the snapshot. No "played > 0" or "minutes > 50%" filter: 177arc's backtest filters on those and so leaks the result.
     - Ablations add `--absolute-fdr` (B3 off), and `--no-news` now also turns off the return-date logic (B2).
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
4. **Gemini's free tier has limits and can change:** limits are per project and not published, and Google may use free-tier prompts.
   - **Mitigation:** the Connect panel discloses the data use; 429 handling falls back to rule-only ranking; the replay is spread over days.
   - **Fallback:** a few dollars on Gemini's paid tier, which isn't used for training, or OpenRouter later.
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
- **Privacy line 3 (bring-your-own AI):** "The AI you connect (your own Gemini key) sees your squad, bank, free transfers, chips left, a summary of your past gameweeks and your chat questions. It never receives your name, team name or team ID, and our server never sees your prompts or your AI key." (Apply in phase 4, when the Connect panel lands.)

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
7. **AI: bring-your-own Gemini key only (for now), no app-owned key.** Users paste a Google AI Studio key. The browser calls Gemini's OpenAI-compatible endpoint, and the news extractor is rules-only. "Connect with OpenRouter" is planned for later. Your `GEMINI_API_KEY` in `.env` is used only by local scripts.

**Phase 0 results (15 Oct):**
- The anon role can already SELECT all nine tables, so no grant is needed.
- `player_gw_stats` and `news_facts` are empty (phase 2).
- The collector runs on the laptop. The GitHub cron needs the three Actions secrets.
- **Deferred (you, 15 Oct), resumed 17 Oct:** the FPL Worker probe and every Cloudflare deploy were skipped until 17 Oct. See "Deploy status (17 Oct)" below.

**Phase 1 status (15 Oct):** all three screens are ported with sample data, and the review findings are fixed.
- tsc, eslint and `next build` are clean, and all routes are static.
- Checked in the browser at 1440 px and at 375 px.
- Deploying is deferred (see above).

**Phase 2 status (15 Oct):**
- **Go repo:** migration `0002` was applied to Supabase in a transaction, and `bin/collector` was rebuilt for launchd. The first run stored 193 news facts (all rule-parsed, 0 unparsed) and 3,883 `player_gw_stats` rows for GW1–6. A second run added nothing, so reruns don't duplicate.
- **Run status:** a partial failure, such as a missed gameweek fetch or raw upload, is now a warning in the run note and the run stays `ok`.
- **Web repo:** `lib/database.types.ts`, `lib/supabase.ts`, the live freshness pill, the next-deadline tile (Asia/Bangkok), and `lib/kg.ts` with 9 Vitest tests. tsc, eslint and the build are clean, and every page is static.
- **Waiting on the Supabase publishable key in `.env`:** until it's there, the pill hides and the deadline tile shows sample values.
- **Commits:** nothing is committed in either repo.

**Phase 3 + Gemini ranking status (16 Oct):**
- **Routes, tested live with FPL's public team 1:** `/api/manager/state` (about 1.7 s; legal 15-player squad with real selling prices, free transfers, chips and fixtures) and `/api/suggest` (69 ms; 16 transfer cards, 5 captain cards, 1 chip card, every cited fact present).
- **Dashboard:** runs on real data (deadline, bank, free transfers, value, chips, live freshness pill, squad table, cards). Your browser stores the suggestions, feedback and pending moves. 73 tests pass.
- **Gemini:** checked live with your key. `gemini-3.5-flash` ranked a real squad in about 9.5 s and passed every ID and fact check; `pnpm test:gemini` repeats it.
  - "Test and save" now saves the first preferred model that answers, because `gemini-2.5-flash` is retired for new keys.
  - An overloaded model retries once on `gemini-3.1-flash-lite`.
- **Ranking fixes (were known weaknesses):**
  - FPL's `ep_next` is close to recent form, so it overrated players with few minutes (Henderson: 10.0 from 180 minutes). It is now shrunk down toward the position average (median `ep_next` of available regulars, 360+ minutes) with weight K = 270 minutes, never raised, and card confidence drops to 0.6× at 0 minutes. A "Sample size" evidence line shows the shrunk value. Needs `players.minutes` (migration 0003).
  - The top 3 transfer cards now sell 3 different players (rule-only order, and the Gemini check rejects a repeated sell when that is achievable).
  - Bench Boost confidence uses the bench player with the fewest minutes, usually the backup goalkeeper, so it is mostly Low. Tune from the replay.

**Deploy status (17 Oct):**
- **Live at** https://fpl-advisor-web.htinlin01.workers.dev (the first deploy was from the laptop; a custom domain from the Student Pack comes later as a `routes` entry with `custom_domain: true`).
- **Gemini key out of the Worker:** OpenNext copies every `.env` variable into the Worker (`.open-next/cloudflare/next-env.mjs`), so `GEMINI_API_KEY` moved to `.env.gemini`. The Worker is 1.46 MiB gzipped (Free limit 3 MiB).
- **CI/CD (`.github/workflows/deploy.yml`):** every push and PR runs `pnpm install --frozen-lockfile`, lint, tsc and the tests; a push to `main` also runs `pnpm run deploy`. Repo settings need the secret `CLOUDFLARE_API_TOKEN` and the variables `CLOUDFLARE_ACCOUNT_ID`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. The deploy job stops unless the key starts with `sb_publishable_`. Simulated in a clean clone: all steps pass, and with env vars only the Worker holds no `.env` values.
- **Checks on the first deploy (version 16009fe6, unlocked; `wrangler tail` cpuTime/wallTime):**
  - **FPL from Cloudflare:** about 29 state calls over about 5 minutes (SIN and NRT colos) all returned 200 JSON. There were no 403, 429, challenge pages or rising latency. Error paths: `abc` gives 400, an unknown team gives 404, GET gives 405, and bad JSON gives 400. This doesn't yet show behaviour over a day or near a deadline. A block would reach users as an unlogged 503 `fpl_busy`.
  - **CPU (risk 1):** every API call was over 10 ms. `manager/state`: p50 56 ms, p95 190 ms (n = 8). `suggest`: p50 31 ms, p95 172 ms (n = 20). The two clusters are 12–37 ms and 140–360 ms, and the cause of the high one is unproven. The prerendered pages cost 5–14 ms. Even so, 0 of about 100 events were stopped (`outcome: ok`, no `exceededCpu`). So the 7 ms target is missed, and the Free limit was exceeded but not enforced in this run. Watch the Workers logs for `exceededCpu`; the fallback is Workers Paid ($5/month).
  - **Leaks:** none. Client JS holds only the publishable key and the Supabase URL, there are no source maps, and `/.env` and similar paths return 404. Both API routes send `cache-control: no-store`. The state response has no manager identifiers; `past[].overallRank` is the only quasi-identifier.
  - **Ceilings found (fixed 17 Oct):** `loadKg` selected whole tables, so PostgREST's 1,000-row default would have cut `news_facts` later in the season. It now selects only the columns `lib/kg.ts` reads (tsc checks they match) and reads `news_facts` newest first with `limit(1000)`. At about 22 new notes a day that keeps about 6 weeks; an older note loses its kind and return date but keeps its text. A state call made 2 FPL calls plus 1 picks call per played gameweek, plus up to 15 `element-summary` calls for a late joiner, which would have passed the Free limit of 50 subrequests in the second half of the season. It now fetches picks for the last 5 played gameweeks only (`past[].captainId` is null before them), so the worst case at GW38 is 22 FPL calls plus 6 Supabase queries = 28, and `app/api/manager/state/route.test.ts` checks that count and the `news_facts` cap. A 503 `fpl_busy` now logs FPL's status code (never the team ID or URL) as `manager/state fpl_busy: FPL answered 403`.
- **Site lock:** `worker.ts` (the wrangler `main`) asks for HTTP Basic credentials before anything is served, including static files (`assets.run_worker_first`). The credentials are the Worker secrets `SITE_USER` and `SITE_PASSWORD`, set once with `pnpm exec wrangler secret put`; deploys keep them. With either unset, the site answers 503 (fails closed). Local preview reads test values from `.dev.vars`. `lib/site-lock.test.ts` covers the check.

**Phase 4 slice: History from real data (18 Oct):** the sample data and the "Sample data" chip are gone.
- **Your season:** one row per finished gameweek from the manager's FPL record (`past[]`, with names the state route now adds from the KG): points, overall rank, transfers (a Wildcard or Free Hit list folds), hit, captain with points, chip, and the transfer result after 1 and 3 GWs (points of the players bought minus those sold, minus hits; Free Hit after 3 = "—").
- **Decision log:** stored suggestions and feedback; a transfer accepted and then "Mark as made" stays in the log; "Made in FPL" comes from the record once the gameweek finishes, and FPL's record beats the button in the table and the tiles.
- **Points** come from `player_gw_stats`, read in the browser one gameweek at a time (no player or team id in any URL); `past[]` is never stored or exported.
- **Profile panel:** hits, transfers and chips from the record, plus a working goal select. The learned profile is still phase 4.
- Checked with team 1 at 1440 px and 375 px, and against SQL for one transfer. `lib/history.test.ts` covers the scoring rules. Known limit: the state call refuses the off-season (after GW38, 503 `season_over`), so History goes dark from late May.

**Tests and CI (18 Oct):**
- **Upgrade:** next 16.4.2, react 19.3.1, TypeScript 6.0.3, vitest 5.0.5, pnpm 12.14.0 and patch releases elsewhere. TypeScript 7 waits for typescript-eslint, which needs TS's JavaScript API (planned again for TS 7.1). ESLint stays on 9, since the React and import plugins inside eslint-config-next stop there, and `@types/node` stays on 22, matching Node 22.
- **Tests:** 99 → 329 in 23 files. Coverage of `lib/` and `app/api/` went from 93% lines and 82% branches to 97% and 93%. Each group of new tests was mutation-checked: all 52 one-line mutants (a flipped comparison, an off-by-one cap, a dropped rounding, a removed privacy strip) now fail a test.
- **Bugs fixed, each by a test that failed first:**
  - a doubtful player under 50% was valued at 0 points, because his "out" badge was read as a 0% chance
  - in a Wildcard or Free Hit week, transfer cards showed one free transfer too few for next week
  - a player missing from the KG with nothing paid on record was priced £0.0m, which `/api/suggest` rejects (now £4.0m, FPL's lowest price)
  - two captain moves could be pending at once, and a refused add-move was dropped silently (the form now says why)
  - re-deciding a card from an older version of the gameweek doubled its feedback, and `feedback[]` grew until `/api/suggest`'s 1,000 cap answered 400
  - a negative bank read "£-0.4m" (now "−£0.4m"); the add-move form offered players with no price at £0.0m
  - re-check windows compared timestamps as text ("Z" vs PostgREST's "+00:00")
  - a 429 never showed "Gemini's free limit reached", and a key with no Flash model showed "busy"
  - retries could take a GW38 late joiner's state call to 51 subrequests; a 404 from `element-summary/` or `picks/` said "Team not found"
  - team ID "0123" counted as a different team from "123" and wiped its data, and a failed delete during a team switch left the old team's data behind
  - History said "Couldn't reach the server" when Supabase answered with an error, and the freshness pill's age only moved on a refresh
  - the off-season answered 500 `internal` with an error log; it is now 503 `season_over`
- **CI:** `check` (lint, tsc, `next build`) and `test` (`pnpm test:coverage`) run on every push and PR; deploy needs both.

**Phase 4 status (18 Oct):** cognition is in, rule order unchanged (your choice: memory shapes only what your AI sees).
- **Episodic memory** (`lib/advisor/episodes.ts`): one case per finished gameweek from `past[]` (free transfers replayed with `freeTransfers`, bank, chips left, rank trend as a direction only; what you did; points net of the hit against your average). The 3 nearest by weighted distance go to the AI as `ep:` facts, and the top card shows "Most like this week: …". `overallRank` reaches `/api/suggest` for the trend only and never leaves it.
- **Learned profile** (`lib/advisor/profile.ts`): hits, transfers and rolled weeks, chips, risk style (Cautious / Balanced / Aggressive, `ponytail:` thresholds), advice taken, average Why? rating. `/api/suggest` returns it as `pf:` facts; History builds the same profile locally ("What the advisor learned"), so nothing extra is stored.
- **Goal data:** `selected_pct`, `first_name`, `second_name` are in the KG; buy and captain cards carry "Owned by X%" (`ow:`), which the goal rule cites.
- **Rating:** a Why? rating saves on its own (rating-only feedback) and survives a reload; "Rating saved on this device."
- **Chat:** as in §2 and §6. Disabled until a key is connected; chat is kept on the device (last 50) and left out of Export JSON (your choice).
- **Checked:** unit tests for each rule; live with your key: ranking with memory passes every check, and chat answered "How do Haaland's next fixtures look?" citing the player and 5 fixtures; "Should I sell Haaland for Watkins?" passed once on the lite model. The free tier hit 429 on `gemini-3.5-flash` after about 6 calls in 30 s, so a demo should space questions or use a paid key.
- **Replay switch:** `suggest(kg, state, createdAt)` without the memory argument is the `--no-cases-profile` ablation.
