// Rule candidates for /api/suggest (ARCHITECTURE §3.5 step 2): transfers, captain, chips.
// Pure: the Kg and the posted state in, plain numbers out. lib/advisor/suggest.ts turns them into cards.
import type { ChipName, Fdr, Fixture, ManagerState, Pos, SquadPlayer } from "../contracts";
import { nextFixtures, type Kg, type KgPlayer } from "../kg";

/** The squad fields the advisor reads; a full SquadPlayer fits. */
export type AdvisorPlayer = Pick<
  SquadPlayer,
  "id" | "name" | "club" | "teamId" | "pos" | "price" | "sell" | "purchase" | "slot" | "epNext" | "minutes" | "chance" | "status" | "statusLabel"
>;
/** The state fields the advisor reads; a full ManagerState fits. */
export type AdvisorState = Pick<ManagerState, "gw" | "bank" | "freeTransfers" | "chipsLeft" | "pendingChip"> & {
  squad: AdvisorPlayer[];
};

/** players.position 1–4. */
export const POS = [undefined, "GK", "DEF", "MID", "FWD"] as const;
/** Index = FPL difficulty 1–5. */
const FDR_FACTOR = [1, 1.2, 1.1, 1, 0.85, 0.7];
const MAX_TRANSFERS = 15;
/** Best buys kept per sold player, so the top 15 are not all one sale. */
const PER_OUT = 3;
// ponytail: fixed play thresholds (players), tune them from the replay.
const PLAY_MIN: Partial<Record<ChipName, number>> = { wildcard: 4, freehit: 3 };
// ponytail: fixed shrink constants (K = three full matches of weight on the prior; a regular has 4 full matches
// of minutes); tune them from the replay.
export const K = 270;
export const REGULAR = 360;

/** Chance of playing as 0–1: 0 when out, 1 when FPL has no doubt. */
export const avail = (out: boolean, chance: number | null) => (out ? 0 : chance == null ? 1 : chance / 100);
const availOf = (p: AdvisorPlayer) => avail(p.status === "out", p.chance);

// ponytail: ep_next is FPL's estimate for the whole NEXT gameweek (both matches of a double, 0 in a blank), and
// it already includes FPL's chance of playing (ep_next = form × chance / 100). Spreading it per match over later
// gameweeks, scaled by difficulty, is a heuristic (slightly pessimistic for a player recovering from a knock). A club that blanks next gameweek leaves its players at 0 for every gameweek (they look like
// sells, never buys); load player_snapshots' last ep_next before the blank when blank weeks come, or swap in
// a per-fixture points model if the replay shows it misleads.
/** Estimated points over slots [from, to) (slots[0] = the gameweek ep_next is for): every fixture counts, a blank adds 0.
 *  chance only gates: 0 (out) gives 0; otherwise ep_next has already applied it. */
export function est(epNext: number, chance: number, slots: Fixture[][], from = 0, to = slots.length) {
  if (!chance) return 0;
  const perMatch = epNext / Math.max(1, slots[0]?.length ?? 1);
  let sum = 0;
  for (let i = from; i < to && i < slots.length; i++) for (const f of slots[i]) sum += perMatch * FDR_FACTOR[f.fdr];
  return sum;
}

/** FPL's ep_next follows recent form, so a few minutes' worth is pulled down toward the position prior (never up:
 *  few minutes from not playing is no reason to expect more); unknown minutes leave it as is. */
export const shrunkEp = (epNext: number, minutes: number | null, prior: number) =>
  minutes == null ? epNext : Math.min(epNext, (minutes * epNext + K * prior) / (minutes + K));

/** Median ep_next of the available regulars (minutes ≥ REGULAR) in each position; 2.0 when there are none. */
function priors(kg: Kg): Record<Pos, number> {
  const eps: Record<Pos, number[]> = { GK: [], DEF: [], MID: [], FWD: [] };
  for (const r of kg.players.values()) {
    const pos = POS[r.position ?? 0];
    if (pos && r.status === "a" && r.ep_next != null && (r.minutes ?? 0) >= REGULAR) eps[pos].push(r.ep_next);
  }
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return !s.length ? 2 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  return { GK: median(eps.GK), DEF: median(eps.DEF), MID: median(eps.MID), FWD: median(eps.FWD) };
}

export const halfEnd = (gw: number) => (gw <= 19 ? 19 : 38);

