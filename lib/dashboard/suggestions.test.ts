import { expect, it, vi } from "vitest";
import type {
  CaptainSuggestion,
  ChipSuggestion,
  Feedback,
  PendingMove,
  SuggestResponse,
  TransferSuggestion,
} from "@/lib/contracts";
import {
  afterDecision,
  canAddMove,
  cardPlayerIds,
  cardStatus,
  chipPick,
  clashes,
  currentMoves,
  feedbackFor,
  feedbackToPost,
  inOptions,
  money,
  moveGw,
  movesKey,
  nextRun,
  recheckWindow,
  playerNames,
  rechecksFromChanges,
  rechecksOf,
  sameMove,
  serverMoves,
  statusLine,
  thaiShort,
  toInPlayers,
  toMove,
  toSuggestion,
  upsertFeedback,
  withRechecks,
  type InPlayer,
} from "./suggestions";
import { ruleOnly } from "../llm/rank";
import { pendingMoveSchema } from "../schemas/manager";
import { suggestRequestSchema } from "../schemas/suggest";

const base = { kind: "Transfer", ask: "", confidence: { label: "Medium", value: 0.5 }, evidence: [] };
const transfer = (out: number, inn: number): TransferSuggestion => ({
  ...base,
  id: `t:${out}>${inn}`,
  type: "transfer",
  sell: { name: "", meta: "" },
  buy: { name: "", meta: "" },
  gain: "+1.0",
  gainLabel: "",
  bankAfter: 0,
  ftAfter: 0,
  hit: 0,
  move: { label: `${out} → ${inn}`, outId: out, inId: inn },
});
const captain: CaptainSuggestion = {
  ...base,
  id: "c:7",
  captain: { name: "", meta: "" },
  vice: { name: "", meta: "" },
  points: "",
  pointsLabel: "",
};
const chip: ChipSuggestion = {
  ...base,
  id: "chip:3xc:hold",
  hold: { name: "", meta: "" },
  play: { name: "", meta: "" },
  note: "",
  evidence: [{ src: "Fixtures", text: "", meta: "", factId: "pl:12" }],
};
const resp: SuggestResponse = {
  gw: 8,
  createdAt: "2026-10-16T08:00:00Z",
  facts: [],
  cards: { transfers: [1, 2, 3, 4].map((n) => transfer(n, 100 + n)), captains: [captain], chips: [chip] },
  cases: [],
  profile: null,
};

it("ranks by rules and records every watched player", () => {
  const r = ruleOnly(resp);
  expect(r.transfers.map((t) => [t.id, t.rank])).toEqual([["t:1>101", 1], ["t:2>102", 2], ["t:3>103", 3]]);
  expect(cardPlayerIds(chip)).toEqual([12]); // the "3" in 3xc is not a player
  const s = toSuggestion(resp, r, "initial", [{ label: "x", outId: 50, inId: 51, gw: 8 }]);
  expect(s.playerIds.sort((a, b) => a - b)).toEqual([1, 2, 3, 7, 12, 50, 51, 101, 102, 103]);
  expect(s).toMatchObject({ gw: 8, mode: "rule-only", llmCheckFailed: false, trigger: "initial" });
});

