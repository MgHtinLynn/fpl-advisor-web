import { describe, expect, it } from "vitest";
import type { CaptainSuggestion, Feedback, PastGw, Suggestion, TransferSuggestion } from "./contracts";
import { decisionRows, seasonRows, swing, type Points } from "./history";

const pts = (weeks: Record<number, Record<number, number>>): Points =>
  new Map(Object.entries(weeks).map(([gw, w]) => [Number(gw), new Map(Object.entries(w).map(([id, p]) => [Number(id), p]))]));

const base = { kind: "x", ask: "x", confidence: { label: "Medium", value: 0.5 }, evidence: [] };
const transfer = (out: number, inn: number, hit = 0): TransferSuggestion => ({
  ...base,
  id: `t:${out}>${inn}`,
  type: "transfer",
  sell: { name: `P${out}`, meta: "" },
  buy: { name: `P${inn}`, meta: "ARS · Midfielder · £6.0m" },
  gain: "+1",
  gainLabel: "",
  bankAfter: 0,
  ftAfter: 1,
  hit,
});
const roll: TransferSuggestion = {
  ...base,
  id: "roll",
  type: "roll",
  roll: { name: "Save the transfer", meta: "" },
  gain: "0",
  gainLabel: "",
  bankAfter: 0,
  ftAfter: 2,
  hit: 0,
};
const captain = (id: number, recheck = false): CaptainSuggestion => ({
  ...base,
  id: `c:${id}`,
  captain: { name: `P${id}`, meta: "" },
  vice: { name: "V", meta: "" },
  points: "10",
  pointsLabel: "",
  ...(recheck ? { recheck: { at: "Fri 15:00", why: "news" } } : {}),
});
const version = (id: string, gw: number, transfers: TransferSuggestion[], cap: CaptainSuggestion): Suggestion => ({
  id,
  gw,
  createdAt: "",
  trigger: "initial",
  mode: "rule-only",
  llmCheckFailed: false,
  transfers,
  captain: cap,
  chip: null,
  playerIds: [],
});
const gwRecord = (gw: number, over: Partial<PastGw> = {}): PastGw => ({
  gw,
  points: 50,
  overallRank: 1,
  bank: 0,
  transfers: [],
  hit: 0,
  captainId: null,
  captain: null,
  chip: null,
  ...over,
});
const fb = (suggestionId: string, candidateId: string, decision: Feedback["decision"]): Feedback => ({
  suggestionId,
  candidateId,
  decision,
  at: "",
});

describe("swing", () => {
  const p = pts({ 5: { 1: 2, 2: 9 }, 6: { 1: 1, 2: 3 } });
  it("scores in − out minus the hit, or says how many gameweeks are left", () => {
    expect(swing(p, 6, 5, [{ outId: 1, inId: 2 }], 4, 1)).toEqual({ value: 3 });
    expect(swing(p, 6, 5, [{ outId: 1, inId: 2 }], 0, 2)).toEqual({ value: 9 });
    expect(swing(p, 6, 5, [{ outId: 1, inId: 2 }], 0, 3)).toEqual({ value: null, left: 1 });
    expect(swing(pts({}), 6, 5, [{ outId: 1, inId: 2 }], 0, 1)).toEqual({ value: null }); // stats not loaded
    expect(swing(p, 38, 37, [], 0, 3)).toEqual({ value: null }); // span clamped at GW38, GW37 not loaded
  });
});

describe("seasonRows", () => {
  it("telescopes a chain, blanks Free Hit's 3-week result and reads captain points", () => {
    const past = [
      gwRecord(5, {
        transfers: [
          { outId: 1, inId: 2, inCost: 6, out: "A", in: "B" },
          { outId: 2, inId: 3, inCost: 7, out: "B", in: "C" },
        ],
        hit: 4,
        captainId: 3,
        captain: "C",
      }),
      gwRecord(6, { transfers: [{ outId: 3, inId: 1, inCost: 5, out: "C", in: "A" }], chip: "freehit" }),
    ];
    const rows = seasonRows(past, pts({ 5: { 1: 2, 2: 9, 3: 6 }, 6: { 1: 1, 3: 8 } }));
    expect(rows.map((r) => r.gw)).toEqual([6, 5]);
    expect(rows[1].after1).toEqual({ value: 0 }); // C − A − 4 = 6 − 2 − 4
    expect(rows[1].after3).toEqual({ value: null, left: 1 });
    expect(rows[1].captainPoints).toBe(6);
    expect(rows[0].after1).toEqual({ value: -7 });
    expect(rows[0].after3).toEqual({ value: null });
  });
});

describe("decisionRows", () => {
  it("keeps a transfer accepted before the re-run that dropped it, and scores it against the record", () => {
    const v1 = version("v1", 6, [transfer(1, 2), roll], captain(9));
    const v2 = version("v2", 6, [transfer(4, 5), roll], captain(9, true)); // after "Mark as made"
    const past = [
      gwRecord(6, { transfers: [{ outId: 1, inId: 2, inCost: 6, out: "P1", in: "P2" }], captainId: 7, captain: "P7" }),
    ];
    const rows = decisionRows(
      [v1, v2],
      [fb("v1", "t:1>2", "accepted"), fb("v2", "c:9", "rejected")],
      past,
      pts({ 6: { 1: 1, 2: 5, 7: 2, 9: 12 } }),
    );
    expect(rows.map((r) => [r.id, r.decision])).toEqual([
      ["t:1>2", "accepted"],
      ["t:4>5", "ignored"],
      ["roll", "ignored"],
      ["c:9", "rejected"],
    ]);
    expect(rows[0]).toMatchObject({ made: true, after1: { value: 4 }, after3: { value: null, left: 2 } });
    expect(rows[1].made).toBe(false);
    expect(rows[3]).toMatchObject({ rechecked: true, made: false, after1: { value: 10 }, sub: "Captain · vs your pick, P7" });
  });

  it("gives a Free Hit week's transfer no 3-week result (the squad reverts)", () => {
    const v = version("v", 6, [transfer(1, 2)], captain(9));
    const past = [
      gwRecord(6, { chip: "freehit", transfers: [{ outId: 1, inId: 2, inCost: 6, out: "P1", in: "P2" }] }),
      gwRecord(7),
      gwRecord(8),
    ];
    const row = decisionRows([v], [], past, pts({ 6: { 2: 10 }, 7: { 1: 10 }, 8: { 1: 10 } }))[0];
    expect(row).toMatchObject({ made: true, after1: { value: 10 }, after3: { value: null } });
  });

  it("marks an unfinished gameweek pending and shows nothing without the FPL record", () => {
    const v = version("v", 8, [transfer(1, 2)], captain(9));
    const past = [gwRecord(6)];
    expect(decisionRows([v], [], past, pts({}))[0].after1).toEqual({ value: null, left: 2 });
    expect(decisionRows([v], [], null, pts({}))[0]).toMatchObject({ after1: { value: null }, made: undefined });
  });
});
