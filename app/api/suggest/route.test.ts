// The suggest route refuses to rank while the KG is behind the deadline (its next gameweek ≠ the state's).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildManagerState } from "@/lib/advisor/state";
import { suggest } from "@/lib/advisor/suggest";
import type { SuggestResponse } from "@/lib/contracts";
import type { FplHistory } from "@/lib/fpl";
import snapshot from "@/lib/fixtures/kg-snapshot.json";
import { buildKg } from "@/lib/kg";
import { POST } from "./route";

const kg = buildKg({ ...snapshot, newsFacts: [] }); // 15 Oct 2026: GW7 next
const RAN_AT = "2026-10-15T14:00:00Z";
const kgLoad = vi.hoisted(() => ({ KgUnavailableError: class extends Error {}, loadKg: vi.fn() }));
vi.mock("@/lib/kg-load", () => kgLoad);
vi.mock("@/lib/advisor/suggest", { spy: true });
kgLoad.loadKg.mockImplementation(async () => ({ kg, ranAt: RAN_AT }));

const history: FplHistory = {
  current: [1, 2, 3, 4, 5, 6].map((event) => ({ event, points: 50, overall_rank: 1000, bank: 5, event_transfers: 0, event_transfers_cost: 0 })),
  chips: [],
};
const picks = {
  active_chip: null,
  entry_history: { event: 6, bank: 5 },
  picks: snapshot.players.slice(0, 15).map((p, i) => ({ element: p.id, position: i + 1, element_type: p.position, is_captain: i === 0, is_vice_captain: i === 1 })),
};
const state = buildManagerState(kg, { history, transfers: [], picks: new Map([[6, picks]]) }, []);
const send = (body: unknown) =>
  POST(new Request("http://localhost/api/suggest", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const post = (gw: number) => send({ state: { ...state, gw }, feedback: [], trigger: "initial" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/suggest", () => {
  it("ranks a state for the KG's next gameweek and refuses one the KG hasn't caught up with", async () => {
    expect(state.gw).toBe(7);
    expect((await post(7)).status).toBe(200);
    for (const gw of [8, 6]) {
      const stale = await post(gw);
      expect(stale.status).toBe(503);
      expect(await stale.json()).toMatchObject({ code: "kg_unavailable" });
    }
  });

  it("answers the SuggestResponse contract, uncached, with every cited fact in facts", async () => {
    const res = await post(7);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body: SuggestResponse = await res.json();
    expect(Object.keys(body).sort()).toEqual(["cards", "cases", "createdAt", "facts", "gw", "profile"]);
    expect(body).toMatchObject({ gw: 7, createdAt: RAN_AT }); // createdAt: the collector run
    // The posted state carries past[], so the browser's memory comes back as the profile (and its pf: facts).
    expect(body.profile?.map((p) => p.key)).toEqual(["hits", "transfers", "chips", "style", "advice", "ratings"]);
    expect(body.facts.map((f) => f.id)).toContain("pf:hits");
    expect(body.cases).toHaveLength(3);
    for (const c of body.cases) expect(body.facts.map((f) => f.id)).toContain(`ep:${c.gw}`);
    expect(Object.keys(body.cards).sort()).toEqual(["captains", "chips", "transfers"]);
    const cards = [...body.cards.transfers, ...body.cards.captains, ...body.cards.chips];
    expect(body.cards.captains.length).toBeGreaterThan(0);
    const facts = new Set(body.facts.map((f) => f.id));
    const cited = cards.flatMap((c) => c.evidence.flatMap((e) => e.factId ?? []));
    expect(cited.length).toBeGreaterThan(0);
    for (const id of cited) expect(facts).toContain(id);
  });

  it("answers 400 to a malformed or illegal body without loading the KG", async () => {
    const [p0, p1] = state.squad;
    const bodies = [
      "not json",
      { state: {}, feedback: [], trigger: "initial" },
      ...[
        { trigger: "manual" },
        { state: { ...state, squad: state.squad.slice(0, 14) } },
        { state: { ...state, squad: [p0, { ...p1, id: p0.id }, ...state.squad.slice(2)] } },
        { state: { ...state, squad: [{ ...p0, price: 0 }, ...state.squad.slice(1)] } },
        { state: { ...state, squad: [{ ...p0, sell: 31 }, ...state.squad.slice(1)] } },
        { state: { ...state, squad: [{ ...p0, minutes: 3421 }, ...state.squad.slice(1)] } },
        { state: { ...state, chipsLeft: ["3xc", "3xc"] } },
        { state: { ...state, freeTransfers: 6 } },
        { state: { ...state, gw: 39 } },
        { feedback: Array.from({ length: 1001 }, () => ({ suggestionId: "s", candidateId: "roll", decision: "accepted", at: "" })) },
        { feedback: [{ suggestionId: "s", candidateId: "roll", decision: "accepted", rating: 6, at: "" }] },
      ].map((change) => ({ state, feedback: [], trigger: "initial", ...change })),
    ];
    for (const body of bodies) {
      const res = await send(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Bad request: expected { state, feedback, trigger }", code: "bad_request" });
    }
    expect(kgLoad.loadKg).not.toHaveBeenCalled();
  });

  it("answers 503 kg_unavailable when the KG can't be loaded", async () => {
    kgLoad.loadKg.mockRejectedValueOnce(new kgLoad.KgUnavailableError("no collector run yet"));
    const res = await post(7);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Game data not available yet", code: "kg_unavailable" });
  });

  it("refuses the off-season with 503 season_over, which is no server error to log", async () => {
    // Every gameweek finished, none next.
    const over = buildKg({ ...snapshot, gameweeks: snapshot.gameweeks.map((g) => ({ ...g, finished: true, is_next: false })), newsFacts: [] });
    kgLoad.loadKg.mockResolvedValueOnce({ kg: over, ranAt: RAN_AT });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post(7);
    expect([res.status, await res.json()]).toEqual([
      503,
      { error: "The season is over — advice is back before next season's first deadline", code: "season_over" },
    ]);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("answers 500 to an unexpected error and logs only the error, never the posted state", async () => {
    vi.mocked(suggest).mockImplementationOnce(() => {
      throw new TypeError("boom");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post(7);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong", code: "internal" });
    expect(error.mock.calls).toEqual([["suggest failed:", "TypeError: boom"]]);
    error.mockRestore();
  });

  it("strips manager fields posted along: the advisor never sees a team ID or past gameweeks", async () => {
    const res = await send({ state: { ...state, teamId: "7654321" }, feedback: [], trigger: "initial", teamId: "7654321" });
    expect(res.status).toBe(200);
    const seen = vi.mocked(suggest).mock.calls[0][1];
    expect(seen).not.toHaveProperty("teamId");
    expect(seen).not.toHaveProperty("past");
    // past[] goes to the memory instead, without names or the team ID.
    const memory = vi.mocked(suggest).mock.calls[0][3];
    expect(memory?.past.length).toBeGreaterThan(0);
    expect(JSON.stringify(memory)).not.toMatch(/7654321|"(out|in|captain)":/);
    expect(await res.text()).not.toContain("7654321");
  });
});