it("turns changes rows into re-check notes on the affected cards only", () => {
  expect(thaiShort("2026-10-16T08:00:00Z")).toBe("Fri 15:00");
  const rows = [
    { player_id: 2, collected_at: "2026-10-16T05:00:00Z", field: "news", old_value: "", new_value: "Hamstring" },
    { player_id: 2, collected_at: "2026-10-16T05:00:00Z", field: "chance_of_playing_next_round", old_value: "75", new_value: "50" },
    { player_id: 2, collected_at: "2026-10-16T08:00:00Z", field: "chance_of_playing_next_round", old_value: "50", new_value: "25" },
    { player_id: 103, collected_at: "2026-10-16T08:00:00Z", field: "now_cost", old_value: "75", new_value: "74" },
  ];
  const notes = rechecksFromChanges(rows, playerNames([{ id: 2, name: "R. Calder" }], []));
  expect(notes.get(2)).toEqual({ at: "Fri 15:00", why: "R. Calder: 75% → 25% chance of playing" });
  expect(notes.get(103)?.why).toBe("Player 103: price £7.5m → £7.4m");

  const s = withRechecks(toSuggestion(resp, ruleOnly(resp), "reconsideration", []), notes);
  expect(s.transfers.map((t) => t.recheck?.why)).toEqual([undefined, "R. Calder: 75% → 25% chance of playing", "Player 103: price £7.5m → £7.4m"]);
  expect(s.captain.recheck).toBeUndefined();
  expect(rechecksOf(s).get(2)?.at).toBe("Fri 15:00");
});

it("puts a note for a player no card involves any more on the top card, and keeps it through a re-rank", () => {
  const notes = new Map([[999, { at: "Fri 15:00", why: "Player 999: injured" }]]);
  const s = withRechecks(toSuggestion(resp, ruleOnly(resp), "reconsideration", []), notes);
  expect(s.transfers.map((t) => t.recheck?.why)).toEqual(["Player 999: injured", undefined, undefined]);
  const roll = { ...s, transfers: [{ ...s.transfers[0], id: "roll", move: undefined }] };
  expect(withRechecks({ ...roll, transfers: [transfer(9, 109)] }, rechecksOf(roll)).transfers[0].recheck?.why).toBe(
    "Player 999: injured",
  );
});

it("keys a suggestion by the transfer and chip moves it was built for, and refuses clashing moves", () => {
  const ab = { label: "A → B", outId: 1, inId: 2 };
  const s = toSuggestion(resp, ruleOnly(resp), "pending", [{ label: "Captain: X" }, ab, { label: "Play Wildcard", chip: "wildcard" }]);
  expect(s.pendingKey).toBe("A → B|Play Wildcard"); // a captain move changes neither squad nor cards
  expect(clashes([ab], { label: "A → C", outId: 1, inId: 3 })).toBe(true);
  expect(clashes([ab], { label: "D → B", outId: 4, inId: 2 })).toBe(true);
  expect(clashes([ab], { label: "B → C", outId: 2, inId: 3 })).toBe(false);
  expect(clashes([ab], ab)).toBe(true);
});

it("re-checks changes between the previous version's data and the new one's, never for a re-rank", () => {
  const prev = { createdAt: "2026-10-16T08:00:00Z" };
  expect(recheckWindow(undefined, "2026-10-16T09:00:00Z")).toBeNull();
  expect(recheckWindow(prev, prev.createdAt)).toBeNull();
  expect(recheckWindow(prev, "2026-10-16T09:00:00Z")).toEqual({ from: prev.createdAt, to: "2026-10-16T09:00:00Z" });
});

it("compares createdAt as instants, in PostgREST's form (+00:00, up to microseconds) or with Z", () => {
  const prev = { createdAt: "2026-10-16T08:00:00.5+00:00" };
  expect(recheckWindow(prev, "2026-10-16T08:00:00.123456+00:00")).toBeNull(); // earlier, though the text is longer
  expect(recheckWindow(prev, "2026-10-16T08:00:00.500Z")).toBeNull(); // the same collector run, written with Z
  expect(recheckWindow(prev, "2026-10-16T08:00:01+00:00")).toEqual({ from: prev.createdAt, to: "2026-10-16T08:00:01+00:00" });
});

it("formats tenths of £m with the minus sign before the £", () => {
  expect(money(-0.4)).toBe("−£0.4m"); // U+2212: a bank below zero after moves priced at today's cost
  expect(money(0)).toBe("£0.0m");
  expect(money(0.1 + 0.2)).toBe("£0.3m");
  expect(money(100)).toBe("£100.0m");
});

