import { describe, expect, it } from "vitest";
import type { SuggestResponse } from "../contracts";
import type { Row } from "../database.types";
import { buildKg } from "../kg";
import { captains, context, est, evaluateTransfer, halfEnd, POS, shrunkEp, transfers, type AdvisorPlayer, type AdvisorState } from "./candidates";
import { confidence, confidenceLabel, scoreMargin } from "./confidence";
import { suggest } from "./suggest";
import { runTool } from "./tools";

// A hand-built league: 6 clubs, every club plays once a gameweek at difficulty 3 (AAA v BBB, CCC v DDD, EEE v FFF).
const SHORT = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"];
const teams: Row<"teams">[] = SHORT.map((short_name, i) => ({
  id: i + 1,
  name: short_name,
  short_name,
  strength_attack_home: null,
  strength_attack_away: null,
  strength_defence_home: null,
  strength_defence_away: null,
}));
const gameweeks: Row<"gameweeks">[] = Array.from({ length: 38 }, (_, i) => ({
  id: i + 1,
  deadline: null,
  is_current: null,
  is_next: null,
  finished: null,
  data_checked: null,
}));
const fx = (id: number, gw: number, home_id: number, away_id: number): Row<"fixtures"> => ({
  id,
  gw,
  home_id,
  away_id,
  home_difficulty: 3,
  away_difficulty: 3,
  kickoff: null,
  home_score: null,
  away_score: null,
  finished: false,
});
const ROUND = gameweeks.flatMap(({ id: gw }) =>
  [
    [1, 2],
    [3, 4],
    [5, 6],
  ].map(([h, a], k) => fx(gw * 10 + k, gw, h, a)),
);

const row = (id: number, position: number, team_id: number, now_cost: number, ep_next: number, extra: Partial<Row<"players">> = {}): Row<"players"> => ({
  id,
  web_name: `P${id}`,
  team_id,
  position,
  first_name: null,
  second_name: null,
  now_cost,
  status: "a",
  news: "",
  news_added: null,
  chance_next: null,
  ep_next,
  selected_pct: null,
  transfers_in_event: null,
  transfers_out_event: null,
  cost_change_start: null,
  minutes: null,
  form: null,
  total_points: null,
  penalties_order: null,
  corners_order: null,
  direct_freekicks_order: null,
  ...extra,
});

const HAMSTRING = "Hamstring injury - 50% chance of playing";
// [id, position, club, cost, ep_next, slot]. Clubs 1, 2 and 3 are full (3 players each). 1-4-4-2.
// FPL's ep_next already includes chance of playing: P9 (50%, form 5) has 2.5.
const SQUAD_SPEC = [
  [1, 1, 1, 50, 4, 1],
  [2, 1, 2, 40, 2, 12],
  [3, 2, 1, 55, 4, 2],
  [4, 2, 1, 50, 3.5, 3],
  [5, 2, 3, 45, 3, 4],
  [6, 2, 4, 45, 3, 5],
  [7, 2, 5, 40, 2, 13],
  [8, 3, 2, 80, 6, 6],
  [9, 3, 3, 75, 2.5, 7],
  [10, 3, 4, 65, 5, 8],
  [11, 3, 5, 60, 4.5, 9],
  [12, 3, 6, 50, 3, 14],
  [13, 4, 2, 90, 7, 10],
  [14, 4, 6, 70, 5, 11],
  [15, 4, 3, 55, 2, 15],
] as const;
const squadRows = SQUAD_SPEC.map(([id, pos, club, cost, ep]) =>
  row(id, pos, club, cost, ep, id === 9 ? { status: "d", chance_next: 50, news: HAMSTRING } : {}),
);
const SQUAD: AdvisorPlayer[] = SQUAD_SPEC.map(([id, pos, club, cost, ep, slot]) => ({
  id,
  name: `P${id}`,
  club: SHORT[club - 1],
  teamId: club,
  pos: POS[pos],
  price: cost / 10,
  sell: id === 9 ? 7.2 : cost / 10, // P9 bought at £7.0m, now £7.5m → sells for £7.2m
  purchase: id === 9 ? 7 : cost / 10,
  slot,
  epNext: ep,
  minutes: null,
  chance: id === 9 ? 50 : null,
  status: id === 9 ? "50" : "fit",
}));
const FREE = [
  row(101, 3, 1, 72, 7), // club 1 is full
  row(102, 3, 4, 72, 6.5), // exactly P9's selling price
  row(103, 3, 5, 73, 9), // fits P9's £7.5m price but not his £7.2m selling price
  row(104, 3, 6, 60, 8, { status: "i", chance_next: 0 }),
  row(105, 3, 6, 60, 4.1, { status: "d", chance_next: 75 }), // form 5.5 × 75%
  row(106, 3, 6, 55, 6, { status: "d", chance_next: 50 }),
  row(107, 4, 4, 140, 10), // nobody can afford him
  row(108, 2, 5, 45, 5),
  row(109, 1, 6, 45, 4.5),
  row(110, 4, 5, 60, 6),
];
const NEWS: Row<"news_facts"> = {
  id: 3,
  player_id: 9,
  collected_at: "2026-10-16T09:00:00+00:00",
  source_text: HAMSTRING,
  kind: "hamstring",
  expected_return: null,
  method: "rule",
  confidence: 0.95,
};

