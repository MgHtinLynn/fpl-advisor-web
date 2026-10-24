// Working memory (ARCHITECTURE §3.5 step 1): FPL manager payloads + the KG → ManagerState. Pure, no I/O.
// Money stays in tenths of £m (FPL's unit) until the output, so sums never pick up float noise.
import type { Availability, Fdr, ManagerState, PastGw, PendingMove, Pos, SquadPlayer } from "../contracts";
import type { FplHistory, FplPicks, FplTransfer } from "../fpl";
import { availability, nextFixtures, type Kg } from "../kg";
import { chipsLeft, isChip } from "./chips";

export type ManagerPayloads = {
  history: FplHistory;
  transfers: FplTransfer[];
  picks: Map<number, FplPicks>;
  /** Tenths: what a manager who joined after GW1 paid for squad players never transferred in (lib/fpl fetchPriceAt). */
  joinPrices?: Map<number, number>;
};

const POS: Pos[] = ["GK", "DEF", "MID", "FWD"]; // FPL element_type 1–4
/** Tenths: £4.0m, FPL's lowest starting price. */
const MIN_PRICE = 40;
const OUT_LABEL = new Map([
  ["i", "Injured"],
  ["s", "Suspended"],
  ["u", "Unavailable"],
  ["n", "Not in squad"],
]);

/** FPL status ('a','d','i','s','u','n') and chance of playing → the dashboard's availability badge. */
export function statusOf(status: string | null, chance: number | null): { status: Availability; statusLabel?: string } {
  const label = OUT_LABEL.get(status ?? "");
  if (label) return { status: "out", statusLabel: label };
  if (status === "d") return { status: chance == null || chance >= 75 ? "75" : chance >= 50 ? "50" : "out" };
  return { status: "fit" };
}

/** FPL keeps half of any rise (rounded down to £0.1m) and passes a fall on in full. Tenths in, tenths out. */
export const sellingPrice = (purchase: number, now: number) =>
  now > purchase ? purchase + Math.floor((now - purchase) / 2) : now;

/** Free transfers for `gw`, replayed from the manager's history (needs at least one gameweek played before it). Takes
 *  only what it reads, so episodes can replay past gameweeks from past[]. */
export function freeTransfers(
  history: { current: Pick<FplHistory["current"][number], "event" | "event_transfers">[]; chips: FplHistory["chips"] },
  gw: number,
): number {
  // ponytail: approximation of FPL's rule (unlimited before the first deadline, 1 after it, +1 a week, max 5; a
  // Wildcard or Free Hit week leaves them as they were, with no +1). Checked against FPL's hits: 554 of 554
  // gameweeks of 90 top managers matched on 24 Oct 2026 (with the +1 it was 536). One-off top-ups (like 2025/26's
  // AFCON 5 FT) are ignored; add them as exceptions here if FPL announces one.
  const played = history.current.filter((h) => h.event < gw).sort((a, b) => a.event - b.event);
  let ft = 1;
  for (const h of played.slice(1)) {
    const chip = history.chips.find((c) => c.event === h.event)?.name;
    if (chip === "wildcard" || chip === "freehit") continue;
    ft = Math.min(5, Math.max(0, ft - h.event_transfers) + 1);
  }
  return ft;
}

/** After GW38 there is nothing to advise on: the routes answer 503 season_over. */
export class SeasonOverError extends Error {}

/** The gameweek advice is for: FPL's next one, else the first unfinished. */
export function adviceGw(kg: Kg): number {
  const gws = [...kg.gameweeks.values()].sort((a, b) => a.id - b.id);
  const next = gws.find((g) => g.is_next) ?? gws.find((g) => !g.finished);
  if (!next) throw new SeasonOverError("the season is over"); // ponytail: no off-season mode
  return next.id;
}

const playedGws = (history: FplHistory) => history.current.map((h) => h.event).sort((a, b) => a - b);

/**
 * The gameweeks whose picks a state call fetches: the last 5 played. The squad needs the latest (and the one
 * before a Free Hit week); past[].captainId is null for older weeks.
 * ponytail: one picks call per played week would pass Workers Free's 50 subrequests late in the season. If
 * History needs older captains, keep the ones the browser has seen in IndexedDB.
 */
export const picksGws = (history: FplHistory) => playedGws(history).slice(-5);

/** The squad to advise on: the latest picks, or the ones before a Free Hit week (that squad reverts, with its bank). */
export function squadPicksOf(history: FplHistory, picks: Map<number, FplPicks>) {
  const played = playedGws(history);
  const latest = picks.get(played.at(-1) ?? 0);
  return latest?.active_chip === "freehit" ? (picks.get(played.at(-2) ?? 0) ?? latest) : latest;
}

type Slot = { id: number; slot: number; type: number; purchase: number; captain: boolean; vice: boolean; pending: boolean };