it("shows Thailand time, rolling over to the next day at midnight", () => {
  expect(thaiShort("2026-10-16T16:59:00Z")).toBe("Fri 23:59");
  expect(thaiShort("2026-10-16T17:30:00Z")).toBe("Sat 00:30");
});

it("describes each changed player's most telling field, timed by his last row", () => {
  const at = "2026-10-16T05:00:00Z"; // Fri 12:00 in Thailand
  const rows = [
    { player_id: 5, collected_at: at, field: "status", old_value: "a", new_value: "i" },
    { player_id: 6, collected_at: at, field: "news", old_value: null, new_value: "Knock" },
    { player_id: 7, collected_at: at, field: "news", old_value: "Knock", new_value: "" },
    { player_id: 8, collected_at: at, field: "chance_of_playing_next_round", old_value: null, new_value: "25" },
    { player_id: 9, collected_at: at, field: "form", old_value: "1", new_value: "2" }, // not a tracked field
    { player_id: null, collected_at: at, field: "news", old_value: "", new_value: "x" },
    { player_id: 5, collected_at: "2026-10-16T09:00:00Z", field: "news", old_value: "", new_value: "Hamstring" },
  ];
  expect([...rechecksFromChanges(rows, new Map())]).toEqual([
    [5, { at: "Fri 16:00", why: "Player 5: available → injured" }],
    [6, { at: "Fri 12:00", why: "Player 6: “Knock”" }],
    [7, { at: "Fri 12:00", why: "Player 7: news cleared" }],
    [8, { at: "Fri 12:00", why: "Player 8: 100% → 25% chance of playing" }],
  ]);
  // Names come from the squad, overridden by the names on moves.
  const names = playerNames([{ id: 2, name: "Old" }], [{ label: "", outId: 2, out: "R. Calder", inId: 9, in: "New" }, { label: "", outId: 3 }]);
  expect([...names]).toEqual([[2, "R. Calder"], [9, "New"]]);
});

it("joins a card's notes (the first one's time, each text once) and marks the chip card too", () => {
  const plain = toSuggestion(resp, ruleOnly(resp), "reconsideration", []);
  expect(withRechecks(plain, new Map())).toBe(plain);
  const notes = new Map([
    [2, { at: "Fri 12:00", why: "A" }],
    [102, { at: "Fri 15:00", why: "B" }],
    [3, { at: "Fri 15:00", why: "D" }],
    [103, { at: "Fri 15:00", why: "D" }],
    [12, { at: "Fri 15:00", why: "C" }],
  ]);
  const s = withRechecks(plain, notes);
  expect(s.transfers.map((t) => t.recheck)).toEqual([
    undefined,
    { at: "Fri 12:00", why: "A; B" },
    { at: "Fri 15:00", why: "D" },
  ]);
  expect(s.chip?.recheck).toEqual({ at: "Fri 15:00", why: "C" });
});