/** Fixture slots per club from the advice gameweek: to the end of the half, +3 for the wildcard's 4-GW look-ahead. */
export function context(kg: Kg, state: AdvisorState) {
  const n = Math.max(5, halfEnd(state.gw) - state.gw + 4);
  const slots = new Map<number, Fixture[][]>();
  for (const teamId of kg.teams.keys()) {
    const own = nextFixtures(kg, teamId, state.gw, n).map((s) =>
      s.fixtures.map((f) => ({
        opp: f.opponentShort,
        home: f.home,
        fdr: Math.min(5, Math.max(1, f.difficulty ?? 3)) as Fdr,
        factId: f.fact,
      })),
    );
    slots.set(teamId, own);
  }
  return { kg, state, slots, prior: priors(kg) };
}
export type Ctx = ReturnType<typeof context>;
export const slotsOf = (ctx: Ctx, teamId: number) => ctx.slots.get(teamId) ?? [];
/** A squad player's ep_next, shrunk by his minutes. */
const epOf = (ctx: Ctx, p: AdvisorPlayer) => shrunkEp(p.epNext, p.minutes, ctx.prior[p.pos]);

export type TransferCandidate = {
  out: AdvisorPlayer;
  buy: KgPlayer;
  estOut: number;
  estIn: number;
  /** Set when `out` is on the bench: the weakest starter in his position, whom the buy would replace in the team. */
  replaces?: { name: string; est: number };
  /** estIn − max(estOut, replaces.est) − hit, over the next 3 gameweeks. */
  gain: number;
  hit: number;
  /** £m */
  bankAfter: number;
  /** Players from the buy's club after the move. */
  clubAfter: number;
};

/** Legal single transfers (same position, affordable at the selling price, ≤ 3 per club), best first. */
export function transfers(ctx: Ctx): TransferCandidate[] {
  const { kg, state } = ctx;
  const inSquad = new Set(state.squad.map((p) => p.id));
  const perClub = new Map<number, number>();
  for (const p of state.squad) perClub.set(p.teamId, (perClub.get(p.teamId) ?? 0) + 1);

  // Buyable players by position, each 3-GW estimate computed once.
  const pool: Record<Pos, { row: KgPlayer; team: number; cost: number; est: number }[]> = {
    GK: [],
    DEF: [],
    MID: [],
    FWD: [],
  };
  for (const row of kg.players.values()) {
    const pos = POS[row.position ?? 0];
    const { team_id: team, now_cost: cost } = row;
    if (!pos || team == null || cost == null || inSquad.has(row.id)) continue;
    if (row.status !== "a" && (row.chance_next ?? 0) < 75) continue;
    const ep = shrunkEp(row.ep_next ?? 0, row.minutes, ctx.prior[pos]);
    pool[pos].push({ row, team, cost, est: est(ep, avail(false, row.chance_next), slotsOf(ctx, team), 0, 3) });
  }

  const bank = Math.round(state.bank * 10); // tenths, like now_cost
  const hit = state.freeTransfers > 0 ? 0 : 4;
  const est3 = (p: AdvisorPlayer) => est(epOf(ctx, p), availOf(p), slotsOf(ctx, p.teamId), 0, 3);
  // A bench player's points don't count, so a buy for him only adds what he beats the weakest starter in his
  // position by. ponytail: same-position comparison, a lower bound; make it formation-aware if the replay misses gains.
  const weakest: Partial<Record<Pos, { name: string; est: number }>> = {};
  for (const p of state.squad) {
    const e = est3(p);
    if (p.slot <= 11 && e < (weakest[p.pos]?.est ?? Infinity)) weakest[p.pos] = { name: p.name, est: e };
  }
  const kept: TransferCandidate[] = [];
  for (const out of state.squad) {
    const sell = Math.round(out.sell * 10);
    const estOut = est3(out);
    const w = out.slot > 11 ? weakest[out.pos] : undefined;
    const replaces = w && w.est > estOut ? w : undefined;
    const base = replaces?.est ?? estOut;
    const best: TransferCandidate[] = [];
    for (const c of pool[out.pos]) {
      if (c.cost > bank + sell) continue;
      const clubAfter = (perClub.get(c.team) ?? 0) + (c.team === out.teamId ? 0 : 1);
      if (clubAfter > 3) continue;
      const gain = c.est - base - hit;
      if (best.length === PER_OUT && gain <= best[PER_OUT - 1].gain) continue;
      best.push({ out, buy: c.row, estOut, estIn: c.est, replaces, gain, hit, bankAfter: (bank + sell - c.cost) / 10, clubAfter });
      best.sort((a, b) => b.gain - a.gain);
      if (best.length > PER_OUT) best.pop();
    }
    kept.push(...best);
  }
  return kept.sort((a, b) => b.gain - a.gain).slice(0, MAX_TRANSFERS);
}

