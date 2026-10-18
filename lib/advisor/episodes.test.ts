import { describe, expect, it } from "vitest";
import { episodes, similarCases, situationNow } from "./episodes";
import type { PastIn } from "./profile";

const week = (gw: number, rank: number, over: Partial<PastIn> = {}): PastIn => ({
  gw,
  points: 50,
  overallRank: rank,
  bank: 0,
  transfers: [],
  hit: 0,
  chip: null,
  ...over,
});
const moves = (n: number) => Array.from({ length: n }, (_, i) => ({ outId: i + 1, inId: i + 100 }));

// GW1 sets up; GW2 rolls (2 FT at GW3); GW3 one move; GW4 two moves with a hit; rank falls from GW3 to GW4.
const PAST = [
  week(1, 900_000, { points: 40 }),
  week(2, 800_000, { points: 70 }),
  week(3, 700_000, { points: 60, transfers: moves(1), bank: 0.5 }),
  week(4, 1_000_000, { points: 64, transfers: moves(2), hit: 4 }),
  week(5, 1_100_000, { points: 46, chip: "wildcard", transfers: moves(9) }),
];

describe("episodes", () => {
  it("replays free transfers, bank, chips and the rank trend before each gameweek, from GW2 on", () => {
    const e = episodes(PAST);
    expect(e.map((x) => x.gw)).toEqual([2, 3, 4, 5]);
    expect(e.map((x) => x.ft)).toEqual([1, 2, 2, 1]); // rolled GW2; GW4 used 2
    expect(e.find((x) => x.gw === 4)).toMatchObject({ bank: 0.5, trend: "rising", net: 60, transfers: 2, hit: 4 });
    expect(e.find((x) => x.gw === 5)).toMatchObject({ trend: "falling", chips: 4, chip: "wildcard" });
    expect(e.find((x) => x.gw === 2)?.trend).toBeNull(); // no week before GW1 to compare
  });
});

describe("similarCases", () => {
  it("puts the gameweek most like this one first and never shows a rank number", () => {
    const now = { freeTransfers: 2, bank: 0.5, chipsLeft: ["freehit", "bboost", "3xc"] as const };
    expect(situationNow(PAST, { ...now, chipsLeft: [...now.chipsLeft] }).trend).toBe("falling");
    const cases = similarCases(PAST, { ...now, chipsLeft: [...now.chipsLeft] });
    expect(cases).toHaveLength(3);
    expect(cases[0]).toEqual({
      gw: 4,
      summary: "GW4: 2 free transfers, £0.5m in the bank, rank rising → 2 transfers, −4 hit → 60 points (+5 vs your average).",
      factIds: ["ep:4"],
    });
    expect(JSON.stringify(cases)).not.toMatch(/\d{3},?\d{3}|overallRank/);
  });

  it("finds nothing without a finished gameweek after the first", () => {
    expect(similarCases([week(1, 1)], { freeTransfers: 1, bank: 0, chipsLeft: [] })).toEqual([]);
  });
});

describe("episodes after a Free Hit", () => {
  it("takes the bank from before the Free Hit week, which FPL reverts", () => {
    const past = [
      week(18, 500_000, { bank: 3 }),
      week(19, 500_000, { bank: 3 }),
      week(20, 500_000, { bank: 0, chip: "freehit", transfers: moves(8) }),
      week(21, 500_000),
    ];
    expect(episodes(past).find((e) => e.gw === 21)?.bank).toBe(3);
    expect(episodes([])).toEqual([]);
  });
});
