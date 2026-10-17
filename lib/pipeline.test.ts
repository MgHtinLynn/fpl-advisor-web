// The seam between the parts: /api/manager/state's output, posted back as JSON to /api/suggest, ranked by rules
// and stored by the dashboard. Real KG snapshot of 15 Oct 2026 (GW7 next), a legal 15-player GW1 squad.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PastGw, PendingMove, Suggestion, SuggestionBase } from "./contracts";
import { buildManagerState } from "./advisor/state";
import { suggest } from "./advisor/suggest";
import { cardPlayerIds, chipPick, rechecksFromChanges, toSuggestion, withRechecks } from "./dashboard/suggestions";
import type { FplHistory, FplPicks } from "./fpl";
import snapshot from "./fixtures/kg-snapshot.json";
import { buildKg } from "./kg";
import { decisionRows } from "./history";
import { rankWithLlm, ruleOnly } from "./llm/rank";
import { suggestRequestSchema } from "./schemas/suggest";

const kg = buildKg({ ...snapshot, newsFacts: [] });
// [id, element_type]; slots 1–11 start, 12–15 bench. At most 2 per club.
const SQUAD: [number, number][] = [
  [1, 1], [8, 2], [32, 2], [356, 2], [40, 3], [68, 3], [368, 3], [426, 3], [411, 4], [165, 4], [79, 4],
  [226, 1], [115, 2], [229, 2], [124, 3],
];
const picks: FplPicks = {
  active_chip: null,
  entry_history: { event: 6, bank: 5 },
  picks: SQUAD.map(([element, element_type], i) => ({
    element,
    element_type,
    position: i + 1,
    is_captain: element === 411,
    is_vice_captain: element === 426,
  })),
};
// event_transfers: made each week (the transfers themselves aren't needed: GW1 prices hold for the whole squad).
const history = (chips: FplHistory["chips"], event_transfers = 0): FplHistory => ({
  current: [1, 2, 3, 4, 5, 6].map((event) => ({
    event,
    points: 50,
    overall_rank: 1000,
    bank: 5,
    event_transfers,
    event_transfers_cost: 0,
  })),
  chips,
});
// Cash (£4.4m) → Hall (£5.3m) with £0.5m in the bank: Hall's price has risen since, so the overlaid bank is −£0.4m.
const pending: PendingMove[] = [{ label: "Cash → Hall", out: "Cash", in: "Hall", outId: 32, inId: 449, gw: 7 }];

function run(chips: FplHistory["chips"], moves = pending, weekly = 0) {
  const state = buildManagerState(
    kg,
    { history: history(chips, weekly), transfers: [], picks: new Map([1, 2, 3, 4, 5, 6].map((gw) => [gw, picks])) },
    moves,
  );
  const body = suggestRequestSchema.parse(JSON.parse(JSON.stringify({ state, feedback: [], trigger: "initial" })));
  const resp = suggest(kg, body.state, "2026-10-16T00:00:00Z");
  return { state, body, resp, stored: toSuggestion(resp, ruleOnly(resp), "initial", moves) };
}