/** Starters who can play, best first by this gameweek's estimate (a double counts both matches). */
export const captains = (ctx: Ctx) =>
  ctx.state.squad
    .filter((p) => p.slot <= 11 && p.status !== "out")
    .map((p) => ({ p, est: est(epOf(ctx, p), availOf(p), slotsOf(ctx, p.teamId), 0, 1) }))
    .sort((a, b) => b.est - a.est);

type ChipValue = { value: number; players: AdvisorPlayer[] };
export type ChipCandidate = {
  chip: ChipName;
  play: boolean;
  /** Holding loses a chip: this is the half's last deadline, or as many chips are left as deadlines (one per gameweek). */
  lastChance: boolean;
  now: ChipValue;
  /** Best later gameweek in the half; null when none is left. */
  later: (ChipValue & { gw: number }) | null;
};

const hardRun = (slots: Fixture[][], i: number) =>
  slots.slice(i, i + 4).filter((s) => s.some((f) => f.fdr >= 4)).length >= 2;

/** The chip's value if played in slot i (gameweek gw + i): points for Bench Boost and Triple Captain, players for
 *  Wildcard and Free Hit. */
function chipValue(ctx: Ctx, chip: ChipName, i: number): ChipValue {
  const { squad } = ctx.state;
  const estAt = (p: AdvisorPlayer) => est(epOf(ctx, p), availOf(p), slotsOf(ctx, p.teamId), i, i + 1);
  const sum = (players: AdvisorPlayer[], f: (p: AdvisorPlayer) => number) => players.reduce((s, p) => s + f(p), 0);
  switch (chip) {
    case "bboost": {
      const players = squad.filter((p) => p.slot > 11);
      return { players, value: sum(players, estAt) };
    }
    case "3xc": {
      let best: AdvisorPlayer | undefined;
      let value = 0;
      for (const p of squad) {
        const e = p.slot <= 11 ? estAt(p) : 0;
        if (e > value) [best, value] = [p, e];
      }
      return { players: best ? [best] : [], value };
    }
    case "freehit": {
      // Starters with no match: a count, since a blanking player's ep_next is 0 in the blank week itself.
      const players = squad.filter((p) => p.slot <= 11 && slotsOf(ctx, p.teamId)[i]?.length === 0);
      return { players, value: players.length };
    }
    case "wildcard": {
      // Out now (only known for this gameweek), or difficulty 4–5 in 2 of the next 4 gameweeks.
      const players = squad.filter((p) => (i === 0 && availOf(p) === 0) || hardRun(slotsOf(ctx, p.teamId), i));
      return { players, value: players.length };
    }
  }
}

/** Play now vs the best later gameweek of the current half, per chip left; plus the half's first double. */
export function chips(ctx: Ctx) {
  const { gw, chipsLeft, pendingChip } = ctx.state;
  const end = halfEnd(gw);
  let span = 0; // gameweeks gw..end that the Kg knows
  while (gw + span <= end && ctx.kg.gameweeks.has(gw + span)) span++;

  let double: { gw: number; teamId: number; factId?: string } | null = null;
  for (const [teamId, slots] of ctx.slots) {
    const i = slots.slice(0, span).findIndex((s) => s.length > 1);
    if (i >= 0 && (!double || gw + i < double.gw)) double = { gw: gw + i, teamId, factId: slots[i][0].factId };
  }

  const lastChance = chipsLeft.length >= end - gw + 1;
  // One chip per gameweek: with one already marked as played, there is nothing to decide.
  const candidates = (pendingChip ? [] : chipsLeft).map((chip): ChipCandidate => {
    const now = chipValue(ctx, chip, 0);
    let later: ChipCandidate["later"] = null;
    for (let i = 1; i < span; i++) {
      const v = chipValue(ctx, chip, i);
      if (!later || v.value > later.value) later = { ...v, gw: gw + i };
    }
    const play = lastChance || (now.value > (later?.value ?? 0) && now.players.length >= (PLAY_MIN[chip] ?? 0));
    return { chip, play, lastChance, now, later };
  });
  return { halfEnd: end, double, candidates };
}