const run = (over: Partial<AdvisorState> = {}, fixtures = ROUND, players = [...squadRows, ...FREE]) =>
  suggest(
    buildKg({ teams, players, fixtures, gameweeks, newsFacts: [NEWS] }),
    { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: ["wildcard", "freehit", "bboost", "3xc"], squad: SQUAD, ...over },
    "2026-10-16T00:00:00.000Z",
  );
// GW7 extra fixtures: BBB v EEE gives clubs 2 and 5 a double; DDD v EEE gives clubs 4 and 5 one.
const BENCH_DOUBLE = [...ROUND, fx(998, 7, 2, 5)];
const DDD_DOUBLE = [...ROUND, fx(999, 7, 4, 5)];

const allCards = (r: SuggestResponse) => [...r.cards.transfers, ...r.cards.captains, ...r.cards.chips];

describe("transfers", () => {
  const res = run();
  const rows = new Map([...squadRows, ...FREE].map((r) => [r.id, r]));
  const squad = new Map(SQUAD.map((p) => [p.id, p]));
  const moves = res.cards.transfers.flatMap((c) => (c.type === "transfer" ? [c.move!] : []));

  it("are legal: same position, affordable at the selling price, at most 3 per club", () => {
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      const out = squad.get(m.outId!)!;
      const buy = rows.get(m.inId!)!;
      expect(squad.has(buy.id)).toBe(false);
      expect(POS[buy.position!]).toBe(out.pos);
      expect(buy.now_cost!).toBeLessThanOrEqual(Math.round(out.sell * 10)); // bank is 0
      expect(SQUAD.filter((p) => p.id !== out.id && p.teamId === buy.team_id).length + 1).toBeLessThanOrEqual(3);
      expect(buy.status === "a" || buy.chance_next! >= 75).toBe(true);
    }
    const ids = res.cards.transfers.map((c) => c.id);
    expect(ids).toContain("t:9>102");
    expect(ids).not.toContain("t:9>103");
    for (const never of [101, 104, 106, 107]) expect(moves.some((m) => m.inId === never)).toBe(false);
  });

  it("builds the card the dashboard renders", () => {
    expect(res.cards.transfers.find((c) => c.id === "t:9>102")).toMatchObject({
      type: "transfer",
      kind: "Transfer",
      sell: { name: "P9", meta: "CCC · Midfielder · sell for £7.2m" },
      buy: { name: "P102", meta: "DDD · Midfielder · £7.2m" },
      gain: "+7.0", // 6.5 × 3 − (2.5 + 5 × 2): FPL's 50% in P9's ep_next is for next gameweek only
      gainLabel: "estimated points over next 3 GWs",
      bankAfter: 0,
      ftAfter: 1, // next gameweek's, like the roll card
      hit: 0,
      score: 7,
      // Tenths, what lib/advisor/state's pending overlay moves the bank by: P9's selling price, not his £7.5m.
      move: { label: "P9 → P102", out: "P9", in: "P102", outId: 9, inId: 102, gw: 7, inCost: 72, outSell: 72 },
    });
  });

  it("explains the selling price, with or without a rise since the purchase", () => {
    const price = (id: string) => res.cards.transfers.find((c) => c.id === id)?.evidence.find((e) => e.src === "Price");
    expect(price("t:9>102")).toMatchObject({ text: "P9: bought at £7.0m, now £7.5m, so you get £7.2m.", factId: "rule:sell-on" });
    expect(price("t:14>110")?.text).toBe("P14 sells for £7.0m.");
  });

  it("lets a same-club swap keep a full club at 3 and refuses a buy into it from another club", () => {
    // P111: a £5.0m defender (ep 9) from club 1, which already has P1, P3 and P4.
    const ts = run({ bank: 1 }, ROUND, [...squadRows, ...FREE, row(111, 2, 1, 50, 9)]).cards.transfers;
    const card = (id: string) => ts.find((c) => c.id === id);
    expect(card("t:3>111")?.gain).toBe("+15.0"); // 27 − 12
    expect(card("t:4>111")?.gain).toBe("+16.5"); // 27 − 10.5
    for (const id of ["t:3>111", "t:4>111"]) {
      expect(card(id)?.evidence.find((e) => e.src === "Club limit")?.text).toBe("AAA reaches the limit of 3 players after this move.");
    }
    // Each would gain +18.0 and lead the list without the limit.
    for (const id of ["t:5>111", "t:6>111", "t:7>111"]) expect(card(id)).toBeUndefined();
    expect(card("t:14>110")?.evidence.some((e) => e.src === "Club limit")).toBe(true); // EEE: P7, P11, P110
  });

  it("affords an exact fit and adds the bank in tenths, so float noise never reaches bankAfter", () => {
    // P103 costs £7.3m: exactly £0.1m + P9's £7.2m.
    expect(run({ bank: 0.1 }).cards.transfers.find((c) => c.id === "t:9>103")).toMatchObject({ bankAfter: 0, gain: "+14.5" });
    expect(run({ bank: 8.3 - 8.2 }).cards.transfers.find((c) => c.id === "t:9>103")?.bankAfter).toBe(0); // 0.10000000000000142
    const noisy = run({ bank: 8.2 - 7.9 }).cards.transfers; // 0.29999999999999893
    expect(noisy.find((c) => c.id === "t:9>103")?.bankAfter).toBe(0.2);
    expect(noisy.find((c) => c.id === "t:9>102")?.bankAfter).toBe(0.3);
  });

  it("keeps the best 3 buys per sale and 15 transfers in all", () => {
    expect(run({ bank: 2 }).cards.transfers.filter((c) => c.type === "transfer")).toHaveLength(15);
    // P8 as the only sale: 103 (+9), 101 (+3, club 1 has room now), 102 (+1.5), then 105 (−3.0) and the rest.
    const kg = buildKg({ teams, players: [...squadRows, ...FREE], fixtures: ROUND, gameweeks, newsFacts: [] });
    const p8 = SQUAD.filter((p) => p.id === 8);
    expect(transfers(context(kg, { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: [], squad: p8 })).map((c) => c.buy.id)).toEqual([103, 101, 102]);
  });

  it("counts the free transfers a move uses and the ones carried into next gameweek", () => {
    expect(res.cards.transfers.find((c) => c.id === "t:9>102")?.evidence.find((e) => e.src === "FPL rules")?.text).toBe("Uses your free transfer.");
    const two = run({ freeTransfers: 2 }).cards.transfers;
    const t = two.find((c) => c.id === "t:9>102")!;
    expect(t.ftAfter).toBe(2);
    expect(t.evidence.find((e) => e.src === "FPL rules")?.text).toBe("Uses 1 of your 2 free transfers.");
    expect(two.find((c) => c.id === "roll")).toMatchObject({ ftAfter: 3, roll: { meta: "Make no change and carry 3 free transfers into Gameweek 8." } });
    const five = run({ freeTransfers: 5 }).cards.transfers;
    expect(five.find((c) => c.id === "t:9>102")?.ftAfter).toBe(5);
    expect(five.find((c) => c.id === "roll")).toMatchObject({
      roll: { meta: "Make no change. You already hold the maximum of 5 free transfers, so one is lost." },
    });
  });

  it("ranks whatever there is when fewer than 3 different players can be sold", () => {
    // Keepers only, bank 0: P1 → P109 is the one affordable move (P2's £4.0m is short of £4.5m).
    const ts = run({ squad: SQUAD.filter((p) => p.pos === "GK") }).cards.transfers;
    expect(ts.map((c) => [c.id, c.rank])).toEqual([
      ["t:1>109", 1],
      ["roll", 2],
    ]);
  });

  it("charges a 4-point hit when there is no free transfer", () => {
    const hit = run({ freeTransfers: 0 });
    for (const c of hit.cards.transfers) if (c.type === "transfer") expect(c).toMatchObject({ hit: 4, ftAfter: 1 });
    const t = hit.cards.transfers.find((c) => c.id === "t:9>102")!;
    expect(t).toMatchObject({ gain: "+3.0", score: 3 });
    expect(t.evidence.find((e) => e.src === "FPL rules")?.text).toMatch(/costs 4 points/);
  });

  it("always offers to save the transfer, banking at most 5", () => {
    expect(res.cards.transfers.find((c) => c.id === "roll")).toMatchObject({
      type: "roll",
      gain: "+0.0",
      gainLabel: "this gameweek, keeps options open",
      ftAfter: 2,
      hit: 0,
      bankAfter: 0,
      score: 0,
    });
    expect(res.cards.transfers.find((c) => c.id === "roll")?.move).toBeUndefined();
    expect(run({ freeTransfers: 5 }).cards.transfers.find((c) => c.id === "roll")?.ftAfter).toBe(5);
  });

  it("counts chance of playing once (FPL's ep_next already includes it); out is 0", () => {
    const fx3 = [[{ opp: "AAA", home: true, fdr: 3 as const }]];
    expect(est(3.8, 0.75, fx3, 0, 1)).toBeCloseTo(3.8);
    expect(est(3.8, 0, fx3, 0, 1)).toBe(0);
  });

  it("values a doubtful player under 50% (badge 'out') at his chance, not 0", () => {
    // P14 flagged 'd' at 25%: FPL's ep_next 1.25 is form 5 × 25%, for next gameweek only.
    const squad = SQUAD.map((p) => (p.id === 14 ? { ...p, status: "out" as const, chance: 25, epNext: 1.25 } : p));
    const kg = buildKg({ teams, players: [...squadRows, ...FREE], fixtures: ROUND, gameweeks, newsFacts: [] });
    const sales = transfers(context(kg, { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: [], squad })).filter((c) => c.out.id === 14);
    expect(sales.map((c) => c.buy.id)).toEqual([110]);
    expect(sales[0].estOut).toBeCloseTo(11.25); // 1.25 + 5 + 5
    const card = run({ squad }).cards.transfers.find((c) => c.id === "t:14>110")!;
    expect(card.gain).toBe("+6.8"); // 6 × 3 − 11.25
    expect(card.evidence.find((e) => e.src === "Availability")?.text).toBe("P14: 25% chance of playing.");
  });

  it("keeps the free transfers in a Wildcard or Free Hit week: the move is free and next week has the same count", () => {
    const wc = run({ pendingChip: "wildcard", chipsLeft: ["freehit", "bboost", "3xc"] }).cards.transfers.find((c) => c.id === "t:9>102")!;
    expect(wc).toMatchObject({ hit: 0, ftAfter: 1 });
    expect(wc.evidence.find((e) => e.src === "FPL rules")?.text).toBe("Free in your Wildcard week, so you keep your 1 free transfer.");
    const fh = run({ pendingChip: "freehit", chipsLeft: ["wildcard", "bboost", "3xc"], freeTransfers: 2 }).cards.transfers;
    for (const c of fh) expect(c.ftAfter).toBe(2);
    expect(fh.find((c) => c.id === "t:9>102")?.evidence.find((e) => e.src === "FPL rules")?.text).toBe(
      "Free in your Free Hit week, so you keep your 2 free transfers.",
    );
    // 5 banked stay 5, and saving loses none.
    const five = run({ pendingChip: "wildcard", chipsLeft: ["freehit", "bboost", "3xc"], freeTransfers: 5 }).cards.transfers;
    for (const c of five) expect(c.ftAfter).toBe(5);
    expect(five.find((c) => c.id === "roll")).toMatchObject({ roll: { meta: "Make no change and carry 5 free transfers into Gameweek 8." } });
  });

  it("scores a bench sale against the weakest starter in his position, since bench points don't count", () => {
    // Bench GK P2 (2 × 3) and starting GK P1 (4 × 3) → P109 (4.5 × 3): either way P109 only replaces P1's points.
    const keepers = SQUAD.filter((p) => p.pos === "GK"); // only GK sales, so the top-15 cut keeps both
    const state: AdvisorState = { gw: 7, bank: 1, freeTransfers: 1, chipsLeft: [], squad: keepers };
    const kg = buildKg({ teams, players: [...squadRows, ...FREE], fixtures: ROUND, gameweeks, newsFacts: [] });
    const gain = (out: number) => transfers(context(kg, state)).find((c) => c.out.id === out && c.buy.id === 109)?.gain;
    expect(gain(2)).toBeCloseTo(1.5);
    expect(gain(1)).toBeCloseTo(1.5);
    const card = run({ bank: 1, squad: keepers }).cards.transfers.find((c) => c.id === "t:2>109")!;
    expect(card.evidence[0].text).toContain("P2 is on your bench, so P109 would start instead of P1 (12.0)");
  });

  it("sells 3 different players in the top 3 when one sale dominates; the rest keep score order", () => {
    // P9 out and £2.0m in the bank: selling him takes the three best scores.
    const squad = SQUAD.map((p) => (p.id === 9 ? { ...p, status: "out" as const, chance: 0 } : p));
    const ts = run({ squad, bank: 2 }).cards.transfers;
    expect([...ts].sort((a, b) => b.score! - a.score!).slice(0, 3).map((c) => c.move?.outId)).toEqual([9, 9, 9]);
    expect(ts[0].move?.outId).toBe(9);
    expect(new Set(ts.slice(0, 3).map((c) => c.move?.outId ?? c.id)).size).toBe(3);
    const rest = ts.slice(3).map((c) => c.score!);
    expect(rest).toEqual([...rest].sort((a, b) => b - a));
    expect(ts.map((c) => c.rank)).toEqual(ts.map((_, i) => i + 1));
  });
});

