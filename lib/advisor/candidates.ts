// Rule candidates for /api/suggest (ARCHITECTURE §3.5 step 2): transfers, captain, chips.
// Pure: the Kg and the posted state in, plain numbers out. lib/advisor/suggest.ts turns them into cards.
import type { ChipName, Fdr, Fixture, ManagerState, Pos, SquadPlayer } from "../contracts";
import { availability, nextFixtures, type Kg, type KgPlayer } from "../kg";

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
/** ep_next follows recent form, which an easy run inflates and a hard one deflates: each club's factors are divided by
 *  the mean factor of its last 4 finished fixtures, the divisor clamped to 0.8–1.25. false = absolute difficulty (the
 *  replay's --absolute-fdr ablation). */
export const RELATIVE_FDR = true;
/** News kinds whose return date is no comeback (a loan "until January" has one): out for the whole horizon. */
const GONE = new Set(["loan", "transfer", "left_club", "not_in_squad"]);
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
/** A squad player's chance of playing. The badge "out" also covers FPL's 'd' under 50% (state.ts statusOf), whose chance counts. */
export const availOf = (p: Pick<AdvisorPlayer, "status" | "chance">) => avail(p.status === "out" && !p.chance, p.chance);

// ponytail: ep_next is FPL's estimate for the whole NEXT gameweek (both matches of a double, 0 in a blank), and
// it already includes FPL's chance of playing (ep_next = form × chance / 100). Spreading it per match over later
// gameweeks, scaled by difficulty, is a heuristic (slightly pessimistic for a player recovering from a knock). A club that blanks next gameweek leaves its players at 0 for every gameweek (they look like
// sells, never buys); load player_snapshots' last ep_next before the blank when blank weeks come, or swap in
// a per-fixture points model if the replay shows it misleads.
/** Estimated points over slots [from, to) (slots[0] = the gameweek ep_next is for): every fixture counts, a blank adds 0.
 *  ep_next already applies FPL's chance, which is for slot 0 only: a doubtful player's later slots divide it back out.
 *  Out (chance 0) gives 0, or from `back.slot` on his returning estimate per match. A fixture's `factor` (context's
 *  relative difficulty) replaces the absolute one. */
