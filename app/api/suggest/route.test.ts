// The suggest route refuses to rank while the KG is behind the deadline (its next gameweek ≠ the state's).
import { describe, expect, it, vi } from "vitest";
import { buildManagerState } from "@/lib/advisor/state";
import type { FplHistory } from "@/lib/fpl";
import snapshot from "@/lib/fixtures/kg-snapshot.json";
import { buildKg } from "@/lib/kg";
import { POST } from "./route";

vi.mock("server-only", () => ({}));
const kg = buildKg({ ...snapshot, newsFacts: [] }); // 15 Oct 2026: GW7 next
vi.mock("@/lib/kg-load", () => ({ KgUnavailableError: class extends Error {}, loadKg: async () => ({ kg, ranAt: "2026-10-15T14:00:00Z" }) }));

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
const post = (gw: number) =>
  POST(new Request("http://localhost/api/suggest", { method: "POST", body: JSON.stringify({ state: { ...state, gw }, feedback: [], trigger: "initial" }) }));

describe("POST /api/suggest", () => {
  it("ranks a state for the KG's next gameweek and refuses one the KG hasn't caught up with", async () => {
    expect(state.gw).toBe(7);
    expect((await post(7)).status).toBe(200);
    const stale = await post(8);
    expect(stale.status).toBe(503);
    expect(await stale.json()).toMatchObject({ code: "kg_unavailable" });
  });
});