describe("context", () => {
  const at = (gw: number, fixtures = ROUND) =>
    context(buildKg({ teams, players: [], fixtures, gameweeks, newsFacts: [] }), { gw, bank: 0, freeTransfers: 1, chipsLeft: [], squad: [] });

  it("looks to the end of the half plus 3 gameweeks, at least 5, and stops after GW38", () => {
    expect([7, 19, 36].map((gw) => at(gw).slots.get(1)!.length)).toEqual([16, 5, 3]);
    expect([halfEnd(19), halfEnd(20)]).toEqual([19, 38]);
  });

  it("reads a missing difficulty as 3 and clamps it to 1–5; with no finished gameweek the factor is absolute", () => {
    // GW7: AAA's difficulty missing, BBB's 2; CCC's out of range.
    const edited = ROUND.map((f) => (f.id === 70 ? { ...f, home_difficulty: null, away_difficulty: 2 } : f.id === 71 ? { ...f, home_difficulty: 7 } : f));
    const { slots } = at(7, edited);
    expect(slots.get(1)![0][0]).toMatchObject({ fdr: 3, factor: 1 });
    expect(slots.get(2)![0][0]).toMatchObject({ fdr: 2, factor: 1.1 });
    expect(slots.get(3)![0][0]).toMatchObject({ fdr: 5, factor: 0.7 });
  });
});