export function est(
  epNext: number,
  chance: number,
  slots: (Fixture & { factor?: number })[][],
  from = 0,
  to = slots.length,
  back?: { slot: number; ep: number },
) {
  const perMatch = epNext / Math.max(1, slots[0]?.length ?? 1);
  let sum = 0;
  for (let i = from; i < to && i < slots.length; i++) {
    const m = !chance ? (back && i >= back.slot ? back.ep : 0) : i === 0 ? perMatch : perMatch / chance;
    for (const f of slots[i]) sum += m * (f.factor ?? FDR_FACTOR[f.fdr]);
  }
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

const fdrOf = (difficulty: number | null) => Math.min(5, Math.max(1, difficulty ?? 3)) as Fdr;

/** Fixture slots per club from the advice gameweek: to the end of the half, +3 for the wildcard's 4-GW look-ahead.
 *  Each fixture's factor is relative to the club's last 4 finished fixtures (RELATIVE_FDR). */
export function context(kg: Kg, state: AdvisorState) {
  const n = Math.max(5, halfEnd(state.gw) - state.gw + 4);
  const slots = new Map<number, (Fixture & { factor: number })[][]>();
  for (const teamId of kg.teams.keys()) {
    // Own-side difficulty (lib/kg.ts nextFixtures). ponytail: "finished" is the gameweek's flag, so a live
    // gameweek's played matches wait for it; load fixtures.finished if that lag shows in the replay.
    const past = (kg.fixturesByTeam.get(teamId) ?? []).filter((f) => kg.gameweeks.get(f.gw ?? 0)?.finished).slice(-4);
    const mean = past.reduce((s, f) => s + FDR_FACTOR[fdrOf(f.home_id === teamId ? f.home_difficulty : f.away_difficulty)], 0) / past.length;
    const form = RELATIVE_FDR && past.length ? 1 / Math.min(1.25, Math.max(0.8, mean)) : 1;
    const own = nextFixtures(kg, teamId, state.gw, n).map((s) =>
      s.fixtures.map((f) => {
        const fdr = fdrOf(f.difficulty);
        return { opp: f.opponentShort, home: f.home, fdr, factId: f.fact, factor: FDR_FACTOR[fdr] * form };
      }),
    );
    slots.set(teamId, own);
  }
  return { kg, state, slots, prior: priors(kg) };
}
export type Ctx = ReturnType<typeof context>;
export const slotsOf = (ctx: Ctx, teamId: number) => ctx.slots.get(teamId) ?? [];
/** A squad player's ep_next, shrunk by his minutes. */
const epOf = (ctx: Ctx, p: AdvisorPlayer) => shrunkEp(p.epNext, p.minutes, ctx.prior[p.pos]);

/** An out player's comeback from his news return date: the first slot whose deadline is on or after it (never slot 0,
 *  where FPL's 0% is fresher than the note), at his points per appearance over the last 8 finished gameweeks through
 *  shrunkEp (never up, so no appearances = no comeback). undefined: not out, no date, gone (GONE) or nothing to count.
 *  ponytail: full points from the first match back; discount it if the replay shows returning players start benched. */
export function comeback(ctx: Ctx, p: Pick<AdvisorPlayer, "id" | "pos" | "status" | "chance">) {
  if (availOf(p) > 0) return undefined;
  const nf = availability(ctx.kg, p.id)?.newsFact;
  if (!nf?.expected_return || GONE.has(nf.kind ?? "")) return undefined;
  const date = Date.parse(nf.expected_return);
  let slot = 1;
  while (Date.parse(ctx.kg.gameweeks.get(ctx.state.gw + slot)?.deadline ?? "") < date) slot++;
  const r = ctx.kg.recent.get(p.id);
  const ep = shrunkEp(r?.apps ? r.points / r.apps : 0, r?.minutes ?? 0, ctx.prior[p.pos]);
  return ep > 0 ? { slot, ep, date: nf.expected_return, fact: nf.fact } : undefined;
}
/** A squad player's estimate over slots [from, to). */
const estOf = (ctx: Ctx, p: AdvisorPlayer, from: number, to: number) =>
  est(epOf(ctx, p), availOf(p), slotsOf(ctx, p.teamId), from, to, comeback(ctx, p));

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
export function transfers(ctx: Ctx, only?: { outId: number; inId: number }): TransferCandidate[] {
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
    if (only && row.id !== only.inId) continue;
    const pos = POS[row.position ?? 0];
    const { team_id: team, now_cost: cost } = row;
    if (!pos || team == null || cost == null || inSquad.has(row.id)) continue;
    if (row.status !== "a" && (row.chance_next ?? 0) < 75) continue;
    const ep = shrunkEp(row.ep_next ?? 0, row.minutes, ctx.prior[pos]);
    pool[pos].push({ row, team, cost, est: est(ep, avail(false, row.chance_next), slotsOf(ctx, team), 0, 3) });
  }

  const bank = Math.round(state.bank * 10); // tenths, like now_cost
  const hit = state.freeTransfers > 0 ? 0 : 4;
  const est3 = (p: AdvisorPlayer) => estOf(ctx, p, 0, 3);
  // A bench player's points don't count, so a buy for him only adds what he beats the weakest starter in his
  // position by. ponytail: same-position comparison, a lower bound; make it formation-aware if the replay misses gains.
  const weakest: Partial<Record<Pos, { name: string; est: number }>> = {};
  for (const p of state.squad) {
    const e = est3(p);
    if (p.slot <= 11 && e < (weakest[p.pos]?.est ?? Infinity)) weakest[p.pos] = { name: p.name, est: e };
  }
  const kept: TransferCandidate[] = [];
  for (const out of state.squad) {
    if (only && out.id !== only.outId) continue;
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

/** Why transfers() leaves out one out → in, in plain words, checking its rules in its order. */
export function whyNot(ctx: Ctx, outId: number, inId: number): string {
  const { squad, bank } = ctx.state;
  const out = squad.find((p) => p.id === outId);
  const buy = ctx.kg.players.get(inId);
  if (!out) return "That player is not in your squad.";
  if (!buy) return "That player is not in FPL's data.";
  if (squad.some((p) => p.id === inId)) return `${buy.web_name} is already in your squad.`;
  if (POS[buy.position ?? 0] !== out.pos) return `${buy.web_name} plays a different position from ${out.name}.`;
  if (buy.status !== "a" && (buy.chance_next ?? 0) < 75) {
    return `${buy.web_name} is doubtful or out, so the advisor doesn't suggest buying now.`;
  }
  const cost = buy.now_cost ?? 0;
  if (cost > Math.round(bank * 10) + Math.round(out.sell * 10)) {
    return `Not enough money: ${out.name} sells for £${out.sell.toFixed(1)}m and you have £${bank.toFixed(1)}m in the bank, but ${buy.web_name} costs £${(cost / 10).toFixed(1)}m.`;
  }
  if (squad.filter((p) => p.teamId === buy.team_id).length + (buy.team_id === out.teamId ? 0 : 1) > 3) {
    return `${buy.web_name} would be a 4th player from one club.`;
  }
  return "The advisor has no price or club for that player.";
}

/** One named out → in, as transfers() scores it, or why it can't be made (chat's evaluate_transfer). */
export const evaluateTransfer = (ctx: Ctx, outId: number, inId: number): TransferCandidate | { reason: string } =>
  transfers(ctx, { outId, inId })[0] ?? { reason: whyNot(ctx, outId, inId) };

/** Starters who can play, best first by this gameweek's estimate (a double counts both matches). */
export const captains = (ctx: Ctx) =>
  ctx.state.squad
    .filter((p) => p.slot <= 11 && p.status !== "out")
    .map((p) => ({ p, est: estOf(ctx, p, 0, 1) }))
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
  const estAt = (p: AdvisorPlayer) => estOf(ctx, p, i, i + 1);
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
      const players = squad.filter((p) => (i === 0 && p.status === "out") || hardRun(slotsOf(ctx, p.teamId), i));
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