describe("state → suggest → rule-only → stored suggestion", () => {
  it("survives the JSON round trip and the suggest schema, negative bank included", () => {
    const { state } = run([]);
    expect(state.pendingApplied).toBe(1);
    expect(state.bank).toBeCloseTo(-0.4);
    expect(state.squad).toHaveLength(15);
  });

  it("accepts a negative ep_next (Cash, kept when nothing is pending)", () => {
    const { state } = run([], []);
    expect(state.squad.find((p) => p.id === 32)?.epNext).toBeLessThan(0);
  });

  it("only suggests legal transfers: 15 players, same position, ≤ 3 per club, within budget", () => {
    const { state, resp } = run([]);
    const club = (id: number) => kg.players.get(id)!.team_id;
    for (const t of resp.cards.transfers) {
      if (t.type !== "transfer") continue;
      const { outId, inId } = t.move!;
      const after = state.squad.map((p) => (p.id === outId ? inId! : p.id));
      expect(new Set(after).size).toBe(15);
      expect(kg.players.get(inId!)!.position).toBe(kg.players.get(outId!)!.position);
      for (const id of after) expect(after.filter((x) => club(x) === club(id)).length).toBeLessThanOrEqual(3);
      expect([1, 2, 3, 4].map((pos) => after.filter((id) => kg.players.get(id)!.position === pos).length)).toEqual([2, 5, 5, 3]);
      expect(t.bankAfter).toBeGreaterThanOrEqual(0);
    }
  });

  it("moves the bank by the selling price minus the cost, in tenths, from a negative bank", () => {
    const { state, resp } = run([]);
    const sell = new Map(state.squad.map((p) => [p.id, Math.round(p.sell * 10)]));
    const ts = resp.cards.transfers.filter((t) => t.type === "transfer");
    expect(ts.length).toBeGreaterThan(0);
    for (const t of ts) {
      expect(t.move!.outSell).toBe(sell.get(t.move!.outId!));
      expect(t.bankAfter).toBeCloseTo(-0.4 + (t.move!.outSell! - t.move!.inCost!) / 10);
    }
    // B.Fernandes sells for £11.9m (no rise since GW1), Cherki costs £7.9m: −0.4 + 11.9 − 7.9.
    expect(ts[0]).toMatchObject({ id: "t:426>399", bankAfter: 3.6, move: { outSell: 119, inCost: 79 } });
  });

  it("keeps every field the advisor reads through the schema: the stripped state gives the same advice", () => {
    const { state, resp } = run([]);
    expect(suggest(kg, state, "2026-10-16T00:00:00Z")).toEqual(resp);
  });

  it("carries a chip marked as played through the schema, so no chip decision is offered", () => {
    const { state, body, resp, stored } = run([], [...pending, { label: "Play Wildcard", gw: 7, chip: "wildcard" }]);
    expect(state.pendingChip).toBe("wildcard");
    expect(body.state.pendingChip).toBe("wildcard");
    expect(resp.cards.chips).toEqual([]);
    expect(stored.chip).toBeNull();
  });

  it("charges every transfer 4 points once a pending move used the last free transfer", () => {
    const { state, resp } = run([], pending, 1); // a transfer every week leaves 1 free transfer for GW7; Cash → Hall uses it
    expect(state.freeTransfers).toBe(0);
    const ts = resp.cards.transfers.filter((t) => t.type === "transfer");
    expect(ts.length).toBeGreaterThan(0);
    for (const t of ts) {
      expect(t).toMatchObject({ hit: 4, ftAfter: 1 });
      expect(t.evidence.find((e) => e.src === "FPL rules")?.text).toBe("You have no free transfers, so this move costs 4 points.");
    }
    expect(resp.cards.transfers.find((t) => t.id === "roll")?.ftAfter).toBe(1);
  });

  it("cites only known facts and stores a rule-only suggestion for the advice gameweek", () => {
    const { resp, stored } = run([]);
    const facts = new Set(resp.facts.map((f) => f.id));
    const cards = [...resp.cards.transfers, ...resp.cards.captains, ...resp.cards.chips];
    for (const e of cards.flatMap((c) => c.evidence)) if (e.factId) expect(facts).toContain(e.factId);
    expect(stored).toMatchObject({ gw: 7, mode: "rule-only", llmCheckFailed: false });
    expect(stored.transfers.map((t) => t.rank)).toEqual([1, 2, 3]);
    expect(stored.chip?.id).toMatch(/^chip:/);
    expect(stored.playerIds).toEqual(expect.arrayContaining([32, 449]));
  });

  it("works with no chip left in the half (chip card null, re-check notes still apply)", () => {
    const allPlayed = (["wildcard", "freehit", "bboost", "3xc"] as const).map((name, i) => ({ name, event: i + 2 }));
    const { resp, stored } = run(allPlayed);
    expect(resp.cards.chips).toEqual([]);
    expect(stored.chip).toBeNull();
    const change = { player_id: 411, collected_at: "2026-10-16T08:00:00Z", field: "news", old_value: null, new_value: "Knock" };
    expect(withRechecks(stored, rechecksFromChanges([change], new Map([[411, "Haaland"]]))).captain.recheck).toBeTruthy();
  });
});

describe("real cards → Gemini ranking → stored suggestion → History", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the AI's order through IndexedDB, and every reader parses the ids suggest() writes", async () => {
    const { state, resp } = run([]);
    const choice = (c: SuggestionBase) => ({
      id: c.id,
      why: `Because of ${c.id}.`,
      factIds: c.evidence.flatMap((e) => (e.factId ? [e.factId] : [])),
    });
    // The AI reverses the rule-only top 3 and keeps captain and chip (Triple Captain's play card is built for captains[0]).
    const answer = {
      transfers: resp.cards.transfers.slice(0, 3).reverse().map(choice),
      captain: choice(resp.cards.captains[0]),
      chip: choice(resp.cards.chips[0]),
    };
    vi.stubGlobal("fetch", async () => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
    const ranking = await rankWithLlm(resp, state, { provider: "gemini", key: "test-key", model: "gemini-3.5-flash" });
    expect([ranking.mode, ranking.llmCheckFailed, ranking.error]).toEqual(["llm", false, undefined]);
    expect(ranking.transfers.map((t) => [t.id, t.rank, t.why])).toEqual(answer.transfers.map((c, i) => [c.id, i + 1, c.why]));

    const stored: Suggestion = JSON.parse(JSON.stringify(toSuggestion(resp, ranking, "initial", pending)));
    expect(stored.transfers.map((t) => t.id)).toEqual(answer.transfers.map((c) => c.id));

    // "t:<out>><in>" and "c:<id>" name the same players as the card's move and captain.
    for (const t of stored.transfers) expect(cardPlayerIds(t).slice(0, 2)).toEqual([t.move!.outId, t.move!.inId]);
    expect(cardPlayerIds(stored.captain)[0]).toBe(Number(stored.captain.id.slice("c:".length)));
    // "chip:<name>:play|hold" says which option the card suggests.
    const chip = stored.chip!;
    expect(chipPick(chip)[0]).toBe(chip.id.endsWith(":play") ? chip.play : chip.hold);

    // History scores a transfer from its id: each player bought scores 9 in the gameweek, each sold 2, no hit.
    const past: PastGw[] = [
      { gw: stored.gw, points: 60, overallRank: 1, bank: 0, transfers: [], hit: 0, captainId: null, captain: null, chip: null },
    ];
    const week = new Map(stored.transfers.flatMap((t) => [[t.move!.inId!, 9], [t.move!.outId!, 2]] as const));
    const rows = decisionRows([stored], [], past, new Map([[stored.gw, week]]));
    expect(rows.map((r) => [r.kind, r.rank, r.after1.value])).toEqual([
      ["transfer", 1, 7],
      ["transfer", 2, 7],
      ["transfer", 3, 7],
      ["captain", undefined, null], // the record names no captain for the week, so there is nothing to compare
      ["chip", undefined, null],
    ]);
  });
});
