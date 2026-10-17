import { describe, expect, it } from "vitest";
import type { CaptainSuggestion, ChipSuggestion, Feedback, PastGw, Suggestion, TransferSuggestion } from "./contracts";
import {
  decisionRows,
  matchesFilter,
  outcomeNote,
  outcomeText,
  pointsFromRows,
  profileFacts,
  seasonRows,
  signed,
  summarize,
  swing,
  type Entry,
  type Filter,
  type Outcome,
  type Points,
} from "./history";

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
const chip = (id: string): ChipSuggestion => ({
  ...base,
  id,
  hold: { name: "Hold Bench Boost", meta: "" },
  play: { name: "Play Bench Boost now", meta: "" },
  note: "",
});
const moves = (n: number) => Array.from({ length: n }, (_, i) => ({ outId: i + 1, inId: i + 100, inCost: 50, out: "A", in: "B" }));
const entry = (decision: Entry["decision"], kind: Entry["kind"], made: boolean | undefined, after1: Outcome): Entry => ({
  id: "x",
  gw: 6,
  kind,
  title: "",
  sub: "",
  confidence: "",
  decision,
  after1,
  after3: { value: null },
  rechecked: false,
  made,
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

  it("ends a 3-week span at GW38 with a real result once both weeks are in", () => {
    const end = pts({ 37: { 1: 2, 2: 5 }, 38: { 1: 1, 2: 4 } });
    expect(swing(end, 38, 37, [{ outId: 1, inId: 2 }], 0, 3)).toEqual({ value: 6 }); // (5 − 2) + (4 − 1)
  });

  it("counts a player without a stats row as 0, and gives no result when a week inside the span is missing", () => {
    expect(swing(pts({ 5: { 1: 3 } }), 5, 5, [{ outId: 1, inId: 2 }], 0, 1)).toEqual({ value: -3 });
    expect(swing(pts({ 5: { 1: 1 }, 7: { 1: 1 } }), 7, 5, [{ outId: 1, inId: 2 }], 0, 3)).toEqual({ value: null });
  });
});

