import { expect, it } from "vitest";
import type { CaptainSuggestion, ChipSuggestion, SuggestResponse, TransferSuggestion } from "@/lib/contracts";
import {
  cardPlayerIds,
  clashes,
  recheckWindow,
  playerNames,
  rechecksFromChanges,
  rechecksOf,
  thaiShort,
  toSuggestion,
  withRechecks,
} from "./suggestions";
import { ruleOnly } from "../llm/rank";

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
