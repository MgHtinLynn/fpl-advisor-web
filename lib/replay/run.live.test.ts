// Opt-in replay over real data: `pnpm replay` (skipped by `pnpm test`). Reads the public tables with the
// publishable key and the managers' public FPL records, replays each past deadline and writes results/replay-*.json.
// Team ids come from REPLAY_TEAMS (.env.replay, gitignored) and never reach the output: managers are A, B, C…
//
// Switches (env): REPLAY_GWS=7-10 · REPLAY_DAYS_BEFORE=3 (an earlier snapshot, for the reconsideration check) ·
// REPLAY_NO_NEWS=1 · REPLAY_NO_MEMORY=1 · REPLAY_LLM=1 (needs GEMINI_API_KEY; GEMINI_MODEL picks the model) ·
// REPLAY_REPEAT=3 (LLM runs per decision) · REPLAY_OUT=label (results/replay-<label>.json) ·
// REPLAY_SHUFFLE=1 (ranker lists in a seeded random order) · REPLAY_HIDE_SCORES=1 (gain, points, confidence withheld) ·
// REPLAY_GOAL=rank|rival (the manager's stated goal) · REPLAY_PACE_MS=8000 (pause between LLM calls) ·
// REPLAY_FIELD=1 (also writes results/field-<label>.json: every legal single transfer's predicted and realized gain).
import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { it } from "vitest";
import { buildManagerState, type ManagerPayloads } from "../advisor/state";
import { suggest } from "../advisor/suggest";
import type { SuggestionBase, TransferSuggestion } from "../contracts";
import type { Database } from "../database.types";
import { fetchHistory, fetchPicks, fetchTransfers } from "../fpl";
import type { Move } from "../history";
import { avail, availOf, comeback, context, est, shrunkEp, slotsOf, transfers } from "../advisor/candidates";
import type { Goal } from "../contracts";
import { buildKg } from "../kg";
import { PREFERRED_MODELS } from "../llm/client";
import { rankWithLlm, ruleOnly } from "../llm/rank";
import {
  bestSwap,
  kgRowsAsOf,
  legalSwaps,
  managerAsOf,
  percentile,
  pointsOf,
  probeMessages,
  realDecision,
  score,
  tally,
  versus,
  type Scored,
  type Snapshot,
  type Stat,
  type Tables,
} from "./replay";

const env = process.env;
const live = env.REPLAY === "1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const moveOf = (c: SuggestionBase): Move[] => (c.move?.outId != null && c.move.inId != null ? [{ outId: c.move.outId, inId: c.move.inId }] : []);
const hitOf = (c: SuggestionBase) => (c as TransferSuggestion).hit ?? 0;
type Choice = { id: string; factIds?: string[] };
/** One ranker call: the user message as sent and the model's parsed answer (null when it was not JSON). */
type Sent = {
  input: { candidates: { transfers: { id: string }[] } };
  answer: { transfers?: Choice[]; captain?: Choice; chip?: Choice } | null;
};

async function loadTables(): Promise<{ tables: Tables; snapshot: (day: string) => Promise<Snapshot[]>; last: number }> {
  const db = createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  const rows = async <T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data ?? [];
  };
  const gameweeks = await rows(db.from("gameweeks").select("id,deadline,finished,data_checked"));
  const done = gameweeks.filter((g) => g.finished && g.data_checked).map((g) => g.id);
  // PostgREST caps a query at 1,000 rows, so the stats come one gameweek at a time (about 670 rows each).
  const stats: Stat[] = [];
  for (const gw of done) {
    stats.push(...(await rows(db.from("player_gw_stats").select("player_id,gw,minutes,points,starts,defensive_contribution,xgc").eq("gw", gw))));
  }
  const tables: Tables = {
    teams: await rows(db.from("teams").select("id,short_name")),
    players: await rows(
      db.from("players").select(
        "id,web_name,first_name,second_name,team_id,position,now_cost,status,news,chance_next,ep_next,cost_change_start,minutes,selected_pct,form,total_points,penalties_order,corners_order,direct_freekicks_order",
      ),
    ),
    fixtures: await rows(db.from("fixtures").select("id,gw,home_id,away_id,home_difficulty,away_difficulty,kickoff")),
    gameweeks,
    newsFacts: await rows(db.from("news_facts").select("id,player_id,source_text,kind,expected_return,method,collected_at").limit(1000)),
    stats,
  };
  const snapshot = (day: string) =>
    rows(db.from("player_snapshots").select("player_id,price,status,news,chance_next,ep_next,selected_pct").eq("collected_on", day));
  return { tables, snapshot, last: Math.max(...done) };
}

