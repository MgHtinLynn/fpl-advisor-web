// Episodic memory (ARCHITECTURE §3.5 step 3): one case per finished gameweek (its situation, what the manager did and
// how it went) and the cases nearest to this week's situation. Pure, built from the past[] the browser posts. The
// overall rank only gives a direction: no rank number leaves this file.
import type { ChipName, SuggestResponse } from "../contracts";
import type { AdvisorState } from "./candidates";
import { CHIP_NAMES, chipsLeft } from "./chips";
import type { PastIn } from "./profile";
import { freeTransfers } from "./state";

export type Trend = "rising" | "falling" | "flat";
export type Situation = { ft: number; bank: number; chips: number; trend: Trend | null };
export type Episode = Situation & {
  gw: number;
  transfers: number;
  hit: number;
  chip: ChipName | null;
  /** Points net of the hit, and that against the manager's own average. */
  net: number;
  vsAvg: number;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** A lower rank number is better, so the rank is rising when the number fell by more than 1%. */
function trendOf(before?: PastIn, after?: PastIn): Trend | null {
  if (!before?.overallRank || !after?.overallRank) return null;
  const change = (before.overallRank - after.overallRank) / before.overallRank;
  return change > 0.01 ? "rising" : change < -0.01 ? "falling" : "flat";
}

/**
 * One case per finished gameweek after the manager's first (GW1 transfers are unlimited, a first week has no "before").
 * ponytail: FPL's history `points` is taken as before the hit, so net = points − hit; the result is that gameweek only
 * (past squads aren't kept, so no 3-week result or double/blank features).
 */
export function episodes(past: PastIn[]): Episode[] {
  const weeks = [...past].sort((a, b) => a.gw - b.gw);
  const history = {
    current: weeks.map((p) => ({ event: p.gw, event_transfers: p.transfers.length })),
    chips: weeks.flatMap((p) => (p.chip ? [{ name: p.chip, event: p.gw }] : [])),
  };
  const net = (p: PastIn) => p.points - p.hit;
  const avg = weeks.length ? weeks.reduce((t, p) => t + net(p), 0) / weeks.length : 0;
  return weeks.flatMap((p, i) =>
    i === 0 || p.gw < 2
      ? []
      : [
          {
            gw: p.gw,
            ft: freeTransfers(history, p.gw),
            // A Free Hit squad reverts with its bank (as lib/advisor/state squadPicksOf does for the live state).
            bank: (weeks[i - 1].chip === "freehit" && weeks[i - 2] ? weeks[i - 2] : weeks[i - 1]).bank,
            chips: chipsLeft(history.chips.filter((c) => c.event < p.gw), p.gw).length,
            trend: trendOf(weeks[i - 2], weeks[i - 1]),
            transfers: p.transfers.length,
            hit: p.hit,
            chip: p.chip,
            net: net(p),
            vsAvg: Math.round(net(p) - avg),
          },
        ],
  );
}

/** This week's situation: the state's free transfers, bank and chips, and the trend over the last two finished weeks. */
export function situationNow(past: PastIn[], state: Pick<AdvisorState, "freeTransfers" | "bank" | "chipsLeft">): Situation {
  const weeks = [...past].sort((a, b) => a.gw - b.gw);
  return { ft: state.freeTransfers, bank: state.bank, chips: state.chipsLeft.length, trend: trendOf(weeks.at(-2), weeks.at(-1)) };
}

/** ponytail: hand-set weights (a free transfer counts most, then the trend, then £1m in the bank, then a chip); tune
 *  them from the replay if the cases look unrelated. */
export const distance = (a: Situation, b: Situation) =>
  2 * Math.abs(a.ft - b.ft) +
  Math.min(2, Math.abs(a.bank - b.bank)) +
  0.5 * Math.abs(a.chips - b.chips) +
  (a.trend === b.trend ? 0 : a.trend && b.trend ? 1 : 0.5);

export function summary(e: Episode) {
  const did = e.chip
    ? `${CHIP_NAMES[e.chip]} with ${plural(e.transfers, "transfer")}`
    : e.transfers
      ? `${plural(e.transfers, "transfer")}${e.hit ? `, −${e.hit} hit` : ""}`
      : "no transfer";
  const before = `${plural(e.ft, "free transfer")}, £${e.bank.toFixed(1)}m in the bank${e.trend ? `, rank ${e.trend}` : ""}`;
  return `GW${e.gw}: ${before} → ${did} → ${e.net} points (${signed(e.vsAvg)} vs your average).`;
}

/** The k past gameweeks most like this one, nearest first (the more recent on a tie). */
export function similarCases(
  past: PastIn[],
  state: Pick<AdvisorState, "freeTransfers" | "bank" | "chipsLeft">,
  k = 3,
): SuggestResponse["cases"] {
  const now = situationNow(past, state);
  return episodes(past)
    .map((e) => ({ e, d: distance(now, e) }))
    .sort((a, b) => a.d - b.d || b.e.gw - a.e.gw)
    .slice(0, k)
    .map(({ e }) => ({ gw: e.gw, summary: summary(e), factIds: [`ep:${e.gw}`] }));
}