describe("small samples", () => {
  it("shrinks ep_next down toward the prior by minutes, never up; unknown minutes leave it alone", () => {
    expect(shrunkEp(10, null, 2.5)).toBe(10);
    expect(shrunkEp(10, 180, 2.5)).toBeCloseTo(5.5); // (180 × 10 + 270 × 2.5) / 450
    expect(shrunkEp(0, 0, 3)).toBe(0); // a player who never plays stays at 0, not the position average
    expect(shrunkEp(1, 90, 3)).toBe(1);
  });

  it("takes each position's median ep_next among regulars (360+ minutes) as the prior, 2.0 when none", () => {
    const players = [
      row(201, 3, 1, 50, 4, { minutes: 400 }),
      row(202, 3, 2, 50, 8, { minutes: 360 }),
      row(203, 3, 3, 50, 6, { minutes: 540 }),
      row(204, 3, 4, 50, 10, { minutes: 180 }), // too few minutes
      row(205, 2, 1, 50, 3, { minutes: 400 }),
      row(206, 2, 2, 50, 5, { minutes: 450 }),
      row(207, 1, 1, 50, 6), // minutes unknown
      row(208, 2, 3, 50, 0, { minutes: 540, status: "i" }), // a regular who is out
    ];
    const kg = buildKg({ teams, players, fixtures: ROUND, gameweeks, newsFacts: [] });
    expect(context(kg, { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: [], squad: [] }).prior).toEqual({ GK: 2, DEF: 4, MID: 6, FWD: 2 });
  });

  it("explains a small-sample buy with its shrunk estimate", () => {
    const players = (minutes: number) => [...squadRows, ...FREE.map((r) => (r.id === 102 ? { ...r, minutes } : r))];
    const few = run({}, ROUND, players(180));
    const card = few.cards.transfers.find((c) => c.id === "t:9>102")!;
    // No MID regular in this league, so the prior is 2.0: (180 × 6.5 + 270 × 2) / 450 = 3.8.
    expect(card.evidence.find((e) => e.src === "Sample size")).toMatchObject({
      text: "P102 has played only 180 minutes, so FPL's 6.5 is treated as about 3.8 (position average 2.0).",
      factId: "pl:102",
    });
    expect(card.score).toBeCloseTo(3.8 * 3 - 12.5); // P9: 2.5 + 5 × 2
    expect(few.facts.find((f) => f.id === "pl:102")?.text).toContain("; 180 minutes played; expected points next gameweek 6.5");
    const regular = run({}, ROUND, players(400)).cards.transfers.find((c) => c.id === "t:9>102")!;
    expect(regular.evidence.some((e) => e.src === "Sample size")).toBe(false);
  });
});

