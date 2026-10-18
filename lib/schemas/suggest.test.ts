import { describe, expect, it } from "vitest";
import type { ManagerState, SquadPlayer } from "../contracts";
import { suggestRequestSchema } from "./suggest";

// A GW7 state as /api/manager/state returns it, display fields included. The schema checks fields, not FPL's squad
// rules, so the 15 players (ids 101–115, slots 1–15) are all £5.0m midfielders, two per club.
const player = (i: number): SquadPlayer => ({
  id: 101 + i,
  name: `P${i}`,
  club: "AAA",
  teamId: 1 + (i >> 1),
  pos: "MID",
  price: 5,
  sell: 5,
  purchase: 5,
  slot: i + 1,
  epNext: 3,
  minutes: 400,
  chance: null,
  status: "fit",
  captain: i === 0,
  news: "",
  fixtures: [[{ opp: "BBB", home: true, fdr: 3 }], [], [], [], []],
  factIds: [],
});
const SQUAD = Array.from({ length: 15 }, (_, i) => player(i));
const STATE: ManagerState = {
  gw: 7,
  deadline: "2026-10-17T10:00:00Z",
  gws: [7, 8, 9, 10, 11],
  bank: 0.5,
  freeTransfers: 1,
  squadValue: 75,
  chipsLeft: ["wildcard", "bboost"],
  squad: SQUAD,
  past: [],
  pendingApplied: 0,
};
const ROW = { suggestionId: "s", candidateId: "roll", decision: "accepted", at: "2026-10-16T08:00:00Z" };

const parse = (state: object = {}, rest: object = {}) =>
  suggestRequestSchema.safeParse({ state: { ...STATE, ...state }, feedback: [], trigger: "initial", ...rest });
const withPlayer = (patch: object) => parse({ squad: [{ ...SQUAD[0], ...patch }, ...SQUAD.slice(1)] });
const without = (key: string) => Object.fromEntries(Object.entries(SQUAD[0]).filter(([k]) => k !== key));
const messages = (r: ReturnType<typeof parse>) => r.error?.issues.map((i) => i.message);

// [field, values kept, values refused]
const STATE_LIMITS: [string, unknown[], unknown[]][] = [
  ["gw", [1, 38], [0, 39, 7.5]],
  ["bank", [-100, -0.4, 100], [-100.1, 100.1]],
  ["freeTransfers", [0, 5], [-1, 6, 1.5]],
  ["pendingChip", ["3xc"], ["manager"]],
];
const PLAYER_LIMITS: [string, unknown[], unknown[]][] = [
  ["id", [1], [0, -1, 1.5]],
  ["name", ["a".repeat(100)], ["a".repeat(101)]],
  ["club", ["a".repeat(10)], ["a".repeat(11)]],
  ["teamId", [0, 20], [-1, 1.5]],
  ["pos", ["GK", "DEF", "MID", "FWD"], ["GKP"]],
  ["price", [0.1, 4.4, 30], [0, -1, 30.1]],
  ["sell", [0.1, 30], [0, 31]],
  ["purchase", [0.1, 30], [0, 30.1]],
  ["slot", [1, 15], [0, 16, 1.5]],
  ["epNext", [-20, -1, 50], [-20.1, 50.1]],
  ["minutes", [0, 3420, null], [-1, 3421, 12.5]],
  ["chance", [0, 100, null], [-1, 101, 50.5]],
  ["status", ["fit", "75", "50", "out"], ["doubtful"]],
  ["statusLabel", ["Injured", "a".repeat(100)], ["a".repeat(101)]],
];

