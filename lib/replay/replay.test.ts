import { describe, expect, it } from "vitest";
import type { AdvisorState } from "../advisor/candidates";
import type { ManagerPayloads } from "../advisor/state";
import { buildKg, type KgPlayer } from "../kg";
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
  type Stat,
  type Tables,
} from "./replay";

const player = (id: number, team_id: number, position: number, now_cost: number, cost_change_start = 0): KgPlayer => ({
  id, team_id, position, now_cost, cost_change_start,
  web_name: `P${id}`, first_name: "P", second_name: `${id}`, status: "a", news: "", chance_next: null, ep_next: 9,
  minutes: 999, selected_pct: 1, form: 9, total_points: 99, penalties_order: null, corners_order: null,
  direct_freekicks_order: null,
});
const stat = (player_id: number, gw: number, points: number, minutes = 90): Stat => ({
  player_id, gw, points, minutes, starts: minutes ? 1 : 0, defensive_contribution: 2, xgc: 0.5,
});

// GW3 is next. Deadlines a week apart, except GW1, which is more than 30 days before GW3's.
const tables: Tables = {
  teams: [{ id: 1, short_name: "AAA" }, { id: 2, short_name: "BBB" }],
  players: [player(1, 1, 3, 62, 2), player(2, 1, 3, 50), player(3, 2, 3, 55), player(4, 2, 4, 70)],
  fixtures: [],
  gameweeks: [
    { id: 1, deadline: "2026-08-15T10:00:00Z" },
    { id: 2, deadline: "2026-10-10T10:00:00Z" },
    { id: 3, deadline: "2026-10-17T10:00:00Z" },
    { id: 4, deadline: "2026-10-24T10:00:00Z" },
  ],
  newsFacts: [
    { id: 1, player_id: 1, source_text: "Knock", kind: "injury", expected_return: null, method: "rule", collected_at: "2026-10-16T08:00:00Z" },
    { id: 2, player_id: 2, source_text: "Later", kind: "injury", expected_return: null, method: "rule", collected_at: "2026-10-20T08:00:00Z" },
  ],
  stats: [stat(1, 1, 10), stat(1, 2, 4, 30), stat(1, 3, 7), stat(2, 2, 2, 0), stat(2, 3, 1), stat(3, 3, 12), stat(1, 4, 3), stat(3, 4, 0)],
};
const snapshot = [
  { player_id: 1, price: 60, status: "d", news: "Knock", chance_next: 75, ep_next: 3.5, selected_pct: 20 },
  { player_id: 2, price: 50, status: "a", news: "", chance_next: null, ep_next: 2, selected_pct: 5 },
  { player_id: 3, price: 54, status: "a", news: "", chance_next: null, ep_next: 6, selected_pct: 9 },
];

