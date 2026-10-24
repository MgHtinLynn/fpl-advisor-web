// /api/tools runs one read-only chat tool per call and keeps /api/suggest's guards.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SeasonOverError } from "@/lib/advisor/state";
import { buildKg } from "@/lib/kg";
import { POST } from "./route";

const kg = buildKg({
  teams: [{ id: 1, short_name: "ARS" }],
  players: [
    {
      id: 1,
      web_name: "Saka",
      first_name: "Bukayo",
      second_name: "Saka",
      team_id: 1,
      position: 3,
      now_cost: 100,
      status: "a",
      news: "",
      chance_next: null,
      ep_next: 6,
      cost_change_start: 0,
      minutes: 600,
      selected_pct: 30,
      form: null,
      total_points: null,
      penalties_order: null,
      corners_order: null,
      direct_freekicks_order: null,
    },
  ],
  fixtures: [],
  gameweeks: [{ id: 8, deadline: "2026-10-23T17:30:00Z", is_next: true, finished: false }],
  newsFacts: [],
});
const kgLoad = vi.hoisted(() => ({ KgUnavailableError: class extends Error {}, loadKg: vi.fn() }));
vi.mock("@/lib/kg-load", () => kgLoad);
kgLoad.loadKg.mockImplementation(async () => ({ kg, ranAt: "2026-10-18T00:00:00Z" }));

const send = (body: unknown) => POST(new Request("http://localhost/api/tools", { method: "POST", body: JSON.stringify(body) }));
// A 15-player squad the state schema accepts (the tools only need its shape here).
const squad = Array.from({ length: 15 }, (_, i) => ({
  id: 100 + i,
  name: `P${i}`,
  club: "ARS",
  teamId: 1,
  pos: "MID",
  price: 5,
  sell: 5,
  purchase: 5,
  slot: i + 1,
  epNext: 2,
  minutes: 100,
  chance: null,
  status: "fit",
}));

beforeEach(() => vi.clearAllMocks());

describe("POST /api/tools", () => {
  it("answers get_player uncached, with cited facts", async () => {
    const res = await send({ name: "get_player", args: { name: "saka" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.player).toEqual({ id: 1, name: "Saka", club: "ARS", pos: "MID" });
    // No GW8 fixture for ARS here: a blank week is a fact too.
    expect(body.facts.map((f: { id: string; text: string }) => [f.id, f.id === "gw:8" ? f.text : ""])).toEqual([
      ["pl:1", ""],
      ["ow:1", ""],
      ["gw:8", "GW8: no match."],
    ]);
  });

  it("refuses an unknown tool or an evaluation without a squad, and a squad for a gameweek the KG has passed", async () => {
    expect((await send({ name: "delete_everything", args: {} })).status).toBe(400);
    expect((await send({ name: "evaluate_chip", args: { chip: "bboost" } })).status).toBe(400);
    const state = { gw: 7, bank: 0, freeTransfers: 1, chipsLeft: [], squad };
    const stale = await send({ name: "evaluate_chip", args: { chip: "bboost" }, state });
    expect(stale.status).toBe(503);
    expect(await stale.json()).toMatchObject({ code: "kg_unavailable" });
    expect((await send({ name: "evaluate_chip", args: { chip: "bboost" }, state: { ...state, gw: 8 } })).status).toBe(200);
  });

  it("answers 400 to a body that isn't JSON, 503 while the data is missing or the season is over, and 500 otherwise", async () => {
    expect((await POST(new Request("http://localhost/api/tools", { method: "POST", body: "{nope" }))).status).toBe(400);
    const lookup = { name: "get_player", args: { name: "saka" } };
    kgLoad.loadKg.mockRejectedValueOnce(new kgLoad.KgUnavailableError("no run"));
    expect(await (await send(lookup)).json()).toMatchObject({ code: "kg_unavailable" });
    kgLoad.loadKg.mockRejectedValueOnce(new SeasonOverError("over"));
    expect(await (await send(lookup)).json()).toMatchObject({ code: "season_over" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    kgLoad.loadKg.mockRejectedValueOnce(new TypeError("boom"));
    const res = await send(lookup);
    expect(res.status).toBe(500);
    expect(error.mock.calls).toEqual([["tools failed:", "TypeError: boom"]]);
    kgLoad.loadKg.mockRejectedValueOnce("not an error");
    expect((await send(lookup)).status).toBe(500);
    expect(error.mock.calls.at(-1)).toEqual(["tools failed:", "unknown error"]);
    error.mockRestore();
  });
});