it("gives a version an id outside secure contexts and keeps the model it was ranked by", () => {
  vi.stubGlobal("crypto", {}); // no randomUUID on http://192.168.x.x
  try {
    const s = toSuggestion(resp, { ...ruleOnly(resp), mode: "llm", model: "gemini-3.5-flash" }, "initial", []);
    expect(s.id).toMatch(/^[0-9a-z]+-[0-9a-z]+$/);
    expect(s.model).toBe("gemini-3.5-flash");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("sends only transfer and chip moves, and treats moves with the same ids as the same move", () => {
  const chipMove = { label: "Play Wildcard", chip: "wildcard" as const };
  expect(serverMoves([{ label: "Captain: X" }, { label: "A → ?", outId: 1 }, chipMove])).toEqual([chipMove]);
  expect(movesKey([])).toBe("");
  expect(sameMove({ label: "x", outId: 1, inId: 2 }, { label: "y", outId: 1, inId: 2 })).toBe(true);
  expect(sameMove({ label: "Captain: A" }, { label: "Captain: B" })).toBe(false);
});

// Pending moves for gameweek 8: A → B made, then B → A (back), so A is in the squad again.
const ab = { label: "A → B", outId: 1, inId: 2, gw: 8 };
const ba = { label: "B → A", outId: 2, inId: 1, gw: 8 };
const CLASH = "This clashes with a pending move (the same move, or the same player sold or bought). Undo that move first.";
const CAPTAIN = "A captain is already pending for this gameweek. Undo it first.";

it("refuses a second captain for the same gameweek, but not for the next one", () => {
  const capA = { label: "Captain: A", gw: 8 };
  expect(clashes([capA], { label: "Captain: B", gw: 8 })).toBe(true);
  expect(clashes([capA], { label: "Captain: B", gw: 9 })).toBe(false);
  expect(canAddMove([capA, ab], { label: "Captain: B", gw: 8 })).toBe(CAPTAIN);
});

it("says why a move is refused: a clash, or the 40-move cap captain moves don't count towards", () => {
  // 40 transfers already pending, players 1–40 out and 101–140 in: lib/schemas/manager.ts's MAX_PENDING.
  const forty = Array.from({ length: 40 }, (_, i) => ({ label: `${i + 1} → ${i + 101}`, outId: i + 1, inId: i + 101, gw: 8 }));
  expect(canAddMove(forty, { label: "41 → 141", outId: 41, inId: 141, gw: 8 })).toBe(
    "You already have 40 pending transfer and chip moves.",
  );
  expect(canAddMove(forty.slice(1), forty[0])).toBeNull(); // the 40th fits
  expect(canAddMove(forty, { label: "Captain: P13", gw: 8 })).toBeNull();
  expect(canAddMove([ab, ba], { label: "A → C", outId: 1, inId: 3, gw: 8 })).toBe(CLASH);
  expect(canAddMove([ab], { label: "B → C", outId: 2, inId: 3, gw: 8 })).toBeNull();
});

it("stamps a move with the next gameweek from the deadline instant on, never past 38", () => {
  const st = { gw: 8, deadline: "2026-10-17T10:00:00Z" };
  expect(moveGw(st, Date.parse("2026-10-17T09:59:59Z"))).toBe(8);
  expect(moveGw(st, Date.parse("2026-10-17T10:00:00Z"))).toBe(9);
  expect(moveGw({ ...st, gw: 38 }, Date.parse("2026-10-17T10:00:00Z"))).toBe(38);
  vi.useFakeTimers({ now: Date.parse("2026-10-17T10:00:00Z") }); // the dashboard's call: now
  try {
    expect(moveGw(st)).toBe(9);
  } finally {
    vi.useRealTimers();
  }
});

it("drops moves for a passed deadline, and moves stored without a gameweek", () => {
  const cd = { label: "C → D", outId: 3, inId: 4, gw: 8 };
  expect(currentMoves([{ ...ab, gw: 7 }, cd, { label: "legacy", outId: 5, inId: 6 }], 8)).toEqual([cd]);
});

it("starts a load's run: initial, pending, a re-rank of a rule-only version once a key is connected, else none", () => {
  const note = { at: "Fri 15:00", why: "R. Calder: 75% → 25% chance of playing" };
  // GW8's latest version: ranked by rules for no pending moves, after a reconsideration that noted player 2.
  const latest = withRechecks(toSuggestion(resp, ruleOnly(resp), "reconsideration", []), new Map([[2, note]]));
  expect(nextRun(undefined, [], true)).toEqual({ trigger: "initial" });
  expect(nextRun(latest, [ab], true)).toEqual({ trigger: "pending" });
  expect(nextRun({ ...latest, pendingKey: "A → B" }, [], false)).toEqual({ trigger: "pending" });
  // The note sits on card t:2>102, so a re-rank keeps it under both players.
  expect(nextRun(latest, [], true)).toEqual({
    trigger: "reconsideration",
    rechecks: new Map([
      [2, note],
      [102, note],
    ]),
  });
  // A version stored before pendingKey, with only a captain move pending: shown as is.
  expect(nextRun({ ...latest, pendingKey: undefined }, [{ label: "Captain: X", gw: 8 }], false)).toBeNull();
  expect(nextRun({ ...latest, llmCheckFailed: true }, [], true)).toBeNull();
  expect(nextRun({ ...latest, mode: "llm" }, [], true)).toBeNull();
});

// Feedback over three versions: v1 is gameweek 7's; v2 and v3 are gameweek 8's.
const fb = (suggestionId: string, candidateId: string, decision: Feedback["decision"], at: string, rating?: number): Feedback => ({
  suggestionId,
  candidateId,
  decision,
  at,
  ...(rating ? { rating } : {}),
});
const versions = [
  { id: "v1", gw: 7 },
  { id: "v2", gw: 8 },
  { id: "v3", gw: 8 },
];
const gw8 = new Set(["v2", "v3"]);

it("follows a decision across its gameweek's versions only", () => {
  const all = [fb("v1", "c:7", "accepted", "1"), fb("v2", "t:1>2", "rejected", "2", 4)];
  expect(feedbackFor(all, gw8, "c:7")).toBeUndefined();
  expect(feedbackFor(all, gw8, "t:1>2")).toEqual(fb("v2", "t:1>2", "rejected", "2", 4));
  // Answers stored per version before 18 Oct 2026 can hold a card twice in a gameweek: the newest one counts.
  expect(feedbackFor([...all, fb("v3", "t:1>2", "accepted", "3")], gw8, "t:1>2")?.decision).toBe("accepted");
});

it("keeps one answer per candidate in a gameweek, the newest last, whichever version it was given on", () => {
  const all = [fb("v2", "c:1", "accepted", "1"), fb("v2", "c:2", "rejected", "2")];
  expect(upsertFeedback(all, fb("v2", "c:1", "rejected", "3", 4), gw8)).toEqual([
    fb("v2", "c:2", "rejected", "2"),
    fb("v2", "c:1", "rejected", "3", 4),
  ]);
  // Re-deciding on v3 a card first decided on v2 replaces that answer; gameweek 7's answer stays.
  const before = [fb("v1", "t:1>2", "accepted", "0"), fb("v2", "t:1>2", "accepted", "1")];
  expect(upsertFeedback(before, fb("v3", "t:1>2", "rejected", "2"), gw8)).toEqual([
    fb("v1", "t:1>2", "accepted", "0"),
    fb("v3", "t:1>2", "rejected", "2"),
  ]);
});

it("posts the newest answer per gameweek and candidate, at most the 1,000 newest", () => {
  const all = [
    fb("v2", "t:1>2", "accepted", "1"), // stored twice in gameweek 8 before answers were kept per gameweek
    fb("v1", "t:1>2", "accepted", "2"),
    fb("v3", "t:1>2", "rejected", "3"),
    fb("gone", "c:7", "accepted", "4"), // its version is no longer stored
  ];
  expect(feedbackToPost(all, versions).map((f) => f.at)).toEqual(["2", "3", "4"]);
  const many = Array.from({ length: 1200 }, (_, i) => fb("v3", `c:${i}`, "accepted", String(i)));
  const sent = feedbackToPost(many, versions);
  expect([sent.length, sent[0].at, sent.at(-1)?.at]).toEqual([1000, "200", "1199"]);
  expect(suggestRequestSchema.shape.feedback.safeParse(sent).success).toBe(true);
});

it("undoes a made move when its card is rejected, and nothing else", () => {
  const pending = [{ label: "P9 → P102", outId: 9, inId: 102, gw: 8 }];
  const move = { label: "Sell P9, buy P102", outId: 9, inId: 102 }; // the card's own label
  expect(afterDecision(pending, move, "rejected")).toEqual([]);
  expect(afterDecision(pending, move, "accepted")).toBe(pending);
  expect(afterDecision(pending, undefined, "rejected")).toBe(pending);
  expect(afterDecision(pending, { label: "P8 → P101", outId: 8, inId: 101 }, "rejected")).toBe(pending);
});

it("says how the suggestions were ranked", () => {
  const s = toSuggestion(resp, ruleOnly(resp), "initial", []);
  expect(statusLine(true, s, true)).toBe("Updating suggestions…");
  expect(statusLine(true, undefined, true)).toBe("Working out your suggestions…");
  expect(statusLine(false, undefined, true)).toBe("");
  expect(statusLine(false, { ...s, mode: "llm", model: "gemini-3.5-flash" }, true)).toBe("Ranked by your AI (gemini-3.5-flash)");
  expect(statusLine(false, { ...s, mode: "llm" }, true)).toBe("Ranked by your AI (Gemini)");
  expect(statusLine(false, { ...s, llmCheckFailed: true }, false, "x")).toBe(
    "Your AI’s answer failed a check, so these are ranked by rules",
  );
  expect(statusLine(false, s, true, "Gemini’s free limit reached, try later")).toBe(
    "Ranked by rules · Gemini’s free limit reached, try later",
  );
  expect(statusLine(false, s, true)).toBe("Ranked by rules");
  expect(statusLine(false, s, false)).toBe("Ranked by rules · connect your Gemini key for explanations");
});

it("tells you where a card's answer stands, including why marking it as made was refused", () => {
  expect(cardStatus({ decision: "accepted", made: false }, true)).toBe(
    "Accepted · saved on this device. Make this change in the FPL app, then mark it as made.",
  );
  expect(cardStatus({ decision: "accepted", made: false }, false)).toBe("Accepted · saved on this device.");
  expect(cardStatus({ decision: "accepted", made: true }, true)).toBe(
    "Accepted · marked as made. It counts as pending until the deadline.",
  );
  expect(cardStatus({ decision: "accepted", made: false, refused: CAPTAIN }, true)).toBe(CAPTAIN);
  expect(cardStatus({ decision: "rejected", made: false }, true)).toBe("Rejected · the advisor will learn from this.");
  expect(cardStatus({ made: false }, true)).toBe("");
  expect(cardStatus({ rating: 4, made: false }, true)).toBe("Rating saved on this device.");
});

it("shows the suggested chip option first", () => {
  expect(chipPick({ ...chip, id: "chip:bboost:play" })).toEqual([chip.play, chip.hold]);
  expect(chipPick(chip)).toEqual([chip.hold, chip.play]); // chip:3xc:hold
});

// The add-move form: P9, a midfielder selling for £5.7m, goes out.
const p9 = { id: 9, name: "P9", sell: 5.7, pos: "MID" as const };
const mid = (id: number): InPlayer => ({ id, name: `P${id}`, club: "ARS", price: 6.3, pos: "MID" });

it("reads the player list in £m, and never offers a player without a price or a position", () => {
  const rows = [
    { id: 401, web_name: null, now_cost: 63, position: 3, teams: null },
    { id: 5, web_name: "Saka", now_cost: 100, position: null, teams: { short_name: "ARS" } },
    { id: 6, web_name: "Nobody", now_cost: null, position: 3, teams: { short_name: "ARS" } },
  ];
  expect(toInPlayers(rows)).toEqual([{ id: 401, name: "Player 401", club: "?", price: 6.3, pos: "MID" }]);
});

it("offers players in the same position who aren't already in the squad", () => {
  const players = [mid(102), mid(9), { ...mid(300), pos: "DEF" as const }];
  expect(inOptions(players, [p9], p9).map((p) => p.id)).toEqual([102]);
  expect(inOptions(players, [p9], undefined)).toEqual([]);
});

it("builds the move with integer tenths the state route accepts", () => {
  const move: PendingMove = toMove(p9, mid(102));
  expect(move).toEqual({ label: "P9 → P102", out: "P9", in: "P102", outId: 9, inId: 102, inCost: 63, outSell: 57 });
  expect(pendingMoveSchema.safeParse(move).success).toBe(true);
});