export function buildManagerState(
  kg: Kg,
  { history, transfers, picks, joinPrices }: ManagerPayloads,
  pending: PendingMove[],
): ManagerState {
  // Right after a deadline FPL's history already has that gameweek while the hourly KG still calls it next.
  const last = playedGws(history).at(-1) ?? 0;
  const gw = Math.max(adviceGw(kg), kg.gameweeks.has(last + 1) ? last + 1 : 0);
  const squadPicks = squadPicksOf(history, picks);
  if (!squadPicks) throw new Error("no picks for the latest gameweek");

  const lastBuy = new Map<number, FplTransfer>();
  for (const t of transfers) {
    const seen = lastBuy.get(t.element_in);
    if (!seen || Date.parse(t.time) > Date.parse(seen.time)) lastBuy.set(t.element_in, t);
  }
  // A player the KG doesn't have (left the league mid-season) keeps what was paid, never 0: /api/suggest rejects
  // a price of 0. With nothing paid on record (held since GW1), FPL's lowest starting price stands in.
  const nowCost = (id: number) =>
    kg.players.get(id)?.now_cost ?? lastBuy.get(id)?.element_in_cost ?? joinPrices?.get(id) ?? MIN_PRICE;
  // Players never transferred in were bought with the first squad: at the season-start price (now −
  // cost_change_start) for a GW1 manager, at the joining gameweek's price for a later one.
  const purchaseOf = (id: number) =>
    lastBuy.get(id)?.element_in_cost ?? joinPrices?.get(id) ?? nowCost(id) - (kg.players.get(id)?.cost_change_start ?? 0);
  const sellOf = (s: Slot) => sellingPrice(s.purchase, nowCost(s.id));

  const squad: Slot[] = squadPicks.picks.map((p) => ({
    id: p.element,
    slot: p.position,
    type: p.element_type,
    purchase: purchaseOf(p.element),
    captain: p.is_captain,
    vice: p.is_vice_captain,
    pending: false,
  }));
  let bank = squadPicks.entry_history.bank;
  let ft = freeTransfers(history, gw);
  // A chip marked as played is decided before the transfers, so move order doesn't matter: in a Wildcard or
  // Free Hit week every transfer is free.
  const left = chipsLeft(history.chips, gw);
  const pendingChip = pending.find((m) => m.chip && left.includes(m.chip))?.chip;
  const freeWeek = pendingChip === "wildcard" || pendingChip === "freehit";

  // Pending overlay: moves made in the FPL app since the last deadline, at the prices they were made at. A move the
  // live picks already show (its player in is in the squad) is skipped, and so is one that cannot apply (out
  // missing, unknown or other-position player in). Passes repeat until none applies, so a chain (A → B, B → C)
  // works in any order.
  let pendingApplied = 0;
  const apply = (m: PendingMove) => {
    if (m.outId == null || m.inId == null) return false;
    const i = squad.findIndex((s) => s.id === m.outId);
    const incoming = kg.players.get(m.inId);
    if (i < 0 || !incoming || incoming.position !== squad[i].type || squad.some((s) => s.id === m.inId)) return false;
    const cost = m.inCost ?? nowCost(m.inId);
    bank -= cost - (m.outSell ?? sellOf(squad[i]));
    if (!freeWeek) ft = Math.max(0, ft - 1);
    squad[i] = { ...squad[i], id: m.inId, purchase: cost, captain: false, vice: false, pending: true };
    pendingApplied++;
    return true;
  };
  for (let left = pending, before = -1; before !== pendingApplied; ) {
    before = pendingApplied;
    left = left.filter((m) => !apply(m));
  }

  const toPlayer = (s: Slot): SquadPlayer => {
    const p = kg.players.get(s.id);
    const a = availability(kg, s.id);
    const teamId = p?.team_id ?? 0;
    const slots = nextFixtures(kg, teamId, gw);
    return {
      id: s.id,
      teamId,
      slot: s.slot,
      name: p?.web_name ?? `#${s.id}`,
      club: kg.teams.get(teamId)?.short_name ?? "?",
      pos: POS[s.type - 1],
      price: nowCost(s.id) / 10,
      purchase: s.purchase / 10,
      sell: sellOf(s) / 10,
      ...statusOf(a?.status ?? null, a?.chance ?? null),
      news: a?.news || undefined,
      bench: s.slot > 11,
      pending: s.pending,
      captain: s.captain,
      vice: s.vice,
      epNext: p?.ep_next ?? 0,
      minutes: p?.minutes ?? null,
      chance: a?.chance ?? null,
      fixtures: slots.map((slot) =>
        slot.fixtures.map((f) => ({ opp: f.opponentShort, home: f.home, fdr: (f.difficulty ?? 3) as Fdr, factId: f.fact })),
      ),
      factIds: [a?.fact, a?.newsFact?.fact, ...slots.flatMap((x) => x.fixtures.map((f) => f.fact))].filter(
        (f): f is string => !!f,
      ),
    };
  };

  const name = (id: number) => kg.players.get(id)?.web_name ?? `#${id}`;
  const past: PastGw[] = history.current
    .filter((h) => kg.gameweeks.get(h.event)?.finished)
    .map((h) => {
      const chip = history.chips.find((c) => c.event === h.event)?.name;
      const captainId = picks.get(h.event)?.picks.find((p) => p.is_captain)?.element ?? null;
      return {
        gw: h.event,
        points: h.points,
        overallRank: h.overall_rank,
        bank: h.bank / 10,
        transfers: transfers
          .filter((t) => t.event === h.event)
          .map((t) => ({
            outId: t.element_out,
            inId: t.element_in,
            inCost: t.element_in_cost / 10,
            out: name(t.element_out),
            in: name(t.element_in),
          })),
        hit: h.event_transfers_cost,
        captainId,
        captain: captainId == null ? null : name(captainId),
        chip: isChip(chip) ? chip : null,
      };
    });

  return {
    gw,
    deadline: kg.gameweeks.get(gw)?.deadline ?? "",
    gws: [0, 1, 2, 3, 4].map((i) => gw + i).filter((g) => kg.gameweeks.has(g)),
    bank: bank / 10,
    freeTransfers: ft,
    squadValue: squad.reduce((sum, s) => sum + sellOf(s), 0) / 10,
    chipsLeft: left.filter((c) => c !== pendingChip),
    pendingChip,
    squad: squad.map(toPlayer),
    past,
    pendingApplied,
  };
}