describe("kgRowsAsOf", () => {
  const rows = kgRowsAsOf(tables, snapshot, 3, "2026-10-17");
  const p1 = rows.players.find((p) => p.id === 1)!;

  it("takes the dated fields from the snapshot and drops players without one", () => {
    expect(rows.players.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(p1).toMatchObject({ now_cost: 60, status: "d", news: "Knock", chance_next: 75, ep_next: 3.5, selected_pct: 20 });
    // Started the season at 62 − 2 = 60, so no change yet on that day.
    expect(p1.cost_change_start).toBe(0);
    expect(rows.players.find((p) => p.id === 3)!.cost_change_start).toBe(-1);
  });

  it("sums minutes and points before the gameweek, and form over the last 30 days only", () => {
    expect(p1).toMatchObject({ minutes: 120, total_points: 14, form: 4 }); // GW1 is too old for form
    expect(rows.players.find((p) => p.id === 3)).toMatchObject({ minutes: 0, total_points: 0, form: 0 });
  });

  it("marks the gameweeks and rebuilds the recent appearances", () => {
    expect(rows.gameweeks.map((g) => [g.is_next, g.finished])).toEqual([[false, true], [false, true], [true, false], [false, false]]);
    expect(rows.recentApps).toEqual([
      { player_id: 1, n_gws: 2, apps: 2, full_apps: 1, minutes: 120, points: 14, starts: 2, def_contrib: 4, xgc: 1 },
      { player_id: 2, n_gws: 1, apps: 0, full_apps: 0, minutes: 0, points: 2, starts: 0, def_contrib: 2, xgc: 0.5 },
    ]);
  });

  it("keeps only the news facts collected by that day, or none for the --no-news run", () => {
    expect(rows.newsFacts.map((n) => n.id)).toEqual([1]);
    expect(kgRowsAsOf(tables, snapshot, 3, "2026-10-17", false).newsFacts).toEqual([]);
  });
});

const pick = (element: number, is_captain = false) => ({ element, position: 1, element_type: 3, is_captain, is_vice_captain: false });
const picks = (event: number, captain: number) => ({ active_chip: null, entry_history: { event, bank: 5 }, picks: [pick(captain, true), pick(9)] });
const gwRow = (event: number, cost = 0) => ({ event, points: 50, overall_rank: 1, bank: 5, event_transfers: 1, event_transfers_cost: cost });
const payloads: ManagerPayloads = {
  history: { current: [1, 2, 3, 4, 5, 6, 7].map((e) => gwRow(e, e === 7 ? 4 : 0)), chips: [{ name: "wildcard", event: 5 }, { name: "3xc", event: 7 }] },
  transfers: [
    { element_in: 2, element_in_cost: 50, element_out: 1, event: 6, time: "2026-10-01T00:00:00Z" },
    { element_in: 3, element_in_cost: 54, element_out: 2, event: 7, time: "2026-10-08T00:00:00Z" },
    { element_in: 4, element_in_cost: 70, element_out: 9, event: 7, time: "2026-10-08T01:00:00Z" },
  ],
  picks: new Map([1, 2, 3, 4, 5, 6, 7].map((e) => [e, picks(e, e === 7 ? 3 : 1)])),
};

describe("managerAsOf and realDecision", () => {
  it("cuts the record at the deadline and keeps the last 5 picks", () => {
    const m = managerAsOf(payloads, 7);
    expect(m.history.current.map((h) => h.event)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(m.history.chips).toEqual([{ name: "wildcard", event: 5 }]);
    expect(m.transfers.map((t) => t.event)).toEqual([6]);
    expect([...m.picks.keys()]).toEqual([2, 3, 4, 5, 6]);
  });

  it("reads that gameweek's real transfers, hit, captain and chip", () => {
    expect(realDecision(payloads, 7)).toEqual({
      moves: [{ outId: 2, inId: 3 }, { outId: 9, inId: 4 }],
      hit: 4,
      captainId: 3,
      chip: "3xc",
    });
    expect(realDecision(payloads, 8)).toEqual({ moves: [], hit: 0, captainId: null, chip: null });
  });
});

describe("legalSwaps and bestSwap", () => {
  const kg = buildKg({ ...kgRowsAsOf(tables, snapshot, 3, "2026-10-17"), players: [...tables.players, player(5, 1, 3, 40), player(6, 1, 3, 40)] });
  const sq = (id: number, teamId: number, pos: "MID" | "FWD", sell: number) => ({
    id, teamId, pos, sell, name: `P${id}`, club: "X", price: sell, purchase: sell, slot: id, epNext: 1, minutes: 900, chance: null, status: "fit" as const,
  });
  const state: AdvisorState = { gw: 3, bank: 0.3, freeTransfers: 1, chipsLeft: [], squad: [sq(2, 1, "MID", 5), sq(5, 1, "MID", 4), sq(4, 2, "FWD", 7)] };

  it("allows only same-position, affordable buys within 3 per club", () => {
    // Out 2 (£5.0m + £0.3m): 3 (£5.5m) is too dear, 1 (£6.2m) too; 6 (£4.0m, same club as the sale) is fine.
    // Out 5 (£4.0m + £0.3m): only 6. Out 4 is a forward: no other forward.
    expect(legalSwaps(kg, state)).toEqual([{ outId: 2, inId: 6 }, { outId: 5, inId: 6 }]);
    // A third club-1 player in the squad blocks a club-1 buy for a club-2 sale.
    const full = { ...state, bank: 5, squad: [sq(2, 1, "MID", 5), sq(5, 1, "MID", 4), sq(6, 1, "MID", 4), sq(3, 2, "MID", 5)] };
    expect(legalSwaps(kg, full).filter((s) => s.outId === 3)).toEqual([]);
  });

  it("picks the best swap by value, or none when nothing beats the hit", () => {
    const swaps = [{ outId: 2, inId: 6 }, { outId: 5, inId: 6 }];
    const value = (id: number) => ({ 2: 1, 5: 3, 6: 4 })[id] ?? 0;
    expect(bestSwap(swaps, value, 0)).toEqual({ outId: 2, inId: 6 });
    expect(bestSwap(swaps, value, 4)).toBeNull();
  });
});

describe("score, tally and versus", () => {
  const pts = pointsOf(tables.stats);

  it("scores bought minus sold over 1 and 3 gameweeks, minus the hit", () => {
    expect(score(pts, 4, 3, [{ outId: 1, inId: 3 }], 4)).toMatchObject({ after1: { value: 1 }, after3: { value: null, left: 1 } });
    expect(score(pts, 5, 3, [{ outId: 1, inId: 3 }], 0).after1).toEqual({ value: 5 });
  });

  it("scores no move as 0 once the span has finished", () => {
    expect(score(pts, 4, 3, [], 0)).toMatchObject({ after1: { value: 0 }, after3: { value: null } });
  });

  it("counts wins, ties and losses over the known outcomes", () => {
    expect(tally([3, 0, -2, null, undefined, 1])).toEqual({ n: 4, mean: 0.5, win: 2, tie: 1, loss: 1 });
    expect(tally([])).toEqual({ n: 0, mean: null, win: 0, tie: 0, loss: 0 });
    expect(versus([3, 0, null, 1], [1, 0, 2, null])).toEqual({ n: 2, mean: 1, win: 1, tie: 1, loss: 0 });
  });
});

describe("missing values", () => {
  const blank: Stat = { player_id: 7, gw: 2, points: null, minutes: null, starts: null, defensive_contribution: null, xgc: null };
  const holes: Tables = {
    ...tables,
    players: [{ ...player(7, 1, 3, 50), now_cost: null, cost_change_start: null }, { ...player(8, 1, 3, 50), team_id: null }, { ...player(9, 1, 3, 50), position: null }],
    gameweeks: [{ id: 2, deadline: null }, { id: 3, deadline: null }],
    newsFacts: [{ ...tables.newsFacts[0], collected_at: null }],
    stats: [blank],
  };

  it("count as 0, and a snapshot without a price keeps the starting price", () => {
    const rows = kgRowsAsOf(holes, [{ ...snapshot[0], player_id: 7, price: null }], 3, "2026-10-17");
    expect(rows.players).toHaveLength(1);
    expect(rows.players[0]).toMatchObject({ now_cost: null, cost_change_start: 0, minutes: 0, total_points: 0, form: 0 });
    expect(rows.recentApps).toEqual([{ player_id: 7, n_gws: 1, apps: 0, full_apps: 0, minutes: 0, points: 0, starts: 0, def_contrib: 0, xgc: 0 }]);
    expect(rows.newsFacts).toHaveLength(1); // an undated fact is kept: the KG only uses one that matches the snapshot's news
    expect(pointsOf([blank]).get(2)?.get(7)).toBe(0);
  });

  it("are never bought, and unknown points score 0", () => {
    const kg = buildKg({ ...holes, gameweeks: [], newsFacts: [] });
    const out = { id: 1, teamId: 5, pos: "MID" as const, sell: 9, name: "P1", club: "X", price: 9, purchase: 9, slot: 1, epNext: 1, minutes: 900, chance: null, status: "fit" as const };
    expect(legalSwaps(kg, { gw: 3, bank: 0, freeTransfers: 1, chipsLeft: [], squad: [out] })).toEqual([]);
    expect(score(pointsOf(tables.stats), 4, 3, [], 4).after1).toEqual({ value: -4 }); // a hit with no listed move still counts
    expect(realDecision({ ...payloads, picks: new Map() }, 7).captainId).toBeNull();
  });
});

describe("percentile", () => {
  it("is the share below plus half the share equal, or null without a value or a field", () => {
    expect(percentile([-2, 0, 0, 5], 0)).toBe(50);
    expect(percentile([-2, 0, 0, 5], 9)).toBe(100);
    expect(percentile([-2, 0, 0, 5], -3)).toBe(0);
    expect(percentile([1, 2, 3], null)).toBeNull();
    expect(percentile([], 1)).toBeNull();
  });
});

describe("probeMessages", () => {
  const system =
    'Pick. - chip: 1 id. "chip:3xc:play" triples the captain, so pick it only with the first captain candidate.\nEach list is in rule order, best first. "gain" and "points" are estimated FPL points; "confidence" is 0 to 1 and computed by code.\nFor each pick give "why".';
  const ids = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, confidence: 0.5, gain: "1 (x)", points: "2 (y)" }));
  const user = JSON.stringify({ candidates: { transfers: ids(11, "t:"), captains: ids(5, "c:"), chips: ids(1, "chip:") }, facts: ids(20, "f:") });
  const order = (m: { user: string }, k: "transfers" | "captains") => JSON.parse(m.user).candidates[k].map((c: { id: string }) => c.id);

  it("changes nothing without a probe", () => {
    expect(probeMessages(system, user, {})).toEqual({ system, user });
  });

  it("shuffles the lists by seed, keeps every option, says so and names the Triple Captain's captain", () => {
    const a = probeMessages(system, user, { shuffleSeed: 7 });
    expect(order(a, "transfers")).not.toEqual(order({ user }, "transfers"));
    expect([...order(a, "transfers")].sort()).toEqual([...order({ user }, "transfers")].sort());
    expect(probeMessages(system, user, { shuffleSeed: 7 })).toEqual(a);
    expect(order(probeMessages(system, user, { shuffleSeed: 8 }), "transfers")).not.toEqual(order(a, "transfers"));
    expect(a.system).toContain("no particular order");
    expect(a.system).not.toContain("rule order");
    expect(a.system).toContain('pick it only with captain "c:0"');
    expect(JSON.parse(a.user).candidates.transfers[0].gain).toBe("1 (x)");
  });

  it("withholds gain, points and confidence, and the sentence about them", () => {
    const m = probeMessages(system, user, { hideScores: true });
    const c = JSON.parse(m.user).candidates;
    expect([...c.transfers, ...c.captains, ...c.chips].every((x) => !("gain" in x) && !("points" in x) && !("confidence" in x))).toBe(true);
    expect(order(m, "transfers")).toEqual(order({ user }, "transfers"));
    expect(m.system).not.toContain("estimated FPL points");
    expect(m.system).toContain("rule order");
  });

  it("throws when the prompt no longer has the sentence a probe replaces", () => {
    expect(() => probeMessages("reworded", user, { shuffleSeed: 1 })).toThrow(/no longer contains/);
  });
});