async function loadManager(teamId: string): Promise<ManagerPayloads> {
  const retries = { left: 20 };
  const history = await fetchHistory(teamId, retries);
  const transfers = await fetchTransfers(teamId, retries);
  const picks = new Map<number, Awaited<ReturnType<typeof fetchPicks>>>();
  for (const h of history.current) {
    picks.set(h.event, await fetchPicks(teamId, h.event, retries));
    await sleep(150); // ponytail: no cache; ~12 polite FPL calls per manager per run
  }
  if (Math.min(...history.current.map((h) => h.event)) > 1) throw new Error("a manager who joined after GW1 needs joinPrices");
  return { history, transfers, picks };
}

it.skipIf(!live)(
  "replays past deadlines and writes results/replay-*.json",
  async () => {
    const teams = (env.REPLAY_TEAMS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!teams.length) throw new Error("REPLAY_TEAMS is empty (.env.replay)");
    const { tables, snapshot, last } = await loadTables();
    const [from, to] = (env.REPLAY_GWS ?? `7-${last}`).split("-").map(Number);
    const daysBefore = Number(env.REPLAY_DAYS_BEFORE ?? 0);
    const news = env.REPLAY_NO_NEWS !== "1";
    const withMemory = env.REPLAY_NO_MEMORY !== "1";
    const key = env.REPLAY_LLM === "1" ? env.GEMINI_API_KEY : undefined;
    const model = env.GEMINI_MODEL ?? PREFERRED_MODELS[0];
    const repeat = Number(env.REPLAY_REPEAT ?? 1);
    const shuffled = env.REPLAY_SHUFFLE === "1";
    const hideScores = env.REPLAY_HIDE_SCORES === "1";
    const goal = (env.REPLAY_GOAL || undefined) as Goal | undefined;
    const pace = Number(env.REPLAY_PACE_MS ?? 8_000);
    const fieldOut = env.REPLAY_FIELD === "1";
    const fields: unknown[] = [];
    // The ranker's request as sent (with any probe applied) and its raw answer, so the results hold the facts the
    // model itself cited. Only the body is read: the key travels in a header and never reaches the output.
    let seed = 0;
    let sent: Sent | null = null;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (typeof init?.body !== "string" || !String(input).endsWith("/chat/completions")) return realFetch(input, init);
      const body = JSON.parse(init.body);
      const m = probeMessages(body.messages[0].content, body.messages[1].content, { ...(shuffled ? { shuffleSeed: seed } : {}), hideScores });
      body.messages[0].content = m.system;
      body.messages[1].content = m.user;
      const res = await realFetch(input, { ...init, body: JSON.stringify(body) });
      const data = await res.clone().json().catch(() => null);
      let answer = null;
      try {
        answer = JSON.parse(data?.choices?.[0]?.message?.content ?? "");
      } catch {}
      sent = { input: JSON.parse(m.user), answer };
      return res;
    };
    const pts = pointsOf(tables.stats);
    const val = (r: Scored | undefined, span: 1 | 3) => (span === 1 ? r?.after1.value : r?.after3.value) ?? null;

    const decide = async (manager: string, payloads: ManagerPayloads, gw: number, m: number) => {
        const deadline = tables.gameweeks.find((g) => g.id === gw)?.deadline;
        if (!deadline) return null;
        const asOf = new Date(Date.parse(deadline) - daysBefore * 86_400_000).toISOString().slice(0, 10);
        const snap = await snapshot(asOf);
        if (!snap.length) throw new Error(`no snapshot on ${asOf} for GW${gw}`);
        const kg = buildKg(kgRowsAsOf(tables, snap, gw, asOf, news));
        const state = buildManagerState(kg, managerAsOf(payloads, gw), []);
        if (state.gw !== gw) throw new Error(`state is for GW${state.gw}, expected GW${gw}`);
        const resp = suggest(kg, state, `${asOf}T00:00:00Z`, withMemory ? { past: state.past, feedback: [] } : undefined);
        const rule = ruleOnly(resp);

        const real = realDecision(payloads, gw);
        const swaps = legalSwaps(kg, state);
        const legal = new Set(swaps.map((s) => `${s.outId}>${s.inId}`));
        const cards = resp.cards.transfers.filter((t) => t.type === "transfer");
        const hit = state.freeTransfers > 0 ? 0 : 4;
        const span = (g: number, n: number) => (id: number) => {
          let total = 0;
          for (let k = g; k < g + n; k++) total += pts.get(k)?.get(id) ?? 0;
          return total;
        };
        const one = (m: Move | null) => score(pts, last, gw, m ? [m] : [], m ? hit : 0);
        const scored = (c: SuggestionBase) => score(pts, last, gw, moveOf(c), moveOf(c).length ? hitOf(c) : 0);
        const gwPts = (id: number | null | undefined) => (id == null ? null : (pts.get(gw)?.get(id) ?? null));
        const captainId = Number(rule.captain.id.slice(2));

        // Every legal single transfer's realized one-gameweek gain: the field a pick is placed in.
        const field = swaps.map((s) => span(gw, 1)(s.inId) - span(gw, 1)(s.outId) - hit);

        const llm = [];
        let llmInput: unknown = null;
        for (let r = 0; key && r < repeat; r++) {
          seed = gw * 1000 + m * 100 + r;
          sent = null;
          let ranking = await rankWithLlm(resp, state, { provider: "gemini", key, model }, goal);
          for (let tries = 0; ranking.error && tries < 4; tries++) {
            await sleep(40_000); // the free tier's 429 clears within a minute
            ranking = await rankWithLlm(resp, state, { provider: "gemini", key, model }, goal);
          }
          const top = ranking.transfers[0];
          const call = sent as Sent | null;
          if (r === 0) llmInput = call?.input ?? null;
          const own = new Map<string, string[]>(
            [...(call?.answer?.transfers ?? []), call?.answer?.captain, call?.answer?.chip].flatMap((c) => (c ? [[c.id, c.factIds ?? []] as [string, string[]]] : [])),
          );
          llm.push({
            mode: ranking.mode,
            llmCheckFailed: ranking.llmCheckFailed,
            error: ranking.error ?? null,
            model: ranking.model ?? null,
            ids: ranking.transfers.map((t) => t.id),
            captainId: Number(ranking.captain.id.slice(2)),
            captainPts: gwPts(Number(ranking.captain.id.slice(2))),
            chip: ranking.chip?.id ?? null,
            top: { id: top.id, ...scored(top) },
            // The order the transfer options were sent in (the rule order unless shuffled).
            shown: (call?.input?.candidates?.transfers ?? []).map((t) => t.id),
            // For the faithfulness read: each pick's reason next to the facts it cites.
            explanations: [...ranking.transfers, ranking.captain, ...(ranking.chip ? [ranking.chip] : [])].map((c) => ({
              id: c.id,
              why: c.why ?? null,
              // The fact ids in the model's own answer (empty on a fallback); `cited` below is the card's evidence, those first.
              factIds: ranking.mode === "llm" ? (own.get(c.id) ?? []) : [],
              cited: c.evidence.filter((e) => e.factId).map((e) => `${e.factId}: ${e.text}`).slice(0, 6),
            })),
          });
          await sleep(pace);
        }

        // Large-n check of the rule engine: every legal single transfer the engine would consider (available buys), with
        // its predicted 3-GW gain from transfers() and four simplified variants (in − out, no bench rule, no hit):
        // full, no shrinkage, absolute difficulty, no difficulty, 1-GW horizon; plus the ep_next difference and the
        // realized 1- and 3-GW gains. Rows: [outId, inId, g, full, noShrink, absFdr, noFdr, h1, epDiff, r1, r3].
        if (fieldOut) {
          const ctx = context(kg, state);
          const byId = new Map(state.squad.map((p) => [p.id, p]));
          const variant = (id: number, v: "full" | "noShrink" | "absFdr" | "noFdr" | "h1") => {
            const sq = byId.get(id);
            const row = kg.players.get(id);
            const pos = sq?.pos ?? (["", "GK", "DEF", "MID", "FWD"][row?.position ?? 0] as "GK");
            const raw = sq ? sq.epNext : (row?.ep_next ?? 0);
            const minutes = sq ? sq.minutes : (row?.minutes ?? null);
            const ep = v === "noShrink" ? raw : shrunkEp(raw, minutes, ctx.prior[pos]);
            const chance = sq ? availOf(sq) : avail(false, row?.chance_next ?? null);
            const teamId = sq ? sq.teamId : (row?.team_id ?? 0);
            const slots = slotsOf(ctx, teamId).map((s) =>
              s.map((f) => ({ ...f, factor: v === "absFdr" ? undefined : v === "noFdr" ? 1 : f.factor })),
            );
            return est(ep, chance, slots, 0, v === "h1" ? 1 : 3, sq ? comeback(ctx, sq) : undefined);
          };
          const r = (x: number) => Math.round(x * 100) / 100;
          const rows = [];
          for (const s of swaps) {
            const c = transfers(ctx, s)[0];
            if (!c) continue; // a buy the engine never considers (not available)
            const d = (v: Parameters<typeof variant>[1]) => r(variant(s.inId, v) - variant(s.outId, v));
            const epd = r((kg.players.get(s.inId)?.ep_next ?? 0) - (kg.players.get(s.outId)?.ep_next ?? 0));
            const r3 = gw + 2 <= last ? span(gw, 3)(s.inId) - span(gw, 3)(s.outId) : null;
            rows.push([s.outId, s.inId, r(c.gain + c.hit), d("full"), d("noShrink"), d("absFdr"), d("noFdr"), d("h1"), epd, span(gw, 1)(s.inId) - span(gw, 1)(s.outId), r3]);
          }
          fields.push({ manager, gw, hit, top: rule.transfers[0].id, rows });
        }

        return {
          manager,
          gw,
          asOf,
          freeTransfers: state.freeTransfers,
          bank: state.bank,
          real: { ...score(pts, last, gw, real.moves, real.hit), chip: real.chip },
          rule: { id: rule.transfers[0].id, confidence: rule.transfers[0].confidence, ...scored(rule.transfers[0]) },
          top3: rule.transfers.map((t) => ({ id: t.id, confidence: t.confidence, after1: scored(t).after1.value })),
          epNext: one(bestSwap(swaps, (id) => kg.players.get(id)?.ep_next ?? 0, hit)),
          hindsight1: one(bestSwap(swaps, span(gw, 1), hit)),
          hindsight3: gw + 2 <= last ? one(bestSwap(swaps, span(gw, 3), hit)) : null,
          legalSwaps: swaps.length,
          // Mid-rank percentile among all legal single transfers by realized one-gameweek gain; `real` only when
          // the manager made at most one transfer (two transfers are not one draw from that field).
          pct: {
            randomMean: field.length ? Math.round((field.reduce((a, b) => a + b, 0) / field.length) * 100) / 100 : null,
            rule: percentile(field, scored(rule.transfers[0]).after1.value),
            epNext: percentile(field, one(bestSwap(swaps, (id) => kg.players.get(id)?.ep_next ?? 0, hit)).after1.value),
            real: real.moves.length <= 1 ? percentile(field, score(pts, last, gw, real.moves, real.hit).after1.value) : null,
          },
          legal: { cards: cards.length, ok: cards.filter((c) => legal.has(`${c.move?.outId}>${c.move?.inId}`)).length },
          captain: {
            rule: captainId,
            rulePts: gwPts(captainId),
            real: real.captainId,
            realPts: gwPts(real.captainId),
            bestPts: Math.max(...state.squad.map((p) => gwPts(p.id) ?? 0)),
          },
          newsFacts: resp.facts.filter((f) => f.id.startsWith("nf:")).length,
          newsInTop3: rule.transfers.filter((t) => t.evidence.some((e) => e.factId?.startsWith("nf:"))).length,
          cases: resp.cases.length,
          llm,
          llmInput,
        };
    };
    type Decision = NonNullable<Awaited<ReturnType<typeof decide>>>;
    const decisions: Decision[] = [];
    for (const [i, teamId] of teams.entries()) {
      const payloads = await loadManager(teamId);
      for (let gw = from; gw <= (to || from); gw++) {
        const d = await decide(String.fromCharCode(65 + i), payloads, gw, i);
        if (d) decisions.push(d);
      }
    }

    const col = (pick: (d: Decision) => Scored | null | undefined, s: 1 | 3) => decisions.map((d) => val(pick(d) ?? undefined, s));
    const methods = {
      rule: (d: Decision) => d.rule,
      real: (d: Decision) => d.real,
      epNext: (d: Decision) => d.epNext,
      llm: (d: Decision) => d.llm[0]?.top,
    };
    const first = decisions.filter((d) => d.llm.length);
    const cap = (k: "rulePts" | "realPts" | "bestPts") => tally(decisions.map((d) => d.captain[k]));
    const summary = {
      decisions: decisions.length,
      after1: Object.fromEntries(Object.entries(methods).map(([k, f]) => [k, tally(col(f, 1))])),
      after3: Object.fromEntries(Object.entries(methods).map(([k, f]) => [k, tally(col(f, 3))])),
      hindsight1: tally(decisions.map((d) => d.hindsight1.after1.value)),
      hindsight3: tally(decisions.map((d) => d.hindsight3?.after3.value)),
      ruleVsReal1: versus(col(methods.rule, 1), col(methods.real, 1)),
      ruleVsEpNext1: versus(col(methods.rule, 1), col(methods.epNext, 1)),
      ruleVsReal3: versus(col(methods.rule, 3), col(methods.real, 3)),
      llmVsRule1: versus(col(methods.llm, 1), col(methods.rule, 1)),
      llmVsReal1: versus(col(methods.llm, 1), col(methods.real, 1)),
      confidence: Object.fromEntries(
        ["High", "Medium", "Low"].map((label) => [
          label,
          tally(decisions.flatMap((d) => d.top3.filter((t) => t.confidence.label === label && !t.id.startsWith("roll")).map((t) => t.after1))),
        ]),
      ),
      legal: { cards: decisions.reduce((n, d) => n + d.legal.cards, 0), ok: decisions.reduce((n, d) => n + d.legal.ok, 0) },
      pct: {
        randomMean: tally(decisions.map((d) => d.pct.randomMean)).mean,
        rule: tally(decisions.map((d) => d.pct.rule)).mean,
        epNext: tally(decisions.map((d) => d.pct.epNext)).mean,
        real: tally(decisions.map((d) => d.pct.real)).mean,
        realN: tally(decisions.map((d) => d.pct.real)).n,
      },
      captain: { rule: cap("rulePts").mean, real: cap("realPts").mean, best: cap("bestPts").mean, n: cap("realPts").n },
      captainRuleVsReal: versus(decisions.map((d) => d.captain.rulePts), decisions.map((d) => d.captain.realPts)),
      newsTouched: decisions.filter((d) => d.newsInTop3 > 0).length,
      casesShown: decisions.filter((d) => d.cases > 0).length,
      llm: first.length
        ? {
            calls: decisions.reduce((n, d) => n + d.llm.length, 0),
            ranked: decisions.reduce((n, d) => n + d.llm.filter((l) => l.mode === "llm").length, 0),
            checkFailed: decisions.reduce((n, d) => n + d.llm.filter((l) => l.llmCheckFailed).length, 0),
            errors: decisions.reduce((n, d) => n + d.llm.filter((l) => l.error).length, 0),
            sameTopAsRule: first.filter((d) => d.llm[0].top.id === d.rule.id).length,
            stableTop: first.filter((d) => d.llm.every((l) => l.top.id === d.llm[0].top.id)).length,
          }
        : null,
    };

    const label = env.REPLAY_OUT ?? (key ? "llm" : "rule");
    mkdirSync("results", { recursive: true });
    const config = { gws: [from, to || from], daysBefore, news, memory: withMemory, llm: !!key, model: key ? model : null, repeat, shuffled, hideScores, goal: goal ?? null, lastFinished: last };
    if (fieldOut) writeFileSync(`results/field-${label}.json`, `${JSON.stringify(fields)}\n`);
    writeFileSync(`results/replay-${label}.json`, `${JSON.stringify({ config, summary, decisions }, null, 2)}\n`);
    console.log(JSON.stringify({ config, summary }, null, 1));
    console.table(
      decisions.map((d) => ({
        m: d.manager, gw: d.gw, ft: d.freeTransfers, rule: d.rule.id, conf: d.rule.confidence.value,
        rule1: d.rule.after1.value, real1: d.real.after1.value, ep1: d.epNext.after1.value, best1: d.hindsight1.after1.value,
        rule3: d.rule.after3.value, real3: d.real.after3.value, cap: `${d.captain.rulePts}/${d.captain.realPts}/${d.captain.bestPts}`,
        llm: d.llm[0]?.top.id ?? "", llm1: d.llm[0]?.top.after1.value ?? "",
      })),
    );
  },
  3_600_000,
);