describe("captain", () => {
  it("orders starters by this gameweek's estimate; vice is the best other starter", () => {
    const caps = run().cards.captains;
    expect(caps.map((c) => c.id)).toEqual(["c:13", "c:8", "c:10", "c:14", "c:11"]);
    expect(caps[0]).toMatchObject({ captain: { name: "P13" }, vice: { name: "P8" }, points: "14.0", move: { label: "Captain: P13", gw: 7 } });
    expect(caps[1].vice.name).toBe("P13");
  });

  it("reads ep_next as the whole gameweek (both matches of a double) and skips players who are out", () => {
    // P10's club plays twice: ep_next 5 already covers both matches, 10 makes him the best captain.
    expect(run({}, DDD_DOUBLE).cards.captains.find((c) => c.id === "c:10")?.points).toBe("10.0");
    const doubled = SQUAD.map((p) => (p.id === 10 ? { ...p, epNext: 10 } : p));
    const caps = run({ squad: doubled }, DDD_DOUBLE).cards.captains;
    expect(caps[0]).toMatchObject({ id: "c:10", points: "20.0" });
    expect(caps[0].captain.meta).toContain(" + ");
    // 25: FPL's 'd' under 50% wears the out badge too, and still no captaincy (his chance only counts for points).
    for (const chance of [null, 25]) {
      const out = run({ squad: SQUAD.map((p) => (p.id === 13 ? { ...p, status: "out" as const, chance } : p)) }).cards.captains;
      expect(out.map((c) => c.id)).not.toContain("c:13");
    }
  });

  it("never offers a bench player, and a starter whose club blanks scores 0", () => {
    expect(run({ squad: SQUAD.map((p) => (p.id === 15 ? { ...p, epNext: 20 } : p)) }).cards.captains.map((c) => c.id)).not.toContain("c:15");
    const blank = ROUND.filter((f) => f.id !== 70); // GW7: AAA and BBB don't play
    expect(run({}, blank).cards.captains[0].id).toBe("c:10");
    const kg = buildKg({ teams, players: [...squadRows, ...FREE], fixtures: blank, gameweeks, newsFacts: [] });
    expect(captains(context(kg, { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: [], squad: SQUAD })).find((c) => c.p.id === 13)?.est).toBe(0);
  });
});

