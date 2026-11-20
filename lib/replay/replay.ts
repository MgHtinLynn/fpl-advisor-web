// Replay (PLAN §7 phase 5): the knowledge graph and a manager's FPL record as they were before a past deadline,
// and what each method's move scored afterwards. Pure: rows in, numbers out (lib/replay/run.live.test.ts does the I/O).
import type { ManagerPayloads } from "../advisor/state";
import type { AdvisorState } from "../advisor/candidates";
import type { Row } from "../database.types";
import { swing, type Move, type Outcome, type Points } from "../history";
import type { Kg, KgPlayer, KgRows } from "../kg";

export type Snapshot = Pick<
  Row<"player_snapshots">,
  "player_id" | "price" | "status" | "news" | "chance_next" | "ep_next" | "selected_pct"
>;
export type Stat = Pick<
  Row<"player_gw_stats">,
  "player_id" | "gw" | "minutes" | "points" | "starts" | "defensive_contribution" | "xgc"
>;
/** Today's public rows. Only `snapshot` and `stats` are dated; see kgRowsAsOf for what that leaves as of today. */
export type Tables = {
  teams: KgRows["teams"];
  players: KgPlayer[];
  fixtures: KgRows["fixtures"];
  gameweeks: { id: number; deadline: string | null }[];
  newsFacts: (KgRows["newsFacts"][number] & { collected_at: string | null })[];
  stats: Stat[];
};