describe("pointsFromRows", () => {
  it("counts missing points as 0 and leaves out a gameweek with no rows yet", () => {
    const p = pointsFromRows([
      [6, [{ player_id: 1, points: null }, { player_id: 2, points: 9 }]],
      [7, []], // the collector hasn't filled GW7
    ]);
    expect([...p]).toEqual([[6, new Map([[1, 0], [2, 9]])]]);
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
    // The captain's week without stats yet shows "—", not a made-up 0.
    expect(seasonRows([gwRecord(5, { captainId: 3, captain: "C" })], pts({}))[0].captainPoints).toBeNull();
  });

  it("gives no result without a move, the hit alone for a hit, and a Wildcard week its 3-week result", () => {
    const past = [
      gwRecord(5, { chip: "wildcard", transfers: [{ outId: 1, inId: 2, inCost: 6, out: "A", in: "B" }] }),
      gwRecord(6, { hit: 4 }),
      gwRecord(7),
    ];
    const [gw7, gw6, gw5] = seasonRows(past, pts({ 5: { 1: 2, 2: 6 }, 6: { 1: 1, 2: 3 }, 7: { 1: 0, 2: 5 } }));
    expect(gw7).toMatchObject({ after1: { value: null }, after3: { value: null }, captainPoints: null });
    expect(gw6.after1).toEqual({ value: -4 });
    expect(gw5.after3).toEqual({ value: 11 }); // (6 − 2) + (3 − 1) + (5 − 0)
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

  it("drops the undecided cards of a superseded version", () => {
    const v1 = version("v1", 6, [transfer(3, 4), roll], captain(9));
    const v2 = version("v2", 6, [transfer(4, 5), roll], captain(9)); // re-run before any decision
    const rows = decisionRows([v1, v2], [], null, pts({}));
    expect(rows.map((r) => r.id)).toEqual(["t:4>5", "roll", "c:9"]);
    expect(rows[0].confidence).toBe("Medium 0.50");
  });

  it("reads decisions only from the gameweek's own versions, newest gameweek first, the last decision winning", () => {
    const v5 = version("v5", 5, [], captain(9));
    const v6 = version("v6", 6, [], captain(9));
    const rows = decisionRows([v5, v6], [fb("v5", "c:9", "rejected")], null, pts({}));
    expect(rows.map((r) => [r.gw, r.decision])).toEqual([
      [6, "ignored"],
      [5, "rejected"],
    ]);
    const twice = [fb("v6a", "c:9", "accepted"), fb("v6b", "c:9", "rejected")];
    const [row] = decisionRows([version("v6a", 6, [], captain(9)), version("v6b", 6, [], captain(9))], twice, null, pts({}));
    expect(row.decision).toBe("rejected");
  });

  it("lists transfers, the save, the captain and the chip in that order, chip and save without results", () => {
    const v = { ...version("v", 6, [transfer(1, 2), roll], captain(9)), chip: chip("chip:bboost:play") };
    const rows = decisionRows([v], [], [gwRecord(6)], pts({ 6: { 1: 1, 2: 5, 9: 7 } }));
    expect(rows.map((r) => r.kind)).toEqual(["transfer", "save", "captain", "chip"]);
    expect(rows[1]).toMatchObject({ kind: "save", title: "Save the transfer", rank: 2, after1: { value: null } });
    expect(rows[3]).toMatchObject({ kind: "chip", title: "Play Bench Boost now", sub: "Chip", after3: { value: null } });
    const hold = { ...v, chip: chip("chip:bboost:hold") };
    expect(decisionRows([hold], [], null, pts({})).at(-1)!.title).toBe("Hold Bench Boost");
  });

  it("shows a transfer's hit and takes it off the result", () => {
    const row = decisionRows([version("v", 6, [transfer(1, 2, 4)], captain(9))], [], [gwRecord(6)], pts({ 6: { 1: 1, 2: 5 } }))[0];
    expect(row).toMatchObject({ sub: "ARS · Midfielder · £6.0m · −4 hit", after1: { value: 0 } }); // 5 − 1 − 4
  });

  it("scores no captain outside the last 5 gameweeks, and 0 when you picked the same one", () => {
    const card = { ...captain(9), captain: { name: "P9", meta: "MCI · Forward · £14.5m" } };
    const v = version("v", 6, [], card);
    const p = pts({ 6: { 9: 12 } });
    const [old] = decisionRows([v], [], [gwRecord(6)], p); // FPL's record has no captain this far back
    expect(old).toMatchObject({ after1: { value: null }, made: undefined, sub: "MCI · Forward · £14.5m" });
    const [same] = decisionRows([v], [], [gwRecord(6, { captainId: 9, captain: "P9" })], p);
    expect(same).toMatchObject({ made: true, after1: { value: 0 }, sub: "Captain · vs your pick, P9" });
  });
});

describe("summarize", () => {
  it("counts a result only where FPL's record agrees with the button, and never a pending one", () => {
    const s = summarize(
      [
        entry("accepted", "transfer", true, { value: 4 }),
        entry("accepted", "transfer", false, { value: 3 }), // FPL shows it wasn't made
        entry("accepted", "transfer", undefined, { value: null, left: 2 }),
        entry("rejected", "captain", false, { value: 10 }),
        entry("rejected", "transfer", true, { value: -2 }), // made anyway
        entry("ignored", "captain", undefined, { value: 3 }),
        entry("accepted", "captain", true, { value: 0 }), // not a transfer
      ],
      null,
    );
    expect(s.accepted).toEqual({ total: 4, n: 1 });
    expect(s.rejected).toEqual({ total: 10, n: 1, note: "if you had followed it. Following it would have gained 10 points." });
    expect(s.counts).toEqual({ accepted: 4, rejected: 2, ignored: 1 });
    expect(s.season).toBeNull();
  });

  it("adds a real 0 to the season but not a week with no move or a pending one", () => {
    const row = (gw: number, after1: Outcome) => ({ ...gwRecord(gw), after1, after3: { value: null }, captainPoints: null });
    const season = [row(4, { value: 0 }), row(5, { value: -7 }), row(6, { value: null }), row(7, { value: null, left: 1 })];
    expect(summarize([], season).season).toEqual({ total: -7, n: 2 });
  });

  it("says whether rejecting was right, in points", () => {
    const note = (value: number | null) =>
      summarize(value == null ? [] : [entry("rejected", "transfer", false, { value })], null).rejected.note;
    expect(note(null)).toBe("No results for rejected advice yet.");
    expect(note(-3)).toBe("if you had followed it. Rejecting was the right call.");
    expect(note(0)).toBe("if you had followed it. Rejecting was the right call.");
    expect(note(1)).toBe("if you had followed it. Following it would have gained 1 point.");
    expect(note(5)).toBe("if you had followed it. Following it would have gained 5 points.");
  });
});

describe("the decision log's cells", () => {
  it("signs points with a real minus", () => {
    expect([signed(3), signed(-2), signed(0), signed(-0)]).toEqual(["+3", "−2", "0", "0"]);
  });

  it("tells a result from a pending week and an unknown one", () => {
    expect(outcomeText({ value: 0 })).toBe("0");
    expect(outcomeText({ value: -2 })).toBe("−2");
    expect(outcomeText({ value: null, left: 1 })).toBe("Pending (1 GW left)");
    expect(outcomeText({ value: null, left: 2 })).toBe("Pending (2 GWs left)");
    expect(outcomeText({ value: null })).toBe("—");
  });

  it("marks a transfer or captain result the manager didn't get with 'if followed'", () => {
    expect(outcomeNote({ kind: "transfer", decision: "rejected", made: undefined })).toBe("if followed");
    expect(outcomeNote({ kind: "transfer", decision: "accepted", made: false })).toBe("if followed");
    expect(outcomeNote({ kind: "transfer", decision: "rejected", made: true })).toBeUndefined();
    expect(outcomeNote({ kind: "captain", decision: "ignored", made: false })).toBe("if followed");
    expect(outcomeNote({ kind: "captain", decision: "accepted", made: undefined })).toBeUndefined();
    expect(outcomeNote({ kind: "save", decision: "rejected", made: undefined })).toBeUndefined();
  });

  it("filters by decision, re-check and captain", () => {
    const log = [
      entry("accepted", "transfer", undefined, { value: null }),
      { ...entry("rejected", "captain", undefined, { value: null }), rechecked: true },
      entry("ignored", "chip", undefined, { value: null }),
    ];
    const kinds = (f: Filter) => log.filter((e) => matchesFilter(e, f)).map((e) => e.kind);
    expect(kinds("all")).toEqual(["transfer", "captain", "chip"]);
    expect(kinds("accepted")).toEqual(["transfer"]);
    expect(kinds("rejected")).toEqual(["captain"]);
    expect(kinds("ignored")).toEqual(["chip"]);
    expect(kinds("rechecked")).toEqual(["captain"]);
    expect(kinds("captain")).toEqual(["captain"]);
  });
});

describe("profileFacts", () => {
  it("counts hits, transfers and chips from the FPL record", () => {
    const past = [
      gwRecord(5, { hit: 4, transfers: moves(2) }),
      gwRecord(6, { chip: "wildcard", transfers: moves(10) }),
      gwRecord(7, { hit: 8, chip: "3xc", transfers: moves(3) }),
    ];
    expect(profileFacts(past).map((f) => [f.value, f.note])).toEqual([
      ["2 in 3 GWs", "12 points spent on extra transfers."],
      ["15 in 3 GWs", "Made in the FPL app, Wildcard and Free Hit weeks included."],
      ["Wildcard GW6, Triple Captain GW7", "From your FPL history."],
    ]);
  });

  it("reads an empty or one-week record", () => {
    expect(profileFacts([]).map((f) => f.value)).toEqual(["0 in 0 GWs", "0 in 0 GWs", "None"]);
    expect(profileFacts([]).at(0)!.note).toBe("You haven't paid for an extra transfer yet.");
    expect(profileFacts([gwRecord(1)]).at(1)!.value).toBe("0 in 1 GW");
  });
});