describe("chips", () => {
  it("holds every chip when this gameweek is no better than later ones", () => {
    const { chips } = run().cards;
    expect(chips.map((c) => c.id).sort()).toEqual(["chip:3xc:hold", "chip:bboost:hold", "chip:freehit:hold", "chip:wildcard:hold"]);
    expect(chips[0].note).toBe("No double gameweek is scheduled before Gameweek 19 yet.");
    expect(chips.every((c) => c.move === undefined)).toBe(true);
  });

  it("plays Bench Boost and Triple Captain in a double", () => {
    // FPL's ep_next for a double covers both matches, so clubs 2 and 5 roughly double theirs.
    const squad = SQUAD.map((p) => (p.teamId === 2 || p.teamId === 5 ? { ...p, epNext: p.epNext * 2 } : p));
    const { chips } = run({ squad }, BENCH_DOUBLE).cards;
    expect(chips.slice(0, 2).map((c) => c.id).sort()).toEqual(["chip:3xc:play", "chip:bboost:play"]);
    expect(chips.find((c) => c.id === "chip:bboost:play")).toMatchObject({
      move: { label: "Play Bench Boost", gw: 7 },
      note: "Next double gameweek: Gameweek 7 (BBB).",
    });
  });

  it("plays everything at the last first-half deadline, with the GW19 note from GW16", () => {
    const last = run({ gw: 19 }).cards.chips;
    expect(last.every((c) => c.id.endsWith(":play"))).toBe(true);
    expect(last[0].note).toMatch(/^First-half chips expire at the Gameweek 19 deadline\./);
    expect(run({ gw: 16 }).cards.chips[0].note).toContain("expire at the Gameweek 19 deadline");
    expect(run({ gw: 15 }).cards.chips[0].note).not.toContain("expire");
  });

  it("plays Free Hit in the blank week itself, where blanking players' ep_next is 0", () => {
    const blank = ROUND.filter((f) => f.gw !== 7 || f.home_id === 5); // GW7: only EEE v FFF play
    const squad = SQUAD.map((p) => (p.teamId <= 4 ? { ...p, epNext: 0 } : p));
    const fh = run({ squad }, blank).cards.chips.find((c) => c.id.startsWith("chip:freehit"));
    expect(fh).toMatchObject({ id: "chip:freehit:play", hold: { meta: "Later is worse: Gameweek 8, the best of them, has 0 starters without a match vs 9 starters without a match now." } });
  });

  it("plays one when as many chips are left as deadlines (one chip per gameweek)", () => {
    const forced = run({ gw: 16 }).cards.chips; // 4 chips, GW16–19
    expect(forced.every((c) => c.id.endsWith(":play"))).toBe(true);
    expect(forced[0].hold.meta).toBe("Holding loses a chip: 4 chips left for 4 deadlines, and only one can be played per gameweek.");
    expect(run({ gw: 15 }).cards.chips.every((c) => c.id.endsWith(":hold"))).toBe(true);
  });

  it("leaves nothing to decide once a chip is marked as played (one per gameweek)", () => {
    expect(run({ pendingChip: "wildcard", chipsLeft: ["freehit", "bboost", "3xc"] }).cards.chips).toEqual([]);
  });

  it("plays Wildcard from 4 players to fix and Free Hit from 3 blanking starters, even when now beats later", () => {
    const out = (ids: number[], chance = 0) => SQUAD.map((p) => (ids.includes(p.id) ? { ...p, status: "out" as const, chance } : p));
    const wildcard = (ids: number[], chance?: number) =>
      run({ squad: out(ids, chance) }).cards.chips.find((c) => c.id.startsWith("chip:wildcard"));
    expect(wildcard([1, 3, 4, 5])?.id).toBe("chip:wildcard:play");
    expect(wildcard([1, 3, 4, 5], 25)?.id).toBe("chip:wildcard:play"); // FPL's 'd' under 50% wears the out badge: to fix
    expect(wildcard([1, 3, 4])).toMatchObject({ id: "chip:wildcard:hold", hold: { meta: "Not worth playing yet: 3 players to fix now." } });
    const blank = ROUND.filter((f) => f.id !== 72); // GW7: EEE and FFF don't play, so starters P11 and P14 have no match
    expect(run({}, blank).cards.chips.find((c) => c.id.startsWith("chip:freehit"))).toMatchObject({
      id: "chip:freehit:hold",
      hold: { meta: "Not worth playing yet: 2 starters without a match now." },
    });
  });

  it("holds Bench Boost and Triple Captain for a later double", () => {
    const { chips } = run({}, [...ROUND, fx(997, 9, 2, 5)]).cards; // GW9: BBB and EEE play twice
    // Bench 2 + 2 + 3 + 2 now; P2 and P7 count twice in GW9. P13's 7 now, 14 in GW9.
    expect(chips.find((c) => c.id === "chip:bboost:hold")?.hold.meta).toBe("Gameweek 9 looks better: 13.0 points vs 9.0 points now.");
    expect(chips.find((c) => c.id === "chip:3xc:hold")?.hold.meta).toBe("Gameweek 9 looks better: 14.0 points vs 7.0 points now.");
    expect(chips[0].note).toBe("Next double gameweek: Gameweek 9 (BBB).");
  });

  it("opens the second half at GW20 and plays what is left once each remaining deadline needs a chip", () => {
    const gw20 = run({ gw: 20 }).cards.chips;
    expect(gw20.every((c) => c.id.endsWith(":hold"))).toBe(true);
    expect(gw20.find((c) => c.id === "chip:bboost:hold")?.evidence.find((e) => e.src === "FPL rules")?.text).toBe(
      "Bench Boost can be played once in Gameweeks 20–38; 19 deadlines left, including this one.",
    );
    const gw35 = run({ gw: 35 }).cards.chips;
    expect(gw35.every((c) => c.id.endsWith(":play"))).toBe(true);
    expect(gw35[0].hold.meta).toBe("Holding loses a chip: 4 chips left for 4 deadlines, and only one can be played per gameweek.");
    expect(run({ gw: 38 }).cards.chips[0].hold.meta).toBe("Holding loses the chip: Gameweek 38 is the last deadline before it expires.");
  });
});