const DAY = 86_400_000;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * KG rows as of the daily snapshot of `asOf` (YYYY-MM-DD), with `gw` as the next gameweek.
 * Dated: price, status, news, chance, ep_next and ownership (the snapshot); minutes, season points, form and the
 * last-8 appearances (gameweek stats before `gw`); news facts collected by `asOf`.
 * ponytail: club, position, set-piece order and fixture difficulty have no history and stay as they are today;
 * form is the mean over the gameweeks of the 30 days before the deadline (FPL's is per match). Snapshot them in
 * the collector if a replay ever spans a transfer window or a rescheduled round.
 */
export function kgRowsAsOf(t: Tables, snapshot: Snapshot[], gw: number, asOf: string, news = true): KgRows {
  const deadline = (id: number) => Date.parse(t.gameweeks.find((g) => g.id === id)?.deadline ?? "");
  const before = t.stats.filter((s) => s.gw < gw);
  const formGws = new Set(t.gameweeks.filter((g) => g.id < gw && deadline(g.id) >= deadline(gw) - 30 * DAY).map((g) => g.id));
  const byPlayer = new Map<number, Stat[]>();
  for (const s of before) byPlayer.set(s.player_id, [...(byPlayer.get(s.player_id) ?? []), s]);
  const snap = new Map(snapshot.map((s) => [s.player_id, s]));

  const players = t.players.flatMap((p) => {
    const s = snap.get(p.id);
    if (!s) return []; // not in the game yet on that day
    const own = byPlayer.get(p.id) ?? [];
    const recent = own.filter((x) => formGws.has(x.gw));
    const start = (p.now_cost ?? 0) - (p.cost_change_start ?? 0);
    return [
      {
        ...p,
        now_cost: s.price,
        status: s.status,
        news: s.news,
        chance_next: s.chance_next,
        ep_next: s.ep_next,
        selected_pct: s.selected_pct,
        cost_change_start: (s.price ?? start) - start,
        minutes: sum(own.map((x) => x.minutes ?? 0)),
        total_points: sum(own.map((x) => x.points ?? 0)),
        form: recent.length ? Math.round((sum(recent.map((x) => x.points ?? 0)) / recent.length) * 10) / 10 : 0,
      },
    ];
  });

  // The player_recent_apps view (collector migration 0007), over the last 8 gameweeks before `gw`.
  const recentApps = [...byPlayer].flatMap(([player_id, own]) => {
    const last8 = own.filter((x) => x.gw >= gw - 8);
    if (!last8.length) return [];
    return [
      {
        player_id,
        n_gws: last8.length,
        apps: last8.filter((x) => (x.minutes ?? 0) > 0).length,
        full_apps: last8.filter((x) => (x.minutes ?? 0) >= 60).length,
        minutes: sum(last8.map((x) => x.minutes ?? 0)),
        points: sum(last8.map((x) => x.points ?? 0)),
        starts: sum(last8.map((x) => x.starts ?? 0)),
        def_contrib: sum(last8.map((x) => x.defensive_contribution ?? 0)),
        xgc: sum(last8.map((x) => x.xgc ?? 0)),
      },
    ];
  });

  return {
    teams: t.teams,
    players,
    fixtures: t.fixtures,
    gameweeks: t.gameweeks.map((g) => ({ ...g, is_next: g.id === gw, finished: g.id < gw })),
    newsFacts: news ? t.newsFacts.filter((n) => (n.collected_at ?? "").slice(0, 10) <= asOf) : [],
    recentApps,
  };
}

/** The manager's FPL record as it stood before the `gw` deadline (the picks of the 5 gameweeks before it). */
export function managerAsOf(p: ManagerPayloads, gw: number): ManagerPayloads {
  const played = p.history.current.filter((h) => h.event < gw);
  const keep = new Set(played.map((h) => h.event).sort((a, b) => a - b).slice(-5));
  return {
    history: { current: played, chips: p.history.chips.filter((c) => c.event < gw) },
    transfers: p.transfers.filter((t) => t.event < gw),
    picks: new Map([...p.picks].filter(([g]) => keep.has(g))),
    joinPrices: p.joinPrices,
  };
}

/** What the manager really did for `gw`: transfers, points hit, captain and chip. */
export function realDecision(p: ManagerPayloads, gw: number) {
  return {
    moves: p.transfers.filter((t) => t.event === gw).map((t) => ({ outId: t.element_out, inId: t.element_in })),
    hit: p.history.current.find((h) => h.event === gw)?.event_transfers_cost ?? 0,
    captainId: p.picks.get(gw)?.picks.find((x) => x.is_captain)?.element ?? null,
    chip: p.history.chips.find((c) => c.event === gw)?.name ?? null,
  };
}

/** gw → player → points, the shape lib/history swing() reads. */
export function pointsOf(stats: Stat[]): Points {
  const pts: Points = new Map();
  for (const s of stats) {
    if (!pts.has(s.gw)) pts.set(s.gw, new Map());
    pts.get(s.gw)!.set(s.player_id, s.points ?? 0);
  }
  return pts;
}

/**
 * Every legal single transfer: same position, affordable at the selling price, at most 3 per club. Written apart
 * from lib/advisor/candidates transfers() on purpose, so it can check that code's cards and feed the baselines
 * (it does not drop unavailable buys: hindsight may pick anyone).
 */
export function legalSwaps(kg: Kg, state: AdvisorState): Move[] {
  const inSquad = new Set(state.squad.map((p) => p.id));
  const perClub = new Map<number, number>();
  for (const p of state.squad) perClub.set(p.teamId, (perClub.get(p.teamId) ?? 0) + 1);
  const bank = Math.round(state.bank * 10);
  const POS = ["", "GK", "DEF", "MID", "FWD"];
  const swaps: Move[] = [];
  for (const out of state.squad) {
    const budget = bank + Math.round(out.sell * 10);
    for (const p of kg.players.values()) {
      if (inSquad.has(p.id) || POS[p.position ?? 0] !== out.pos || p.team_id == null || p.now_cost == null) continue;
      if (p.now_cost > budget) continue;
      if ((perClub.get(p.team_id) ?? 0) + (p.team_id === out.teamId ? 0 : 1) > 3) continue;
      swaps.push({ outId: out.id, inId: p.id });
    }
  }
  return swaps;
}

/** The swap with the highest value(in) − value(out) − hit, or null (keep the squad) when none beats 0. */
export function bestSwap(swaps: Move[], value: (id: number) => number, hit: number): Move | null {
  let best: Move | null = null;
  let top = 0;
  for (const s of swaps) {
    const v = value(s.inId) - value(s.outId) - hit;
    if (v > top) [best, top] = [s, v];
  }
  return best;
}

export type Scored = { moves: Move[]; hit: number; after1: Outcome; after3: Outcome };

/** Points of the players bought minus the players sold over 1 and 3 gameweeks, minus the hit; no move scores 0. */
export function score(pts: Points, last: number, gw: number, moves: Move[], hit: number): Scored {
  const after = (span: number): Outcome =>
    moves.length || hit ? swing(pts, last, gw, moves, hit, span) : gw + span - 1 > last ? { value: null } : { value: 0 };
  return { moves, hit, after1: after(1), after3: after(3) };
}

export type Tally = { n: number; mean: number | null; win: number; tie: number; loss: number };

/** Count, mean and win / tie / loss (above, at, below 0) of the outcomes that are known. */
export function tally(values: (number | null | undefined)[]): Tally {
  const v = values.filter((x): x is number => x != null);
  return {
    n: v.length,
    mean: v.length ? Math.round((sum(v) / v.length) * 100) / 100 : null,
    win: v.filter((x) => x > 0).length,
    tie: v.filter((x) => x === 0).length,
    loss: v.filter((x) => x < 0).length,
  };
}

/** Paired a − b over the decisions where both are known: how often a beat b. */
export const versus = (a: (number | null)[], b: (number | null)[]) =>
  tally(a.map((x, i) => (x == null || b[i] == null ? null : x - b[i]!)));

/** Mid-rank percentile (0–100) of `v` among `all`: the share below it plus half the share equal to it. */
export const percentile = (all: number[], v: number | null | undefined) =>
  v == null || !all.length
    ? null
    : Math.round(((all.filter((x) => x < v).length + all.filter((x) => x === v).length / 2) / all.length) * 1000) / 10;

/**
 * Replay-only probes of the ranker's input (the app never sends these). `shuffleSeed` sends the transfer, captain
 * and fact lists in a seeded random order and says so; `hideScores` withholds each option's gain, points and
 * confidence fields (the facts, which the ranker must cite, still state the estimates).
 */
export type Probe = { shuffleSeed?: number; hideScores?: boolean };

const ORDER = "Each list is in rule order, best first.";
const SCORES = ' "gain" and "points" are estimated FPL points; "confidence" is 0 to 1 and computed by code.';
const FIRST_CAPTAIN = "pick it only with the first captain candidate";

// mulberry32: a small seeded generator, so a shuffled run can be repeated.
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
function shuffle<T>(xs: T[], rnd: () => number) {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
}

/** lib/llm/rank's system and user messages with a probe applied. Throws when the prompt no longer has the sentence
 *  a probe replaces, so a reworded prompt cannot silently turn a probe off. */
export function probeMessages(system: string, user: string, probe: Probe): { system: string; user: string } {
  if (probe.shuffleSeed == null && !probe.hideScores) return { system, user };
  const p = JSON.parse(user);
  const swap = (from: string, to: string) => {
    if (!system.includes(from)) throw new Error(`probe: the ranker prompt no longer contains "${from}"`);
    system = system.replace(from, to);
  };
  if (probe.shuffleSeed != null) {
    const firstCaptain = p.candidates.captains[0]?.id;
    const rnd = rng(probe.shuffleSeed);
    for (const list of [p.candidates.transfers, p.candidates.captains, p.facts]) shuffle(list, rnd);
    swap(ORDER, "The lists are in no particular order.");
    if (system.includes(FIRST_CAPTAIN)) swap(FIRST_CAPTAIN, `pick it only with captain "${firstCaptain}"`);
  }
  if (probe.hideScores) {
    for (const c of [...p.candidates.transfers, ...p.candidates.captains, ...p.candidates.chips]) {
      delete c.confidence;
      delete c.gain;
      delete c.points;
    }
    swap(SCORES, "");
  }
  return { system, user: JSON.stringify(p) };
}