describe("suggestRequestSchema", () => {
  it("takes a heavy Wildcard week, and drops only the memory when a past week is out of bounds", () => {
    const week = { gw: 6, points: 50, overallRank: 1000, bank: 0.5, hit: 0, chip: "wildcard" };
    const many = Array.from({ length: 41 }, (_, i) => ({ outId: i + 1, inId: i + 100 }));
    expect(parse({ past: [{ ...week, transfers: many }] }).data?.state.past?.[0].transfers).toHaveLength(41);
    const odd = parse({ past: [{ ...week, points: 9999, transfers: [] }] });
    expect(odd.success).toBe(true); // the cards still come back
    expect(odd.data?.state.past).toBeUndefined();
  });

  it("accepts the state route's output and keeps only what the advisor reads", () => {
    const week = { gw: 6, points: 50, overallRank: 1000, bank: 0.5, hit: 0, captainId: 1, captain: "X", chip: null };
    const r = parse({ past: [{ ...week, transfers: [{ outId: 1, inId: 2, inCost: 5, out: "A", in: "B" }] }] }, { teamId: "7654321" });
    expect(r.success).toBe(true);
    expect(r.data!.state.past![0].transfers).toEqual([{ outId: 1, inId: 2 }]); // names and prices stripped
    expect(Object.keys(r.data!).sort()).toEqual(["feedback", "state", "trigger"]);
    // past[] stays for the memory (cases and profile); the route splits it off before the advisor sees the state.
    expect(Object.keys(r.data!.state).sort()).toEqual(["bank", "chipsLeft", "freeTransfers", "gw", "past", "squad"]);
    expect(Object.keys(r.data!.state.past![0]).sort()).toEqual(["bank", "chip", "gw", "hit", "overallRank", "points", "transfers"]);
    expect(Object.keys(r.data!.state.squad[0]).sort()).toEqual([
      "chance", "club", "epNext", "id", "minutes", "name", "pos", "price", "purchase", "sell", "slot", "status", "teamId",
    ]);
  });

  it("takes exactly 15 players with unique ids", () => {
    expect(parse({ squad: SQUAD.slice(0, 14) }).success).toBe(false);
    expect(parse({ squad: [...SQUAD, player(15)] }).success).toBe(false);
    expect(messages(parse({ squad: [SQUAD[0], { ...SQUAD[1], id: 101 }, ...SQUAD.slice(2)] }))).toEqual(["duplicate player"]);
  });

  it("takes each chip left at most once", () => {
    expect(parse({ chipsLeft: [] }).success).toBe(true);
    expect(parse({ chipsLeft: ["wildcard", "freehit", "bboost", "3xc"] }).success).toBe(true);
    expect(messages(parse({ chipsLeft: ["bboost", "bboost"] }))).toEqual(["duplicate chip"]);
    expect(parse({ chipsLeft: ["wildcard", "freehit", "bboost", "3xc", "wildcard"] }).success).toBe(false);
    expect(parse({ chipsLeft: ["manager"] }).success).toBe(false);
  });

  it.each(STATE_LIMITS)("bounds the state's %s", (field, kept, refused) => {
    for (const v of kept) expect(parse({ [field]: v }).success, `${field} ${v}`).toBe(true);
    for (const v of refused) expect(parse({ [field]: v }).success, `${field} ${v}`).toBe(false);
  });

  it.each(PLAYER_LIMITS)("bounds a player's %s", (field, kept, refused) => {
    for (const v of kept) expect(withPlayer({ [field]: v }).success, `${field} ${JSON.stringify(v)}`).toBe(true);
    for (const v of refused) expect(withPlayer({ [field]: v }).success, `${field} ${JSON.stringify(v)}`).toBe(false);
  });

  it("reads a state posted before minutes existed as minutes null, but requires chance (null when FPL has no doubt)", () => {
    expect(parse({ squad: [without("minutes"), ...SQUAD.slice(1)] }).data?.state.squad[0].minutes).toBeNull();
    expect(parse({ squad: [without("chance"), ...SQUAD.slice(1)] }).success).toBe(false);
  });

  it("takes at most 1000 feedback rows, each rated 1–5 if at all", () => {
    const feedback = (n: number, patch: object = {}) => ({ feedback: Array.from({ length: n }, () => ({ ...ROW, ...patch })) });
    expect(parse({}, feedback(1000)).success).toBe(true);
    expect(parse({}, feedback(1001)).success).toBe(false);
    for (const rating of [1, 5]) expect(parse({}, feedback(1, { rating })).success, `rating ${rating}`).toBe(true);
    for (const rating of [0, 6, 4.5]) expect(parse({}, feedback(1, { rating })).success, `rating ${rating}`).toBe(false);
    expect(parse({}, feedback(1, { decision: "rejected" })).success).toBe(true);
    expect(parse({}, feedback(1, { decision: "maybe" })).success).toBe(false);
    expect(parse({}, feedback(1, { suggestionId: "a".repeat(100), candidateId: "a".repeat(100), at: "a".repeat(40) })).success).toBe(true);
    for (const key of ["suggestionId", "candidateId"]) expect(parse({}, feedback(1, { [key]: "a".repeat(101) })).success, key).toBe(false);
    expect(parse({}, feedback(1, { at: "a".repeat(41) })).success).toBe(false);
  });

  it("takes only the known triggers and goals", () => {
    for (const trigger of ["initial", "reconsideration", "pending"]) expect(parse({}, { trigger }).success, trigger).toBe(true);
    for (const goal of ["rank", "rival"]) expect(parse({}, { goal }).success, goal).toBe(true);
    expect(parse({}, { trigger: "manual" }).success).toBe(false);
    expect(parse({}, { goal: "top10k" }).success).toBe(false);
  });
});