describe("confidence", () => {
  it("labels High from 0.7 and Medium from 0.45", () => {
    expect([0.7, 0.69, 0.45, 0.44].map(confidenceLabel)).toEqual(["High", "Medium", "Medium", "Low"]);
  });

  it("drops with chance of playing, a negative margin and blanks", () => {
    expect(confidence({ chance: 1, margin: 2 })).toEqual({ label: "High", value: 1 });
    expect(confidence({ chance: 0.5, margin: 2 }).value).toBeLessThan(1);
    expect(confidence({ chance: 1, margin: 2, blanks: 1 }).value).toBeLessThan(1);
    expect(confidence({ chance: 1, margin: -2 }).label).toBe("Low");
  });

  it("drops for a player with fewer minutes than a regular (360)", () => {
    const at = (minutes: number | null) => confidence({ chance: 1, margin: 1, minutes }).value;
    expect(at(180)).toBeLessThan(at(400));
    expect(at(180)).toBe(0.68); // 0.85 × (0.6 + 0.4 × 180 / 360)
    expect(at(400)).toBe(at(null));
  });

  it("measures a score against the best other score of its kind", () => {
    expect([scoreMargin(5, 5, 3), scoreMargin(3, 5, 3), scoreMargin(5, 5, 5)]).toEqual([2, -2, 0]);
  });

  it("saturates the margin at +1.5 and bottoms it out at −0.5", () => {
    const inputs = [
      { chance: 1, margin: 0 },
      { chance: 1, margin: 1.5 },
      { chance: 1, margin: -0.5 },
      { chance: 1, margin: 2, blanks: 3 },
      { chance: 1, margin: 2, minutes: 0 },
    ];
    expect(inputs.map((x) => confidence(x))).toEqual([
      { label: "Medium", value: 0.55 },
      { label: "High", value: 1 },
      { label: "Low", value: 0.4 },
      { label: "High", value: 0.85 },
      { label: "Medium", value: 0.6 },
    ]);
  });
});

describe("response", () => {
  const variants = [run(), run({ freeTransfers: 0 }), run({}, BENCH_DOUBLE), run({ gw: 19 })];

  it("cites only facts it returns, including the news and the rules", () => {
    for (const r of variants) {
      const ids = new Set(r.facts.map((f) => f.id));
      expect(ids.size).toBe(r.facts.length);
      for (const c of allCards(r)) for (const e of c.evidence) if (e.factId) expect(ids).toContain(e.factId);
      for (const c of allCards(r)) expect(new Set(c.evidence.map((e) => e.src)).size).toBe(c.evidence.length);
    }
    const ids = variants[0].facts.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(["pl:9", "nf:3", "fx:70", "rule:sell-on", "rule:hit", "rule:three-per-club", "rule:chip-window"]));
    expect(variants[0].facts.find((f) => f.id === "fx:70")).toMatchObject({ text: "Gameweek 7: AAA v BBB.", meta: "Difficulty 3 for AAA, 3 for BBB" });
  });

  it("sorts every list by score (transfers after the top 3, which sell different players) and ranks transfers in that order", () => {
    for (const r of variants) {
      for (const list of [r.cards.transfers.slice(0, 3), r.cards.transfers.slice(3), r.cards.captains, r.cards.chips]) {
        const scores = list.map((c) => c.score!);
        expect(scores).toEqual([...scores].sort((a, b) => b - a));
      }
      expect(new Set(r.cards.transfers.slice(0, 3).map((c) => c.move?.outId ?? c.id)).size).toBe(3);
      expect(new Set(r.cards.transfers.slice(0, 3).map((c) => c.move?.inId ?? c.id)).size).toBe(3);
      expect(r.cards.transfers.map((c) => c.rank)).toEqual(r.cards.transfers.map((_, i) => i + 1));
    }
  });

  it("carries no manager data and, without memory, no cases or profile", () => {
    const r = variants[0];
    expect(r).toMatchObject({ gw: 7, createdAt: "2026-10-16T00:00:00.000Z", cases: [], profile: null });
    expect(JSON.stringify(r)).not.toMatch(/"(teamId|purchase|slot)":/);
  });

  it("adds the profile as pf: facts from memory, and an ownership line where FPL gives one", () => {
    const players = [...squadRows, ...FREE.map((r) => (r.id === 102 ? { ...r, selected_pct: 12.5 } : r))];
    const past = [
      { gw: 5, points: 61, overallRank: 123_456, bank: 0, transfers: [], hit: 0, chip: null },
      { gw: 6, points: 40, overallRank: 150_000, bank: 0.5, transfers: [{ outId: 1, inId: 2 }], hit: 4, chip: null },
    ];
    const r = suggest(
      buildKg({ teams, players, fixtures: ROUND, gameweeks, newsFacts: [NEWS] }),
      { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: ["wildcard", "freehit", "bboost", "3xc"], squad: SQUAD },
      "2026-10-16T00:00:00.000Z",
      { past, feedback: [{ suggestionId: "v", candidateId: "c:13", decision: "accepted", rating: 4, at: "" }] },
    );
    expect(r.profile?.map((p) => p.key)).toEqual(["hits", "transfers", "chips", "style", "advice", "ratings"]);
    expect(r.facts.find((f) => f.id === "pf:hits")).toMatchObject({ src: "Profile", text: "Points hits: 1 in 2 GWs. 4 points spent on extra transfers." });
    const buy = r.cards.transfers.find((c) => c.id === "t:9>102")!;
    expect(buy.evidence.find((e) => e.src === "Ownership")).toMatchObject({ text: "P102 is owned by 12.5% of FPL managers.", factId: "ow:102" });
    // GW6 is the one case (GW5 has no week before it), cited on the rule-order top card.
    expect(r.cases.map((c) => c.gw)).toEqual([6]);
    expect(r.cards.transfers[0].evidence.at(-1)).toMatchObject({ src: "Your past", factId: "ep:6" });
    expect(r.facts.map((f) => f.id)).toContain("ep:6");
    expect(JSON.stringify(r)).not.toMatch(/123456|150000/); // the rank only gives a trend
  });
});

describe("evaluateTransfer (chat's evaluate_transfer)", () => {
  it("scores one named move exactly like its card, and says why a move can't be made", () => {
    const kg = buildKg({ teams, players: [...squadRows, ...FREE], fixtures: ROUND, gameweeks, newsFacts: [NEWS] });
    const st: AdvisorState = { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: ["wildcard", "freehit", "bboost", "3xc"], squad: SQUAD };
    const card = suggest(kg, st, "2026-10-16T00:00:00.000Z").cards.transfers.find((c) => c.id === "t:9>102")!;
    const ctx = context(kg, st);
    const r = evaluateTransfer(ctx, 9, 102);
    expect("reason" in r ? r.reason : Math.round(r.gain * 100) / 100).toBe(card.score);
    expect(evaluateTransfer(ctx, 9, 103)).toEqual({
      reason: "Not enough money: P9 sells for £7.2m and you have £0.0m in the bank, but P103 costs £7.3m.",
    });
    expect(evaluateTransfer(ctx, 9, 101)).toEqual({ reason: "P101 would be a 4th player from one club." });
    expect(evaluateTransfer(ctx, 9, 10)).toEqual({ reason: "P10 is already in your squad." });
    expect(runTool(kg, { name: "evaluate_transfer", args: { outId: 9, inId: 102 }, state: st }).facts[0].id).toBe("tr:9>102");
  });
});

describe("chat tools on the advisor fixture", () => {
  const nameless = row(111, 3, 6, 60, 5, { team_id: null }); // no club: never a candidate
  const kg = buildKg({ teams, players: [...squadRows, ...FREE, nameless], fixtures: ROUND, gameweeks, newsFacts: [NEWS] });
  const st = (over: Partial<AdvisorState> = {}): AdvisorState => ({
    gw: 7,
    bank: 0,
    freeTransfers: 1,
    chipsLeft: ["wildcard", "freehit", "bboost", "3xc"],
    squad: SQUAD,
    ...over,
  });

  it("explains every refusal in plain words", () => {
    const ctx = context(kg, st());
    expect(evaluateTransfer(ctx, 999, 102)).toEqual({ reason: "That player is not in your squad." });
    expect(evaluateTransfer(ctx, 9, 99_999)).toEqual({ reason: "That player is not in FPL's data." });
    expect(evaluateTransfer(ctx, 9, 108)).toEqual({ reason: "P108 plays a different position from P9." });
    expect(evaluateTransfer(ctx, 9, 106)).toEqual({ reason: "P106 is doubtful or out, so the advisor doesn't suggest buying now." });
    expect(evaluateTransfer(ctx, 9, 111)).toEqual({ reason: "The advisor has no price or club for that player." });
  });

  it("writes a bench sale with a hit the way the gain is worked out", () => {
    const r = runTool(kg, { name: "evaluate_transfer", args: { outId: 12, inId: 105 }, state: st({ bank: 2, freeTransfers: 0 }) });
    expect(r).toMatchObject({ allowed: true, hit: 4 });
    expect(r.facts[0].text).toMatch(/^P12 → P105: P105 [\d.]+ vs P12 [\d.]+ estimated points over the next 3 gameweeks; P12 is on the bench, so P105 would start instead of P\d+ \([\d.]+\), minus a 4-point hit, so [+-][\d.]+; £\d\.\dm left in the bank\.$/);
    const refused = runTool(kg, { name: "evaluate_transfer", args: { outId: 9, inId: 103 }, state: st() });
    expect(refused).toMatchObject({ allowed: false, facts: [{ id: "tr:9>103" }] });
  });

  it("weighs a chip now against later, and says when it can't be played", () => {
    const bb = runTool(kg, { name: "evaluate_chip", args: { chip: "bboost" }, state: st() });
    expect(bb.facts[0].text).toMatch(/^Bench Boost now: [\d.]+ estimated points; best later: [\d.]+ estimated points in GW\d+\. The advisor would (play it now|hold it)\.$/);
    const fh = runTool(kg, { name: "evaluate_chip", args: { chip: "freehit" }, state: st({ gw: 19 }) });
    expect(fh.facts[0].text).toMatch(/players helped; best later: no later gameweek left in this half\. The advisor would (play it now|hold it) \(last chance this half\)\.$/);
    const gone = runTool(kg, { name: "evaluate_chip", args: { chip: "wildcard" }, state: st({ chipsLeft: ["bboost"] }) });
    expect(gone).toMatchObject({ available: false, facts: [{ id: "ch:wildcard" }] });
  });
});
